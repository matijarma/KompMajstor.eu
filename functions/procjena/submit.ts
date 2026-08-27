import {
  enforceAllowedOrigins,
  enforceDurableRateLimit,
  enforceRateLimit,
  json,
  jsonError,
  logFailure,
  parsePositiveInt,
  readJsonBody,
  requestIdFrom,
  sanitizeSingleLine,
  sanitizeText,
  type RateLimitBinding,
} from "./security";
import { acsSendEmail } from "../shared/acs";

interface SendEmailBinding {
  send(message: {
    to: string | string[];
    from: { email: string; name?: string };
    replyTo?: string;
    subject: string;
    text: string;
  }): Promise<{ messageId?: string }>;
}

interface Env {
  "AZURESMTP-ENDPOINT"?: string;
  "AZURESMTP-KEY"?: string;
  EMAIL?: SendEmailBinding;
  RL_SUBMIT?: RateLimitBinding;
  TURNSTILE_SECRET?: string;
  "turnstilewidget-secret"?: string;
  TURNSTILE_EXPECTED_HOSTNAME?: string;
  TURNSTILE_EXPECTED_ACTION?: string;
  RESEND_API_KEY?: string;
  INQUIRY_TO_EMAIL?: string;
  INQUIRY_FROM_EMAIL?: string;
  INQUIRY_FROM_NAME?: string;
  DIAG_SUBMIT_MAX_BODY_BYTES?: string;
  DIAG_SUBMIT_RATE_MAX?: string;
  DIAG_SUBMIT_RATE_WINDOW_SEC?: string;
  DIAG_ALLOWED_ORIGINS?: string;
}

interface SubmitBody {
  turnstileToken?: unknown;
  summary?: unknown;
  synthesis?: unknown;
  inquiryText?: unknown;
  contactName?: unknown;
  contactEmail?: unknown;
}

interface SanitizedSubmitBody {
  turnstileToken: string;
  summary: unknown;
  synthesis: unknown;
  inquiryText: string;
  contactName: string;
  contactEmail: string;
}

interface TurnstileResponse {
  success?: boolean;
  hostname?: string;
  action?: string;
}

function sanitizeSubmitBody(input: SubmitBody): SanitizedSubmitBody {
  return {
    turnstileToken: sanitizeSingleLine(input.turnstileToken, 4_096),
    summary: input.summary ?? {},
    synthesis: input.synthesis ?? null,
    inquiryText: sanitizeText(input.inquiryText, 4_000),
    contactName: sanitizeSingleLine(input.contactName, 120),
    contactEmail: sanitizeSingleLine(input.contactEmail, 254).toLowerCase(),
  };
}

function safeJsonBlock(value: unknown, maxChars: number): string {
  let text = "{}";
  try {
    text = JSON.stringify(value ?? {}, null, 2);
  } catch {
    text = "{}";
  }
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n...[truncated]`;
}

async function verifyTurnstile(
  secret: string,
  token: string,
  ip: string,
  expectedHostname?: string,
  expectedAction?: string,
): Promise<boolean> {
  if (!token) return false;

  const params = new URLSearchParams({ secret, response: token });
  if (ip) params.set("remoteip", ip);

  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
  if (!r.ok) return false;

  const response = (await r.json()) as TurnstileResponse;
  if (!response.success) return false;
  if (expectedHostname && response.hostname !== expectedHostname) return false;
  if (expectedAction && response.action !== expectedAction) return false;
  return true;
}

function buildEmailText(body: SanitizedSubmitBody): string {
  const lines: string[] = [];
  lines.push("=== UPIT IZ /procjena/ ===");
  lines.push("");
  if (body.contactName) lines.push(`Ime: ${body.contactName}`);
  if (body.contactEmail) lines.push(`E-mail: ${body.contactEmail}`);
  lines.push("");
  lines.push("--- Korisnikov upit ---");
  lines.push(body.inquiryText || "(prazan upit)");
  lines.push("");
  lines.push("--- Sazetak odgovora ---");
  lines.push(safeJsonBlock(body.summary, 6_000));
  lines.push("");
  if (body.synthesis) {
    lines.push("--- LLM snapshot (za referencu) ---");
    lines.push(safeJsonBlock(body.synthesis, 6_000));
  }
  return lines.join("\n");
}

function emailRegex(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const requestId = requestIdFrom(request);

  const originBlocked = enforceAllowedOrigins(request, env.DIAG_ALLOWED_ORIGINS, requestId);
  if (originBlocked) return originBlocked;

  const rateMax = parsePositiveInt(env.DIAG_SUBMIT_RATE_MAX, 8);
  const rateWindowSec = parsePositiveInt(env.DIAG_SUBMIT_RATE_WINDOW_SEC, 300);
  const rateLimited = enforceRateLimit(
    request,
    "procjena_submit",
    rateMax,
    rateWindowSec * 1000,
    requestId,
  );
  if (rateLimited) return rateLimited;

  const durableLimited = await enforceDurableRateLimit(
    env.RL_SUBMIT,
    request,
    "procjena_submit",
    requestId,
  );
  if (durableLimited) return durableLimited;

  const maxBodyBytes = parsePositiveInt(env.DIAG_SUBMIT_MAX_BODY_BYTES, 65_536);
  const rawBody = await readJsonBody<SubmitBody>(request, maxBodyBytes, requestId);
  if (!rawBody.ok) return rawBody.response;

  const body = sanitizeSubmitBody(rawBody.value);

  if (body.contactEmail && !emailRegex(body.contactEmail)) {
    return jsonError(400, "INVALID_EMAIL", "E-mail nije ispravnog oblika.", requestId);
  }

  try {
    const turnstileSecret = env.TURNSTILE_SECRET || env["turnstilewidget-secret"];
    if (turnstileSecret) {
      const ip = request.headers.get("cf-connecting-ip") || "";
      const expectedHostname = env.TURNSTILE_EXPECTED_HOSTNAME;
      const expectedAction = env.TURNSTILE_EXPECTED_ACTION || "procjena_submit";
      const ok = await verifyTurnstile(
        turnstileSecret,
        body.turnstileToken,
        ip,
        expectedHostname,
        expectedAction,
      );
      if (!ok) {
        return jsonError(
          400,
          "CAPTCHA_FAILED",
          "Captcha provjera nije uspjela. Osvjezite stranicu i pokusajte ponovno.",
          requestId,
        );
      }
    }

    const acsEndpoint = env["AZURESMTP-ENDPOINT"];
    const acsKey = env["AZURESMTP-KEY"];

    if (
      !env.INQUIRY_TO_EMAIL ||
      !env.INQUIRY_FROM_EMAIL ||
      (!(acsEndpoint && acsKey) && !env.EMAIL && !env.RESEND_API_KEY)
    ) {
      return jsonError(
        503,
        "SUBMIT_NOT_CONFIGURED",
        "Slanje upita nije konfigurirano. Pisite nam direktno na info@kompmajstor.eu.",
        requestId,
      );
    }

    const subject = body.contactName
      ? `Procjena - ${body.contactName}`
      : "Procjena - anonimni upit";

    // Preferred delivery: Azure Communication Services Email (REST + HMAC).
    if (acsEndpoint && acsKey) {
      try {
        const payload: Record<string, unknown> = {
          senderAddress: env.INQUIRY_FROM_EMAIL,
          recipients: { to: [{ address: env.INQUIRY_TO_EMAIL }] },
          content: { subject, plainText: buildEmailText(body) },
        };
        if (body.contactEmail) payload.replyTo = [{ address: body.contactEmail }];

        const r = await acsSendEmail(acsEndpoint, acsKey, payload);
        if (!r.ok) {
          const details = await r.text().catch(() => "");
          logFailure("procjena.submit_acs_failed", requestId, "acs_non_2xx", {
            status: r.status,
            details: details.slice(0, 500),
          });
          return jsonError(
            502,
            "SUBMIT_DELIVERY_FAILED",
            "Slanje upita nije uspjelo. Pisite direktno na info@kompmajstor.eu.",
            requestId,
          );
        }
        return json({ ok: true, requestId });
      } catch (err) {
        logFailure("procjena.submit_acs_failed", requestId, err);
        return jsonError(
          502,
          "SUBMIT_DELIVERY_FAILED",
          "Slanje upita nije uspjelo. Pisite direktno na info@kompmajstor.eu.",
          requestId,
        );
      }
    }

    // Fallback: Cloudflare Email Service binding (requires domain onboarding).
    if (env.EMAIL) {
      try {
        await env.EMAIL.send({
          to: env.INQUIRY_TO_EMAIL,
          from: {
            email: env.INQUIRY_FROM_EMAIL,
            name: env.INQUIRY_FROM_NAME || "KompMajstor Procjena",
          },
          ...(body.contactEmail ? { replyTo: body.contactEmail } : {}),
          subject,
          text: buildEmailText(body),
        });
        return json({ ok: true, requestId });
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code: unknown }).code)
            : "unknown";
        logFailure("procjena.submit_email_binding_failed", requestId, err, { code });
        return jsonError(
          502,
          "SUBMIT_DELIVERY_FAILED",
          "Slanje upita nije uspjelo. Pisite direktno na info@kompmajstor.eu.",
          requestId,
        );
      }
    }

    // Fallback delivery: Resend REST API (legacy path).
    const payload: Record<string, unknown> = {
      from: `${env.INQUIRY_FROM_NAME || "KompMajstor Procjena"} <${env.INQUIRY_FROM_EMAIL}>`,
      to: [env.INQUIRY_TO_EMAIL],
      subject,
      text: buildEmailText(body),
    };
    if (body.contactEmail) payload.reply_to = body.contactEmail;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!r.ok) {
      const details = await r.text().catch(() => "");
      logFailure("procjena.submit_resend_failed", requestId, "resend_non_2xx", {
        status: r.status,
        details: details.slice(0, 500),
      });
      return jsonError(
        502,
        "SUBMIT_DELIVERY_FAILED",
        "Slanje upita nije uspjelo. Pisite direktno na info@kompmajstor.eu.",
        requestId,
      );
    }

    return json({ ok: true, requestId });
  } catch (err) {
    logFailure("procjena.submit_failed", requestId, err);
    return jsonError(500, "SUBMIT_FAILED", "Dogodila se greska pri slanju upita.", requestId);
  }
};
