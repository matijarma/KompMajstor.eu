import { acsSendEmail } from "../shared/acs";
import type { PortalEnv, PortalMailAttachment } from "./types";

export interface PortalMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: PortalMailAttachment[];
}

export async function sendPortalMail(
  env: PortalEnv,
  message: PortalMail,
): Promise<{
  ok: boolean;
  status: number;
  detail: string;
  operationLocation?: string;
}> {
  const fromEmail = env.PORTAL_FROM_EMAIL || env.INQUIRY_FROM_EMAIL || "";
  const fromName = env.PORTAL_FROM_NAME || "Moj KompMajstor";
  const replyTo = message.replyTo || env.INQUIRY_TO_EMAIL || fromEmail;
  const endpoint = env["AZURESMTP-ENDPOINT"];
  const key = env["AZURESMTP-KEY"];

  if (endpoint && key && fromEmail) {
    const payload: Record<string, unknown> = {
      senderAddress: fromEmail,
      recipients: { to: [{ address: message.to }] },
      replyTo: replyTo ? [{ address: replyTo }] : undefined,
      content: {
        subject: message.subject,
        plainText: message.text,
        ...(message.html ? { html: message.html } : {}),
      },
      userEngagementTrackingDisabled: true,
      ...(message.attachments?.length ? { attachments: message.attachments } : {}),
      ...(message.headers ? { headers: message.headers } : {}),
    };
    try {
      const response = await acsSendEmail(endpoint, key, payload);
      return {
        ok: response.ok,
        status: response.status,
        detail: (await response.text().catch(() => "")).slice(0, 500),
        operationLocation: response.headers.get("operation-location") || undefined,
      };
    } catch (error) {
      return {
        ok: false,
        status: 502,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (env.EMAIL && fromEmail) {
    if (message.attachments?.length) {
      return {
        ok: false,
        status: 503,
        detail: "Privitci zahtijevaju Azure Communication Services transport.",
      };
    }
    try {
      await env.EMAIL.send({
        to: message.to,
        from: { email: fromEmail, name: fromName },
        ...(replyTo ? { replyTo } : {}),
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
      return { ok: true, status: 202, detail: "queued" };
    } catch (error) {
      return {
        ok: false,
        status: 502,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (String(env.PORTAL_DEMO_MODE || "") === "1") {
    console.log("[portal.demo_email]", {
      to: message.to,
      subject: message.subject,
    });
    return { ok: true, status: 200, detail: "demo" };
  }

  return { ok: false, status: 503, detail: "Portal email is not configured" };
}

export async function enqueuePortalMail(
  env: PortalEnv,
  message: PortalMail,
): Promise<{ ok: boolean; status: number; detail: string }> {
  if (env.PORTAL_EVENTS) {
    try {
      await env.PORTAL_EVENTS.send({
        type: "EMAIL",
        payload: message as unknown as Record<string, unknown>,
      });
      return { ok: true, status: 202, detail: "queued" };
    } catch (error) {
      console.error("[portal.queue_unavailable]", {
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return sendPortalMail(env, message);
}
