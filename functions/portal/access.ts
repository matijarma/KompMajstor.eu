import type { PortalEnv } from "./types";
import { isLocalRequest } from "./security";

export type AccessResult =
  | { ok: true; identity: string }
  | { ok: false; reason: string };

const DEFAULT_TEAM_DOMAIN = "example.cloudflareaccess.com";
const ACCESS_HEADER = "Cf-Access-Jwt-Assertion";
const ACCESS_COOKIE = "CF_Authorization";
const CLOCK_SKEW_SECONDS = 60;
const JWKS_TTL_MS = 60 * 60 * 1000;

interface JwksEntry {
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
}

const cache = new Map<string, JwksEntry>();

function base64UrlBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function decodeSegment(value: string): Record<string, unknown> {
  const parsed = JSON.parse(new TextDecoder().decode(base64UrlBytes(value))) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("JWT segment is not an object");
  }
  return parsed as Record<string, unknown>;
}

function assertionFrom(request: Request): string {
  const header = request.headers.get(ACCESS_HEADER)?.trim();
  if (header) return header;
  const cookie = request.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === ACCESS_COOKIE) return rest.join("=");
  }
  return "";
}

async function loadKeys(teamDomain: string): Promise<Map<string, CryptoKey>> {
  const existing = cache.get(teamDomain);
  if (existing && Date.now() - existing.fetchedAt < JWKS_TTL_MS) return existing.keys;
  const response = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error(`JWKS ${response.status}`);
  const body = (await response.json()) as {
    keys?: Array<{ kid?: string; kty?: string; alg?: string; n?: string; e?: string }>;
  };
  const keys = new Map<string, CryptoKey>();
  for (const candidate of body.keys || []) {
    if (!candidate.kid || !candidate.n || !candidate.e) continue;
    if (candidate.kty && candidate.kty !== "RSA") continue;
    if (candidate.alg && candidate.alg !== "RS256") continue;
    const key = await crypto.subtle.importKey(
      "jwk",
      {
        kty: "RSA",
        alg: "RS256",
        use: "sig",
        n: candidate.n,
        e: candidate.e,
        ext: true,
      },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(candidate.kid, key);
  }
  if (!keys.size) throw new Error("No usable Access signing keys");
  cache.set(teamDomain, { keys, fetchedAt: Date.now() });
  return keys;
}

function audienceMatches(value: unknown, expected: string): boolean {
  return typeof value === "string"
    ? value === expected
    : Array.isArray(value) && value.includes(expected);
}

export async function verifyOperatorAccess(
  request: Request,
  env: PortalEnv,
): Promise<AccessResult> {
  if (String(env.ACCESS_ENFORCE || "") === "0" || isLocalRequest(request)) {
    return { ok: true, identity: "local-dev@example.test" };
  }
  const token = assertionFrom(request);
  const segments = token.split(".");
  if (segments.length !== 3) return { ok: false, reason: "missing Access assertion" };

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = decodeSegment(segments[0]);
    payload = decodeSegment(segments[1]);
  } catch {
    return { ok: false, reason: "malformed Access assertion" };
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    return { ok: false, reason: "unsupported Access assertion" };
  }

  const teamDomain = (env.ACCESS_TEAM_DOMAIN || DEFAULT_TEAM_DOMAIN)
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  const audience = (env.ACCESS_AUD || "").trim();
  if (!audience) return { ok: false, reason: "Access audience is not configured" };

  let key: CryptoKey | undefined;
  try {
    key = (await loadKeys(teamDomain)).get(header.kid);
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : "cannot load Access keys",
    };
  }
  if (!key) return { ok: false, reason: "unknown Access signing key" };

  const verified = await crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    base64UrlBytes(segments[2]),
    new TextEncoder().encode(`${segments[0]}.${segments[1]}`),
  );
  if (!verified) return { ok: false, reason: "invalid Access signature" };

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || now > payload.exp + CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "Access assertion expired" };
  }
  if (payload.iss !== `https://${teamDomain}` || !audienceMatches(payload.aud, audience)) {
    return { ok: false, reason: "Access issuer or audience mismatch" };
  }

  const identity =
    typeof payload.email === "string"
      ? payload.email.toLowerCase()
      : typeof payload.common_name === "string"
        ? payload.common_name
        : "";
  if (!identity) return { ok: false, reason: "Access assertion has no identity" };

  const allowlist = (env.PORTAL_OPERATOR_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length && !allowlist.includes(identity.toLowerCase())) {
    return { ok: false, reason: "operator is not allowlisted" };
  }
  return { ok: true, identity };
}
