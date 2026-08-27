import { b64 } from "../shared/acs";
import { audit, nextCaseNumber, organizationById, portalDb, rowId } from "./db";
import { enqueuePortalMail, sendPortalMail } from "./mail";
import {
  allowedPortalOrigin,
  cleanEnum,
  cleanLine,
  cleanText,
  json,
  problem,
  randomToken,
  readJson,
  sha256Bytes,
} from "./security";
import type { PortalEnv, PortalMailAttachment, PortalRequestContext } from "./types";

type Row = Record<string, unknown>;

export type EmailBlock =
  | { id: string; type: "heading"; text: string }
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "callout"; text: string }
  | { id: string; type: "button"; label: string; url: string }
  | { id: string; type: "image"; assetId: string; alt: string }
  | { id: string; type: "document"; documentId: string; label: string }
  | { id: string; type: "divider" };

const THREAD_STATUSES = ["OPEN", "WAITING_CLIENT", "WAITING_KM", "CLOSED"] as const;
const MAX_BLOCKS = 40;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 6 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function rowsOf(result: D1Result<Row>): Row[] {
  return Array.isArray(result.results) ? result.results : [];
}

function writeBlocked(ctx: PortalRequestContext): Response | null {
  return allowedPortalOrigin(ctx.request, ctx.env)
    ? null
    : problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten.", ctx.requestId);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] || character,
  );
}

function textHtml(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

function threadReference(): string {
  return `KM-${randomToken(6).replace(/[^a-z0-9]/gi, "").slice(0, 7).toUpperCase()}`;
}

function stripThreadReference(subject: string): string {
  return subject
    .replace(/^(re|fw|fwd):\s*/i, "")
    .replace(/\s*\[KM-[A-Z0-9]{4,12}\]\s*$/i, "")
    .trim()
    .slice(0, 300);
}

function normalizeBlocks(value: unknown): EmailBlock[] {
  if (!Array.isArray(value)) return [];
  const output: EmailBlock[] = [];
  for (const raw of value.slice(0, MAX_BLOCKS)) {
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const id = cleanLine(record.id, 100) || rowId("block");
    const type = cleanLine(record.type, 30).toLowerCase();
    if (type === "heading") {
      const text = cleanLine(record.text, 240);
      if (text) output.push({ id, type, text });
    } else if (type === "paragraph") {
      const text = cleanText(record.text, 8_000);
      if (text) output.push({ id, type, text });
    } else if (type === "callout") {
      const text = cleanText(record.text, 3_000);
      if (text) output.push({ id, type, text });
    } else if (type === "button") {
      const label = cleanLine(record.label, 120);
      const url = cleanLine(record.url, 1_500);
      if (label && /^https:\/\//i.test(url)) output.push({ id, type, label, url });
    } else if (type === "image") {
      const assetId = cleanLine(record.assetId, 100);
      if (assetId) {
        output.push({
          id,
          type,
          assetId,
          alt: cleanLine(record.alt, 240),
        });
      }
    } else if (type === "document") {
      const documentId = cleanLine(record.documentId, 100);
      if (documentId) {
        output.push({
          id,
          type,
          documentId,
          label: cleanLine(record.label, 240) || "Dokument",
        });
      }
    } else if (type === "divider") {
      output.push({ id, type });
    }
  }
  return output;
}

function blocksToText(blocks: EmailBlock[], reference: string): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "heading" || block.type === "paragraph" || block.type === "callout") {
      parts.push(block.text);
    } else if (block.type === "button") {
      parts.push(`${block.label}: ${block.url}`);
    } else if (block.type === "document") {
      parts.push(`Dokument: ${block.label}`);
    }
  }
  parts.push("", "Srdačno,", "KompMajstor", "", `Referenca: ${reference}`);
  return parts.join("\n\n").trim();
}

export function renderBrandedEmail(input: {
  organizationName: string;
  recipientName: string;
  reference: string;
  blocks: EmailBlock[];
  assetContentIds?: Map<string, string>;
  portalUrl?: string;
}): { html: string; text: string } {
  const assets = input.assetContentIds || new Map<string, string>();
  const portalUrl = (input.portalUrl || "https://moj.kompmajstor.eu").replace(/\/+$/, "");
  const blockHtml = input.blocks
    .map((block) => {
      if (block.type === "heading") {
        return `<h2 style="margin:28px 0 12px;color:#04395e;font:800 22px/1.2 Arial,sans-serif;">${escapeHtml(block.text)}</h2>`;
      }
      if (block.type === "paragraph") {
        return `<p style="margin:0 0 18px;color:#17242d;font:16px/1.62 Arial,sans-serif;">${textHtml(block.text)}</p>`;
      }
      if (block.type === "callout") {
        return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:22px 0;border-collapse:collapse;"><tr><td style="border:1px solid #d9d1bf;background:#f4efe3;padding:18px 20px;color:#17242d;font:700 15px/1.55 Arial,sans-serif;">${textHtml(block.text)}</td></tr></table>`;
      }
      if (block.type === "button") {
        return `<p style="margin:24px 0;"><a href="${escapeHtml(block.url)}" style="display:inline-block;border-radius:6px;background:#fabc41;color:#0a1620;padding:13px 18px;text-decoration:none;font:700 14px/1 Arial,sans-serif;">${escapeHtml(block.label)}</a></p>`;
      }
      if (block.type === "image") {
        const contentId = assets.get(block.assetId);
        if (!contentId) return "";
        return `<p style="margin:24px 0;"><img src="cid:${escapeHtml(contentId)}" alt="${escapeHtml(block.alt)}" style="display:block;width:100%;max-width:600px;height:auto;border-radius:8px;"></p>`;
      }
      if (block.type === "document") {
        return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;border-collapse:collapse;"><tr><td style="border-top:1px solid #d9d1bf;border-bottom:1px solid #d9d1bf;padding:14px 0;color:#04395e;font:700 14px/1.45 Arial,sans-serif;">Priloženo: ${escapeHtml(block.label)}</td></tr></table>`;
      }
      return '<hr style="height:1px;border:0;background:#d9d1bf;margin:26px 0;">';
    })
    .join("");
  const html = `<!doctype html>
<html lang="hr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>KompMajstor</title>
</head>
<body style="margin:0;background:#f4efe3;padding:0;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#f4efe3;">
    <tr><td align="center" style="padding:28px 14px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:680px;border-collapse:collapse;background:#fffdf8;border:1px solid #d9d1bf;">
        <tr><td style="padding:22px 28px;border-bottom:4px solid #fabc41;background:#04395e;color:#fffdf8;font:800 17px/1.2 Arial,sans-serif;letter-spacing:.04em;">KOMPMAJSTOR</td></tr>
        <tr><td style="padding:30px 28px 10px;color:#625f58;font:13px/1.4 Arial,sans-serif;">${escapeHtml(input.organizationName)} · ${escapeHtml(input.reference)}</td></tr>
        <tr><td style="padding:8px 28px 28px;">
          <p style="margin:0 0 20px;color:#17242d;font:16px/1.6 Arial,sans-serif;">Poštovani ${escapeHtml(input.recipientName)},</p>
          ${blockHtml}
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:30px;border-collapse:collapse;"><tr><td style="border-top:1px solid #d9d1bf;padding-top:22px;color:#625f58;font:13px/1.55 Arial,sans-serif;">
            <strong style="color:#04395e;">KompMajstor</strong><br>
            Vaš vanjski IT odjel<br>
            <a href="${escapeHtml(portalUrl)}" style="color:#04395e;">Moj KompMajstor</a>
          </td></tr></table>
        </td></tr>
      </table>
      <p style="max-width:680px;margin:14px auto 0;color:#756f65;font:11px/1.5 Arial,sans-serif;">Ova poruka ne sadrži piksele za praćenje ni praćenje klikova.</p>
    </td></tr>
  </table>
</body>
</html>`;
  return {
    html,
    text: `Poštovani ${input.recipientName},\n\n${blocksToText(input.blocks, input.reference)}`,
  };
}

async function organizationForMail(
  db: D1Database,
  organizationId: string,
): Promise<Row | null> {
  return db
    .prepare(
      `SELECT id, name, primary_contact_name, primary_contact_email, status
       FROM portal_organizations
       WHERE id = ? AND status <> 'ARCHIVED'
       LIMIT 1`,
    )
    .bind(organizationId)
    .first<Row>();
}

export async function listMailThreads(ctx: PortalRequestContext): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(ctx.url.searchParams.get("organizationId"), 100);
  const status = cleanLine(ctx.url.searchParams.get("status"), 30).toUpperCase();
  const clauses = ["o.status <> 'ARCHIVED'"];
  const bindings: unknown[] = [];
  if (organizationId) {
    clauses.push("t.organization_id = ?");
    bindings.push(organizationId);
  }
  if (THREAD_STATUSES.includes(status as (typeof THREAD_STATUSES)[number])) {
    clauses.push("t.status = ?");
    bindings.push(status);
  }
  const result = await db
    .prepare(
      `SELECT t.*, o.name AS organization_name, o.primary_contact_name,
              o.primary_contact_email,
              (SELECT body_text FROM portal_messages m
               WHERE m.thread_id = t.id AND m.status <> 'DRAFT'
               ORDER BY m.created_at DESC LIMIT 1) AS last_preview,
              (SELECT direction FROM portal_messages m
               WHERE m.thread_id = t.id AND m.status <> 'DRAFT'
               ORDER BY m.created_at DESC LIMIT 1) AS last_direction
       FROM portal_threads t
       JOIN portal_organizations o ON o.id = t.organization_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY
         CASE t.status WHEN 'WAITING_KM' THEN 0 WHEN 'OPEN' THEN 1
           WHEN 'WAITING_CLIENT' THEN 2 ELSE 3 END,
         t.last_message_at DESC
       LIMIT 160`,
    )
    .bind(...bindings)
    .all<Row>();
  return json({ threads: rowsOf(result) });
}

export async function getMailThread(
  ctx: PortalRequestContext,
  threadId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const thread = await db
    .prepare(
      `SELECT t.*, o.name AS organization_name, o.primary_contact_name,
              o.primary_contact_email
       FROM portal_threads t
       JOIN portal_organizations o ON o.id = t.organization_id
       WHERE t.id = ?
       LIMIT 1`,
    )
    .bind(threadId)
    .first<Row>();
  if (!thread) return problem(404, "THREAD_NOT_FOUND", "Razgovor nije pronađen.", ctx.requestId);
  const messages = rowsOf(
    await db
      .prepare(
        `SELECT * FROM portal_messages
         WHERE thread_id = ?
         ORDER BY created_at`,
      )
      .bind(threadId)
      .all<Row>(),
  );
  const attachments = rowsOf(
    await db
      .prepare(
        `SELECT a.*
         FROM portal_message_attachments a
         JOIN portal_messages m ON m.id = a.message_id
         WHERE m.thread_id = ?
         ORDER BY a.created_at`,
      )
      .bind(threadId)
      .all<Row>(),
  );
  return json({ thread, messages, attachments });
}

interface DraftBody {
  organizationId?: unknown;
  threadId?: unknown;
  caseId?: unknown;
  projectId?: unknown;
  subject?: unknown;
  blocks?: unknown;
  documentIds?: unknown;
  assetIds?: unknown;
}

async function attachDraftResources(
  db: D1Database,
  organizationId: string,
  messageId: string,
  documentIds: string[],
  assetIds: string[],
): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  for (const documentId of [...new Set(documentIds)].slice(0, 10)) {
    const document = await db
      .prepare(
        `SELECT id, object_key, external_url, file_name, title, content_type, bytes
         FROM portal_documents
         WHERE id = ? AND organization_id = ?
         LIMIT 1`,
      )
      .bind(documentId, organizationId)
      .first<Row>();
    if (!document) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO portal_message_attachments (
             id, message_id, document_id, object_key, file_name,
             content_type, bytes, disposition
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          rowId("mail_attachment"),
          messageId,
          documentId,
          String(document.object_key || ""),
          String(document.file_name || document.title || "Dokument"),
          String(document.content_type || "application/octet-stream"),
          Number(document.bytes || 0),
          document.object_key ? "ATTACHMENT" : "LINK",
        ),
    );
  }
  for (const assetId of [...new Set(assetIds)].slice(0, 8)) {
    const asset = await db
      .prepare(
        `SELECT * FROM portal_mail_assets
         WHERE id = ? AND organization_id = ?
         LIMIT 1`,
      )
      .bind(assetId, organizationId)
      .first<Row>();
    if (!asset) continue;
    statements.push(
      db
        .prepare(
          `INSERT INTO portal_message_attachments (
             id, message_id, object_key, file_name,
             content_type, bytes, disposition, content_id
           ) VALUES (?, ?, ?, ?, ?, ?, 'INLINE', ?)`,
        )
        .bind(
          rowId("mail_attachment"),
          messageId,
          String(asset.object_key),
          String(asset.file_name),
          String(asset.content_type),
          Number(asset.bytes || 0),
          `km-${assetId}`,
        ),
    );
  }
  if (statements.length) await db.batch(statements);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => cleanLine(item, 100)).filter(Boolean)
    : [];
}

export async function createMailDraft(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<DraftBody>(ctx.request, ctx.requestId, 128 * 1024);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const organization = await organizationForMail(db, organizationId);
  if (!organization) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const blocks = normalizeBlocks(parsed.value.blocks);
  let subject = cleanLine(parsed.value.subject, 300);
  let threadId = cleanLine(parsed.value.threadId, 100);
  let reference = "";
  if (threadId) {
    const thread = await db
      .prepare(
        "SELECT id, reference, subject FROM portal_threads WHERE id = ? AND organization_id = ? LIMIT 1",
      )
      .bind(threadId, organizationId)
      .first<{ id: string; reference: string; subject: string }>();
    if (!thread) return problem(404, "THREAD_NOT_FOUND", "Razgovor nije pronađen.", ctx.requestId);
    reference = thread.reference;
    subject ||= thread.subject;
  } else {
    subject ||= "Poruka KompMajstora";
    threadId = rowId("thread");
    reference = threadReference();
    await db
      .prepare(
        `INSERT INTO portal_threads (
           id, organization_id, case_id, project_id, subject,
           reference, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
      )
      .bind(
        threadId,
        organizationId,
        cleanLine(parsed.value.caseId, 100) || null,
        cleanLine(parsed.value.projectId, 100) || null,
        subject,
        reference,
        identity,
      )
      .run();
  }
  subject ||= "Poruka KompMajstora";
  const messageId = rowId("message");
  await db
    .prepare(
      `INSERT INTO portal_messages (
         id, thread_id, organization_id, direction, status,
         sender_email, recipient_email, subject, blocks_json, created_by
       ) VALUES (?, ?, ?, 'OUTBOUND', 'DRAFT', ?, ?, ?, ?, ?)`,
    )
    .bind(
      messageId,
      threadId,
      organizationId,
      ctx.env.PORTAL_FROM_EMAIL || ctx.env.INQUIRY_FROM_EMAIL || "info@kompmajstor.eu",
      organization.primary_contact_email,
      subject,
      JSON.stringify(blocks),
      identity,
    )
    .run();
  await attachDraftResources(
    db,
    organizationId,
    messageId,
    stringArray(parsed.value.documentIds),
    stringArray(parsed.value.assetIds),
  );
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "MAIL_DRAFT_CREATED",
    entityType: "MESSAGE",
    entityId: messageId,
    requestId: ctx.requestId,
    metadata: { threadId },
  });
  return json({ ok: true, messageId, threadId, reference }, 201);
}

export async function updateMailDraft(
  ctx: PortalRequestContext,
  identity: string,
  messageId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<DraftBody>(ctx.request, ctx.requestId, 128 * 1024);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await db
    .prepare("SELECT * FROM portal_messages WHERE id = ? AND status = 'DRAFT' LIMIT 1")
    .bind(messageId)
    .first<Row>();
  if (!existing) return problem(404, "DRAFT_NOT_FOUND", "Nacrt nije pronađen.", ctx.requestId);
  const blocks =
    parsed.value.blocks === undefined
      ? normalizeBlocks(JSON.parse(String(existing.blocks_json || "[]")))
      : normalizeBlocks(parsed.value.blocks);
  const subject = cleanLine(parsed.value.subject, 300) || String(existing.subject);
  await db.batch([
    db
      .prepare(
        `UPDATE portal_messages
         SET subject = ?, blocks_json = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(subject, JSON.stringify(blocks), messageId),
    db
      .prepare(
        `UPDATE portal_threads
         SET subject = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(subject, existing.thread_id),
    db.prepare("DELETE FROM portal_message_attachments WHERE message_id = ?").bind(messageId),
  ]);
  await attachDraftResources(
    db,
    String(existing.organization_id),
    messageId,
    stringArray(parsed.value.documentIds),
    stringArray(parsed.value.assetIds),
  );
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "MAIL_DRAFT_UPDATED",
    entityType: "MESSAGE",
    entityId: messageId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

export async function uploadMailAsset(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  if (!ctx.env.PORTAL_FILES) {
    return problem(503, "FILES_NOT_CONFIGURED", "Pohrana datoteka nije konfigurirana.", ctx.requestId);
  }
  const form = await ctx.request.formData();
  const organizationId = cleanLine(form.get("organizationId"), 100);
  const file = form.get("file");
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  if (!(file instanceof File) || !file.size) {
    return problem(400, "IMAGE_REQUIRED", "Odaberite sliku.", ctx.requestId);
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES) {
    return problem(
      400,
      "IMAGE_INVALID",
      "Slika mora biti PNG, JPEG, WEBP ili GIF i manja od 2 MB.",
      ctx.requestId,
    );
  }
  const bytes = await file.arrayBuffer();
  const assetId = rowId("mail_asset");
  const safeName = file.name.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 180) || "slika";
  const objectKey = `${organizationId}/mail-assets/${assetId}/${safeName}`;
  await ctx.env.PORTAL_FILES.put(objectKey, bytes, {
    httpMetadata: { contentType: file.type },
    customMetadata: { organizationId, uploadedBy: identity },
  });
  await db
    .prepare(
      `INSERT INTO portal_mail_assets (
         id, organization_id, object_key, file_name, content_type,
         bytes, sha256, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      assetId,
      organizationId,
      objectKey,
      safeName,
      file.type,
      file.size,
      await sha256Bytes(bytes),
      identity,
    )
    .run();
  return json({ ok: true, assetId, fileName: safeName, contentType: file.type }, 201);
}

export async function sendMailDraft(
  ctx: PortalRequestContext,
  identity: string,
  messageId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const message = await db
    .prepare(
      `SELECT m.*, t.reference
       FROM portal_messages m
       JOIN portal_threads t ON t.id = m.thread_id
       WHERE m.id = ? AND m.direction = 'OUTBOUND'
         AND m.status IN ('DRAFT', 'FAILED')
       LIMIT 1`,
    )
    .bind(messageId)
    .first<Row>();
  if (!message) return problem(404, "DRAFT_NOT_FOUND", "Nacrt nije pronađen.", ctx.requestId);
  const blocks = normalizeBlocks(JSON.parse(String(message.blocks_json || "[]")));
  if (!blocks.length) {
    return problem(400, "MESSAGE_EMPTY", "Dodajte sadržaj poruke.", ctx.requestId);
  }
  const attachmentTotal = await db
    .prepare(
      `SELECT COALESCE(SUM(bytes), 0) AS total
       FROM portal_message_attachments
       WHERE message_id = ? AND disposition <> 'LINK'`,
    )
    .bind(messageId)
    .first<{ total: number }>();
  if (Number(attachmentTotal?.total || 0) > MAX_TOTAL_ATTACHMENT_BYTES) {
    return problem(
      413,
      "ATTACHMENTS_TOO_LARGE",
      "Ukupna veličina privitaka mora biti manja od 6 MB.",
      ctx.requestId,
    );
  }
  await db
    .prepare(
      `UPDATE portal_messages
       SET status = 'QUEUED', queued_at = CURRENT_TIMESTAMP,
           error_detail = '', updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(messageId)
    .run();
  try {
    if (ctx.env.PORTAL_EVENTS) {
      await ctx.env.PORTAL_EVENTS.send({
        type: "PORTAL_MAIL",
        payload: { messageId },
      });
    } else {
      await deliverPortalMessage(ctx.env, messageId);
    }
  } catch (error) {
    await db
      .prepare(
        `UPDATE portal_messages
         SET status = 'FAILED', error_detail = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(error instanceof Error ? error.message : String(error), messageId)
      .run();
    return problem(502, "MAIL_QUEUE_FAILED", "Poruka nije predana na slanje.", ctx.requestId);
  }
  await audit(db, {
    organizationId: String(message.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "MAIL_QUEUED",
    entityType: "MESSAGE",
    entityId: messageId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, status: "QUEUED" });
}

export async function updateMailThreadStatus(
  ctx: PortalRequestContext,
  identity: string,
  threadId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<{ status?: unknown }>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const status = cleanEnum(parsed.value.status, THREAD_STATUSES, "OPEN");
  const result = await db
    .prepare(
      "UPDATE portal_threads SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    )
    .bind(status, threadId)
    .run();
  if (!result.meta.changes) {
    return problem(404, "THREAD_NOT_FOUND", "Razgovor nije pronađen.", ctx.requestId);
  }
  const thread = await db
    .prepare("SELECT organization_id FROM portal_threads WHERE id = ?")
    .bind(threadId)
    .first<{ organization_id: string }>();
  await audit(db, {
    organizationId: thread?.organization_id,
    actorType: "OPERATOR",
    actorId: identity,
    action: "MAIL_THREAD_UPDATED",
    entityType: "MAIL_THREAD",
    entityId: threadId,
    requestId: ctx.requestId,
    metadata: { status },
  });
  return json({ ok: true, status });
}

export async function convertMailThreadToCase(
  ctx: PortalRequestContext,
  identity: string,
  threadId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const thread = await db
    .prepare("SELECT * FROM portal_threads WHERE id = ? LIMIT 1")
    .bind(threadId)
    .first<Row>();
  if (!thread) return problem(404, "THREAD_NOT_FOUND", "Razgovor nije pronađen.", ctx.requestId);
  if (thread.case_id) return json({ ok: true, caseId: thread.case_id });
  const firstMessage = await db
    .prepare(
      `SELECT body_text FROM portal_messages
       WHERE thread_id = ? AND status <> 'DRAFT'
       ORDER BY created_at LIMIT 1`,
    )
    .bind(threadId)
    .first<{ body_text: string }>();
  const caseId = rowId("case");
  const caseNumber = await nextCaseNumber(db, String(thread.organization_id));
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_cases (
           id, organization_id, case_number, kind, priority, status,
           title, summary, source_channel, reply_token,
           client_visible, created_by
         ) VALUES (?, ?, ?, 'REQUEST', 'NORMAL', 'RECEIVED', ?, ?, 'EMAIL', ?, 1, ?)`,
      )
      .bind(
        caseId,
        thread.organization_id,
        caseNumber,
        thread.subject,
        cleanText(firstMessage?.body_text, 1_000),
        randomToken(24),
        identity,
      ),
    db
      .prepare(
        `UPDATE portal_threads
         SET case_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(caseId, threadId),
  ]);
  await audit(db, {
    organizationId: String(thread.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "MAIL_THREAD_CONVERTED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
    metadata: { threadId, caseNumber },
  });
  return json({ ok: true, caseId, caseNumber }, 201);
}

async function loadMailAttachments(
  env: PortalEnv,
  messageId: string,
): Promise<{
  providerAttachments: PortalMailAttachment[];
  assetContentIds: Map<string, string>;
}> {
  const db = portalDb(env);
  if (!db) throw new Error("Portal database is not configured");
  const rows = rowsOf(
    await db
      .prepare(
        `SELECT a.*, ma.id AS asset_id
         FROM portal_message_attachments a
         LEFT JOIN portal_mail_assets ma ON ma.object_key = a.object_key
         WHERE a.message_id = ?
         ORDER BY a.created_at`,
      )
      .bind(messageId)
      .all<Row>(),
  );
  const providerAttachments: PortalMailAttachment[] = [];
  const assetContentIds = new Map<string, string>();
  let total = 0;
  for (const item of rows) {
    if (item.disposition === "LINK" || !item.object_key) continue;
    if (!env.PORTAL_FILES) throw new Error("Portal file storage is not configured");
    const object = await env.PORTAL_FILES.get(String(item.object_key));
    if (!object) throw new Error(`Missing mail attachment: ${String(item.file_name)}`);
    const bytes = await object.arrayBuffer();
    total += bytes.byteLength;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new Error("Ukupna veličina privitaka prelazi 6 MB.");
    }
    const contentId = cleanLine(item.content_id, 160);
    providerAttachments.push({
      name: String(item.file_name),
      contentType: String(item.content_type || "application/octet-stream"),
      contentInBase64: b64(bytes),
      ...(contentId ? { contentId } : {}),
    });
    if (item.asset_id && contentId) {
      assetContentIds.set(String(item.asset_id), contentId);
    }
  }
  return { providerAttachments, assetContentIds };
}

export async function deliverPortalMessage(
  env: PortalEnv,
  messageId: string,
): Promise<void> {
  const db = portalDb(env);
  if (!db) throw new Error("Portal database is not configured");
  const message = await db
    .prepare(
      `SELECT m.*, t.reference, t.subject AS thread_subject,
              o.name AS organization_name, o.primary_contact_name,
              o.primary_contact_email
       FROM portal_messages m
       JOIN portal_threads t ON t.id = m.thread_id
       JOIN portal_organizations o ON o.id = m.organization_id
       WHERE m.id = ? AND m.direction = 'OUTBOUND'
       LIMIT 1`,
    )
    .bind(messageId)
    .first<Row>();
  if (!message || !["QUEUED", "FAILED"].includes(String(message.status))) {
    return;
  }
  const blocks = normalizeBlocks(JSON.parse(String(message.blocks_json || "[]")));
  const { providerAttachments, assetContentIds } = await loadMailAttachments(env, messageId);
  const rendered = renderBrandedEmail({
    organizationName: String(message.organization_name),
    recipientName: String(message.primary_contact_name || message.organization_name),
    reference: String(message.reference),
    blocks,
    assetContentIds,
    portalUrl: env.PORTAL_BASE_URL,
  });
  const lastInbound = await db
    .prepare(
      `SELECT external_id, references_json
       FROM portal_messages
       WHERE thread_id = ? AND direction = 'INBOUND' AND external_id <> ''
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(message.thread_id)
    .first<{ external_id: string; references_json: string }>();
  const subjectBase = stripThreadReference(String(message.subject));
  const subject = `${subjectBase} [${String(message.reference)}]`;
  const headers: Record<string, string> = {
    "X-KM-Thread": String(message.reference),
  };
  if (lastInbound?.external_id) {
    headers["In-Reply-To"] = lastInbound.external_id;
    const references = (() => {
      try {
        const parsed = JSON.parse(lastInbound.references_json || "[]");
        return Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        return [];
      }
    })();
    headers.References = [...references, lastInbound.external_id].join(" ").slice(0, 900);
  }
  const result = await sendPortalMail(env, {
    to: String(message.primary_contact_email),
    subject,
    text: rendered.text,
    html: rendered.html,
    replyTo: env.PORTAL_FROM_EMAIL || "support@example.com",
    headers,
    attachments: providerAttachments,
  });
  if (!result.ok) {
    await db
      .prepare(
        `UPDATE portal_messages
         SET status = 'FAILED', error_detail = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(result.detail, messageId)
      .run();
    throw new Error(result.detail || "Mail delivery failed");
  }
  await db.batch([
    db
      .prepare(
        `UPDATE portal_messages
         SET status = 'ACCEPTED', body_text = ?, body_html = ?,
             provider_operation_id = ?, accepted_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(rendered.text, rendered.html, result.operationLocation || "", messageId),
    db
      .prepare(
        `UPDATE portal_threads
         SET status = 'WAITING_CLIENT', last_message_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(message.thread_id),
  ]);
  await audit(db, {
    organizationId: String(message.organization_id),
    actorType: "SYSTEM",
    actorId: "mail-queue",
    action: "MAIL_ACCEPTED",
    entityType: "MESSAGE",
    entityId: messageId,
    metadata: { operationLocation: result.operationLocation || "" },
  });
}

export interface InboundCorrespondenceInput {
  organizationId: string;
  senderEmail: string;
  senderName: string;
  subject: string;
  text: string;
  html?: string;
  externalId: string;
  inReplyTo?: string;
  references?: string[];
  raw?: ArrayBuffer;
  attachments?: Array<{
    fileName: string;
    mimeType: string;
    content: ArrayBuffer;
  }>;
}

export async function recordInboundCorrespondence(
  env: PortalEnv,
  input: InboundCorrespondenceInput,
): Promise<{ threadId: string; messageId: string }> {
  const db = portalDb(env);
  if (!db) throw new Error("Portal database is not configured");
  const duplicate = await db
    .prepare("SELECT id, thread_id FROM portal_messages WHERE external_id = ? LIMIT 1")
    .bind(input.externalId)
    .first<{ id: string; thread_id: string }>();
  if (duplicate) return { threadId: duplicate.thread_id, messageId: duplicate.id };
  const referenceMatch = input.subject.match(/\[(KM-[A-Z0-9]{4,12})\]/i);
  let thread = input.inReplyTo
    ? await db
        .prepare(
          `SELECT t.*
           FROM portal_threads t
           JOIN portal_messages m ON m.thread_id = t.id
           WHERE m.external_id = ? AND t.organization_id = ?
           LIMIT 1`,
        )
        .bind(input.inReplyTo, input.organizationId)
        .first<Row>()
    : null;
  if (!thread && referenceMatch) {
    thread = await db
      .prepare(
        "SELECT * FROM portal_threads WHERE reference = ? AND organization_id = ? LIMIT 1",
      )
      .bind(referenceMatch[1].toUpperCase(), input.organizationId)
      .first<Row>();
  }
  let threadId = String(thread?.id || "");
  if (!threadId) {
    threadId = rowId("thread");
    await db
      .prepare(
        `INSERT INTO portal_threads (
           id, organization_id, subject, reference, status, created_by
         ) VALUES (?, ?, ?, ?, 'WAITING_KM', ?)`,
      )
      .bind(
        threadId,
        input.organizationId,
        stripThreadReference(input.subject) || "Poruka klijenta",
        referenceMatch?.[1]?.toUpperCase() || threadReference(),
        input.senderEmail,
      )
      .run();
  }
  const messageId = rowId("message");
  let rawObjectKey = "";
  if (input.raw && env.PORTAL_FILES) {
    rawObjectKey = `${input.organizationId}/mail/${threadId}/${messageId}/message.eml`;
    await env.PORTAL_FILES.put(rawObjectKey, input.raw, {
      httpMetadata: { contentType: "message/rfc822" },
      customMetadata: { organizationId: input.organizationId, threadId },
    });
  }
  await db
    .prepare(
      `INSERT INTO portal_messages (
         id, thread_id, organization_id, direction, status,
         sender_email, recipient_email, subject, body_text, body_html,
         external_id, in_reply_to, references_json, raw_object_key,
         created_by, received_at
       ) VALUES (?, ?, ?, 'INBOUND', 'RECEIVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    )
    .bind(
      messageId,
      threadId,
      input.organizationId,
      input.senderEmail,
      env.PORTAL_FROM_EMAIL || "support@example.com",
      cleanLine(input.subject, 300),
      cleanText(input.text, 40_000),
      cleanText(input.html, 80_000),
      cleanLine(input.externalId, 500),
      cleanLine(input.inReplyTo, 500),
      JSON.stringify((input.references || []).map((item) => cleanLine(item, 500)).filter(Boolean)),
      rawObjectKey,
      input.senderName || input.senderEmail,
    )
    .run();
  const attachmentStatements: D1PreparedStatement[] = [];
  for (const attachment of (input.attachments || []).slice(0, 12)) {
    if (!env.PORTAL_FILES || !attachment.content.byteLength) continue;
    const attachmentId = rowId("mail_attachment");
    const safeName =
      attachment.fileName.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 180) ||
      "privitak";
    const objectKey = `${input.organizationId}/mail/${threadId}/${messageId}/${attachmentId}/${safeName}`;
    await env.PORTAL_FILES.put(objectKey, attachment.content, {
      httpMetadata: { contentType: attachment.mimeType || "application/octet-stream" },
      customMetadata: { organizationId: input.organizationId, threadId, messageId },
    });
    attachmentStatements.push(
      db
        .prepare(
          `INSERT INTO portal_message_attachments (
             id, message_id, object_key, file_name, content_type,
             bytes, disposition
           ) VALUES (?, ?, ?, ?, ?, ?, 'ATTACHMENT')`,
        )
        .bind(
          attachmentId,
          messageId,
          objectKey,
          safeName,
          attachment.mimeType || "application/octet-stream",
          attachment.content.byteLength,
        ),
    );
  }
  if (attachmentStatements.length) await db.batch(attachmentStatements);
  await db
    .prepare(
      `UPDATE portal_threads
       SET status = 'WAITING_KM', last_message_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(threadId)
    .run();
  await audit(db, {
    organizationId: input.organizationId,
    actorType: "CLIENT",
    actorId: input.senderEmail,
    action: "MAIL_RECEIVED",
    entityType: "MAIL_THREAD",
    entityId: threadId,
    metadata: { messageId, externalId: input.externalId },
  });
  return { threadId, messageId };
}
