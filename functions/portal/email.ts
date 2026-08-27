import PostalMime from "postal-mime";

import {
  deliverPortalMessage,
  recordInboundCorrespondence,
} from "./correspondence";
import { audit, portalDb, rowId } from "./db";
import { sendPortalMail } from "./mail";
import { cleanLine, cleanText } from "./security";
import type { PortalEnv, PortalQueueMessage } from "./types";

function headerValue(message: ForwardableEmailMessage, name: string): string {
  return cleanLine(message.headers.get(name), 500);
}

function stripHtml(value: string): string {
  return value
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function cleanReplyBody(value: string): string {
  return cleanText(
    value
      .replace(/^>.*$/gm, "")
      .replace(/--\s*\r?\n[\s\S]*$/m, "")
      .trim(),
    40_000,
  );
}

function contentArrayBuffer(value: ArrayBuffer | Uint8Array | string): ArrayBuffer {
  if (value instanceof ArrayBuffer) return value;
  if (value instanceof Uint8Array) {
    return value.buffer.slice(
      value.byteOffset,
      value.byteOffset + value.byteLength,
    ) as ArrayBuffer;
  }
  return new TextEncoder().encode(value).buffer;
}

async function recordCaseReply(input: {
  env: PortalEnv;
  organizationId: string;
  userId: string;
  userName: string;
  sender: string;
  recipient: string;
  subject: string;
  externalId: string;
  body: string;
  caseId: string;
  caseNumber: number;
}): Promise<void> {
  const db = portalDb(input.env);
  if (!db) throw new Error("Portal database is not configured");
  await db.batch([
    db
      .prepare(
        `UPDATE portal_cases
         SET status = CASE WHEN status = 'WAITING_CLIENT' THEN 'ACTIVE' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(input.caseId),
    db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name, metadata_json
         ) VALUES (?, ?, ?, 'EMAIL', ?, 'CLIENT', 'CLIENT', ?, ?)`,
      )
      .bind(
        rowId("event"),
        input.organizationId,
        input.caseId,
        input.body || input.subject,
        input.userName,
        JSON.stringify({ subject: input.subject, externalId: input.externalId }),
      ),
    db
      .prepare(
        `INSERT INTO portal_inbound_messages (
           id, organization_id, case_id, channel, external_id,
           from_address, subject, body_text, metadata_json
         ) VALUES (?, ?, ?, 'EMAIL', ?, ?, ?, ?, ?)`,
      )
      .bind(
        rowId("message"),
        input.organizationId,
        input.caseId,
        input.externalId,
        input.sender,
        input.subject,
        input.body,
        JSON.stringify({ recipient: input.recipient }),
      ),
  ]);
  await audit(db, {
    organizationId: input.organizationId,
    actorType: "CLIENT",
    actorId: input.userId,
    action: "EMAIL_APPENDED",
    entityType: "CASE",
    entityId: input.caseId,
    metadata: { externalId: input.externalId, caseNumber: input.caseNumber },
  });
}

export async function handlePortalEmail(
  message: ForwardableEmailMessage,
  env: PortalEnv,
): Promise<void> {
  const db = portalDb(env);
  if (!db) {
    message.setReject("Moj KompMajstor nije konfiguriran.");
    return;
  }
  const sender = cleanLine(message.from, 254).toLowerCase();
  const recipient = cleanLine(message.to, 254).toLowerCase();
  const raw = await new Response(message.raw).arrayBuffer();
  const parsed = await PostalMime.parse(raw, {
    attachmentEncoding: "arraybuffer",
    maxHeadersSize: 256 * 1024,
    maxNestingDepth: 20,
  });
  const subject =
    cleanLine(parsed.subject, 300) || headerValue(message, "subject") || "Poruka e-poštom";
  const externalId =
    cleanLine(parsed.messageId, 500) ||
    headerValue(message, "message-id") ||
    crypto.randomUUID();
  const body = cleanReplyBody(parsed.text || stripHtml(parsed.html || ""));

  const user = await db
    .prepare(
      `SELECT u.id, u.organization_id, u.name, o.name AS organization_name
       FROM portal_users u
       JOIN portal_organizations o ON o.id = u.organization_id
       WHERE lower(u.email) = ? AND u.active = 1 AND o.status = 'ACTIVE'
       LIMIT 1`,
    )
    .bind(sender)
    .first<Record<string, unknown>>();
  if (!user || typeof user.organization_id !== "string") {
    message.setReject("Adresa nije povezana s aktivnim KM klijentom.");
    return;
  }

  const duplicateInbound = await db
    .prepare(
      "SELECT id FROM portal_inbound_messages WHERE channel = 'EMAIL' AND external_id = ? LIMIT 1",
    )
    .bind(externalId)
    .first<{ id: string }>();
  const duplicateMail = await db
    .prepare("SELECT id FROM portal_messages WHERE external_id = ? LIMIT 1")
    .bind(externalId)
    .first<{ id: string }>();
  if (duplicateInbound || duplicateMail) return;

  const localPart = recipient.split("@")[0] || "";
  const replyToken = localPart.startsWith("slucaj+") ? localPart.slice(7) : "";
  const existingCase = replyToken
    ? await db
        .prepare(
          `SELECT id, case_number FROM portal_cases
           WHERE reply_token = ? AND organization_id = ? LIMIT 1`,
        )
        .bind(replyToken, user.organization_id)
        .first<{ id: string; case_number: number }>()
    : null;

  if (existingCase) {
    await recordCaseReply({
      env,
      organizationId: user.organization_id,
      userId: String(user.id),
      userName: String(user.name),
      sender,
      recipient,
      subject,
      externalId,
      body,
      caseId: existingCase.id,
      caseNumber: existingCase.case_number,
    });
    return;
  }

  const attachments = parsed.attachments
    .filter((attachment) => attachment.disposition !== "inline" || attachment.filename)
    .map((attachment) => ({
      fileName: attachment.filename || "privitak",
      mimeType: attachment.mimeType || "application/octet-stream",
      content: contentArrayBuffer(attachment.content),
    }));
  const recorded = await recordInboundCorrespondence(env, {
    organizationId: user.organization_id,
    senderEmail: sender,
    senderName: String(user.name),
    subject,
    text: body || subject,
    externalId,
    inReplyTo: cleanLine(parsed.inReplyTo, 500),
    references: cleanLine(parsed.references, 2_000).split(/\s+/).filter(Boolean),
    raw,
    attachments,
  });
  await db
    .prepare(
      `INSERT INTO portal_inbound_messages (
         id, organization_id, case_id, channel, external_id,
         from_address, subject, body_text, metadata_json
       ) VALUES (?, ?, NULL, 'EMAIL', ?, ?, ?, ?, ?)`,
    )
    .bind(
      rowId("inbound"),
      user.organization_id,
      externalId,
      sender,
      subject,
      body,
      JSON.stringify({ recipient, threadId: recorded.threadId }),
    )
    .run();
}

export async function handlePortalQueue(
  batch: MessageBatch<PortalQueueMessage>,
  env: PortalEnv,
): Promise<void> {
  for (const message of batch.messages) {
    try {
      if (message.body.type === "EMAIL") {
        const payload = message.body.payload;
        const result = await sendPortalMail(env, {
          to: cleanLine(payload.to, 254),
          subject: cleanLine(payload.subject, 300),
          text: cleanText(payload.text, 20_000),
          html: cleanText(payload.html, 80_000),
          replyTo: cleanLine(payload.replyTo, 254),
        });
        if (!result.ok) throw new Error(result.detail);
      } else if (message.body.type === "PORTAL_MAIL") {
        const messageId = cleanLine(message.body.payload.messageId, 100);
        if (!messageId) throw new Error("Missing portal message id");
        await deliverPortalMessage(env, messageId);
      }
      message.ack();
    } catch (error) {
      console.error("[portal.queue_failed]", {
        messageId: message.id,
        detail: error instanceof Error ? error.message : String(error),
      });
      message.retry();
    }
  }
}
