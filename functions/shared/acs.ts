// Azure Communication Services Email REST call with HMAC-SHA256 request
// signing. Extracted from functions/procjena/submit.ts so other Worker modules
// endpoints can notify without duplicating the signing scheme.

export function b64(buf: ArrayBuffer): string {
  let s = "";
  for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
  return btoa(s);
}

export async function acsSendEmail(
  endpoint: string,
  accessKey: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  const base = endpoint.replace(/\/+$/, "");
  const url = new URL(`${base}/emails:send?api-version=2025-09-01`);
  const body = JSON.stringify(payload);
  const enc = new TextEncoder();

  const contentHash = b64(await crypto.subtle.digest("SHA-256", enc.encode(body)));
  const date = new Date().toUTCString();
  const stringToSign = `POST\n${url.pathname}${url.search}\n${date};${url.host};${contentHash}`;

  const keyBytes = Uint8Array.from(atob(accessKey), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = b64(await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(stringToSign)));

  return fetch(url.toString(), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-ms-date": date,
      "x-ms-content-sha256": contentHash,
      authorization: `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`,
    },
    body,
  });
}
