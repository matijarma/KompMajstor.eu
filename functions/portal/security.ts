import type { PortalEnv, RateLimitBinding } from "./types";

const encoder = new TextEncoder();

export function requestIdFrom(request: Request): string {
  return request.headers.get("cf-ray") || crypto.randomUUID();
}

export function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

export function problem(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): Response {
  return json(
    {
      error: {
        code,
        message,
        requestId,
        ...(details === undefined ? {} : { details }),
      },
    },
    status,
  );
}

export function cleanLine(value: unknown, max = 300): string {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max)
    : "";
}

export function cleanText(value: unknown, max = 20_000): string {
  return typeof value === "string"
    ? value.replace(/\u0000/g, "").trim().slice(0, max)
    : "";
}

export function cleanEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  const normalized = cleanLine(value, 80).toUpperCase() as T;
  return allowed.includes(normalized) ? normalized : fallback;
}

export async function readJson<T>(
  request: Request,
  requestId: string,
  maxBytes = 64 * 1024,
): Promise<{ ok: true; value: T; raw: string } | { ok: false; response: Response }> {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      ok: false,
      response: problem(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Zahtjev mora sadržavati JSON podatke.",
        requestId,
      ),
    };
  }
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > maxBytes) {
    return {
      ok: false,
      response: problem(413, "BODY_TOO_LARGE", "Zahtjev je prevelik.", requestId),
    };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as T, raw };
  } catch {
    return {
      ok: false,
      response: problem(400, "INVALID_JSON", "Podaci nisu ispravan JSON.", requestId),
    };
  }
}

export function parseCookies(request: Request): Map<string, string> {
  const output = new Map<string, string>();
  const raw = request.headers.get("cookie") || "";
  for (const pair of raw.split(";")) {
    const separator = pair.indexOf("=");
    if (separator < 0) continue;
    const key = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (key) output.set(key, value);
  }
  return output;
}

export function portalSessionCookie(token: string, maxAgeSeconds: number): string {
  return [
    `km_portal_session=${token}`,
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}

export function expiredPortalSessionCookie(): string {
  return [
    "km_portal_session=",
    "Path=/",
    "Max-Age=0",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}

export function randomToken(bytes = 32): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const value of values) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function hexDigest(digest: ArrayBuffer): string {
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Bytes(value: ArrayBuffer): Promise<string> {
  return hexDigest(await crypto.subtle.digest("SHA-256", value));
}

export async function sha256(value: string): Promise<string> {
  return sha256Bytes(encoder.encode(value).buffer);
}

export async function hmacSha256(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return hexDigest(signature);
}

export function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

export function requestHostname(request: Request): string {
  const url = new URL(request.url);
  const urlHostname = url.hostname.toLowerCase();
  const urlIsLocal =
    urlHostname === "localhost" ||
    urlHostname === "127.0.0.1" ||
    urlHostname === "::1" ||
    urlHostname.endsWith(".localhost");
  if (!urlIsLocal) return urlHostname;
  const host = request.headers.get("host");
  if (!host) return urlHostname;
  try {
    const headerHostname = new URL(`${url.protocol}//${host}`).hostname.toLowerCase();
    return headerHostname === "localhost" ||
      headerHostname === "127.0.0.1" ||
      headerHostname === "::1" ||
      headerHostname.endsWith(".localhost")
      ? headerHostname
      : urlHostname;
  } catch {
    return urlHostname;
  }
}

export function isLocalRequest(request: Request): boolean {
  const hostname = requestHostname(request);
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost")
  );
}

export function allowedPortalOrigin(request: Request, env: PortalEnv): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const expected = new URL(env.PORTAL_BASE_URL || "https://moj.kompmajstor.eu").origin;
  if (origin === expected) return true;
  return isLocalRequest(request) && new URL(origin).hostname === requestHostname(request);
}

export async function applyRateLimit(
  binding: RateLimitBinding | undefined,
  key: string,
): Promise<boolean> {
  if (!binding) return true;
  try {
    return (await binding.limit({ key })).success;
  } catch {
    return false;
  }
}

export function id(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function addMinutes(date: Date, minutes: number): string {
  return new Date(date.getTime() + minutes * 60_000).toISOString();
}

export function addDays(date: Date, days: number): string {
  return new Date(date.getTime() + days * 86_400_000).toISOString();
}

export function isSafeExternalUrl(value: string): boolean {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

export function portalSecurityHeaders(response: Response, dynamic = true): Response {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "no-referrer");
  headers.set(
    "permissions-policy",
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  );
  headers.set("strict-transport-security", "max-age=31536000; preload");
  headers.set(
    "content-security-policy",
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'",
  );
  if (dynamic) headers.set("cache-control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
