interface RateBucket {
  count: number;
  resetAt: number;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const RATE_BUCKETS = new Map<string, RateBucket>();
const RATE_BUCKET_GC_MS = 60_000;
const ENCODER = new TextEncoder();
let lastBucketGcAt = 0;

function cleanupBuckets(now: number): void {
  if (now - lastBucketGcAt < RATE_BUCKET_GC_MS) return;
  lastBucketGcAt = now;
  for (const [key, bucket] of RATE_BUCKETS.entries()) {
    if (bucket.resetAt <= now) RATE_BUCKETS.delete(key);
  }
}

function bodyBytes(text: string): number {
  return ENCODER.encode(text).byteLength;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function extractContentText(content: unknown): string {
  if (!Array.isArray(content)) return "";

  const chunks: string[] = [];
  for (const part of content) {
    if (typeof part === "string") {
      const text = sanitizeText(part, 20_000);
      if (text) chunks.push(text);
      continue;
    }

    const obj = asObject(part);
    const text = sanitizeText(obj.text, 20_000);
    if (text) chunks.push(text);
  }

  return chunks.join("\n").trim();
}

export function requestIdFrom(request: Request): string {
  return request.headers.get("cf-ray") || crypto.randomUUID();
}

export function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const out = new Headers(JSON_HEADERS);
  const extras = new Headers(headers);
  extras.forEach((value, key) => out.set(key, value));
  return new Response(JSON.stringify(body), { status, headers: out });
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  requestId: string,
  headers: HeadersInit = {},
): Response {
  return json({ error: message, code, requestId }, status, headers);
}

export function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\u0000/g, "").trim();
  return normalized.length > maxLen ? normalized.slice(0, maxLen) : normalized;
}

export function sanitizeSingleLine(value: unknown, maxLen: number): string {
  return sanitizeText(value, maxLen).replace(/[\r\n]+/g, " ").trim();
}

export function extractAiText(aiOutput: unknown): string {
  const root = asObject(aiOutput);

  const legacy = sanitizeText(root.response, 20_000);
  if (legacy) return legacy;

  const result = asObject(root.result);
  const resultText = sanitizeText(result.response, 20_000);
  if (resultText) return resultText;

  const choices = Array.isArray(root.choices) ? root.choices : [];
  for (const choice of choices) {
    const choiceObj = asObject(choice);
    const message = asObject(choiceObj.message);
    const delta = asObject(choiceObj.delta);

    const messageText = sanitizeText(message.content, 20_000);
    if (messageText) return messageText;
    const messagePartsText = extractContentText(message.content);
    if (messagePartsText) return messagePartsText;

    const deltaText = sanitizeText(delta.content, 20_000);
    if (deltaText) return deltaText;
    const deltaPartsText = extractContentText(delta.content);
    if (deltaPartsText) return deltaPartsText;
  }

  return "";
}

export function enforceAllowedOrigins(
  request: Request,
  allowedOriginsCsv: string | undefined,
  requestId: string,
): Response | null {
  if (!allowedOriginsCsv) return null;

  const origin = request.headers.get("origin");
  if (!origin) return null;

  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin) return null;

  const allowed = new Set(
    allowedOriginsCsv
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );
  if (allowed.has(origin)) return null;

  return jsonError(
    403,
    "FORBIDDEN_ORIGIN",
    "This origin is not allowed for this endpoint.",
    requestId,
  );
}

export function enforceRateLimit(
  request: Request,
  namespace: string,
  maxRequests: number,
  windowMs: number,
  requestId: string,
): Response | null {
  const now = Date.now();
  cleanupBuckets(now);

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const key = `${namespace}:${ip}`;
  const bucket = RATE_BUCKETS.get(key);

  if (!bucket || bucket.resetAt <= now) {
    RATE_BUCKETS.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }

  if (bucket.count >= maxRequests) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return jsonError(
      429,
      "RATE_LIMITED",
      "Too many requests. Try again later.",
      requestId,
      { "retry-after": String(retryAfter) },
    );
  }

  bucket.count += 1;
  RATE_BUCKETS.set(key, bucket);
  return null;
}

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export async function enforceDurableRateLimit(
  binding: RateLimitBinding | undefined,
  request: Request,
  namespace: string,
  requestId: string,
): Promise<Response | null> {
  if (!binding) return null;

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  try {
    const { success } = await binding.limit({ key: `${namespace}:${ip}` });
    if (!success) {
      return jsonError(
        429,
        "RATE_LIMITED",
        "Too many requests. Try again later.",
        requestId,
        { "retry-after": "60" },
      );
    }
  } catch (err) {
    // Best-effort: on binding failure fall through to the in-isolate limiter.
    logFailure("security.ratelimit_binding_failed", requestId, err, { namespace });
  }
  return null;
}

export async function readJsonBody<T>(
  request: Request,
  maxBytes: number,
  requestId: string,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return {
      ok: false,
      response: jsonError(
        415,
        "UNSUPPORTED_MEDIA_TYPE",
        "Content-Type must be application/json.",
        requestId,
      ),
    };
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const bytes = Number(contentLength);
    if (Number.isFinite(bytes) && bytes > maxBytes) {
      return {
        ok: false,
        response: jsonError(
          413,
          "PAYLOAD_TOO_LARGE",
          `JSON payload exceeds the ${maxBytes} byte limit.`,
          requestId,
        ),
      };
    }
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return {
      ok: false,
      response: jsonError(400, "INVALID_BODY", "Unable to read request body.", requestId),
    };
  }

  if (bodyBytes(raw) > maxBytes) {
    return {
      ok: false,
      response: jsonError(
        413,
        "PAYLOAD_TOO_LARGE",
        `JSON payload exceeds the ${maxBytes} byte limit.`,
        requestId,
      ),
    };
  }

  if (!raw.trim()) {
    return { ok: true, value: {} as T };
  }

  try {
    return { ok: true, value: JSON.parse(raw) as T };
  } catch {
    return {
      ok: false,
      response: jsonError(400, "INVALID_JSON", "Request body must be valid JSON.", requestId),
    };
  }
}

export function logFailure(
  scope: string,
  requestId: string,
  err: unknown,
  extra: Record<string, unknown> = {},
): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[${scope}]`, { requestId, message, ...extra });
}
