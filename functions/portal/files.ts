import { audit, caseBelongsToOrganization, portalDb, rowId } from "./db";
import {
  cleanEnum,
  cleanLine,
  isSafeExternalUrl,
  json,
  problem,
  sha256Bytes,
} from "./security";
import type {
  AuthContext,
  PortalRequestContext,
  PortalUser,
  Visibility,
} from "./types";

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const DOCUMENT_KINDS = [
  "ESTIMATE",
  "OFFER",
  "INVOICE",
  "REPORT",
  "AGREEMENT",
  "DIAGRAM",
  "RECOVERY",
  "WARRANTY",
  "OTHER",
] as const;
const PAYMENT_STATES = ["NOT_APPLICABLE", "OPEN", "PAID", "OVERDUE", "VOID"] as const;
const ALLOWED_CONTENT_TYPES = new Set([
  "application/pdf",
  "application/xml",
  "text/xml",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

function safeFileName(value: string): string {
  const cleaned = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ -]+/gu, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  return cleaned || "dokument";
}

async function filePayload(
  form: FormData,
  requestId: string,
): Promise<
  | { ok: true; file: File; bytes: ArrayBuffer; hash: string; fileName: string }
  | { ok: false; response: Response }
> {
  const entry = form.get("file");
  if (!(entry instanceof File)) {
    return {
      ok: false,
      response: problem(400, "FILE_REQUIRED", "Odaberite datoteku.", requestId),
    };
  }
  if (entry.size <= 0 || entry.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      response: problem(
        413,
        "FILE_SIZE",
        "Datoteka mora biti manja od 15 MB.",
        requestId,
      ),
    };
  }
  const contentType = entry.type.toLowerCase();
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    return {
      ok: false,
      response: problem(
        415,
        "FILE_TYPE",
        "Dopušteni su PDF, XML, tekstualni dokumenti, slike, DOCX i XLSX.",
        requestId,
      ),
    };
  }
  const bytes = await entry.arrayBuffer();
  return {
    ok: true,
    file: entry,
    bytes,
    hash: await sha256Bytes(bytes),
    fileName: safeFileName(entry.name),
  };
}

export async function uploadClientAttachment(
  ctx: PortalRequestContext,
  user: PortalUser,
  caseId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db || !ctx.env.PORTAL_FILES) {
    return problem(
      503,
      "FILES_NOT_CONFIGURED",
      "Pohrana datoteka još nije konfigurirana.",
      ctx.requestId,
    );
  }
  if (!(await caseBelongsToOrganization(db, caseId, user.organization_id))) {
    return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);
  }

  const form = await ctx.request.formData();
  const payload = await filePayload(form, ctx.requestId);
  if (!payload.ok) return payload.response;

  const attachmentId = rowId("attachment");
  const objectKey = `${user.organization_id}/cases/${caseId}/${attachmentId}/${payload.fileName}`;
  await ctx.env.PORTAL_FILES.put(objectKey, payload.bytes, {
    httpMetadata: { contentType: payload.file.type },
    customMetadata: {
      organizationId: user.organization_id,
      caseId,
      uploadedBy: user.id,
      sha256: payload.hash,
    },
  });
  await db
    .prepare(
      `INSERT INTO portal_attachments (
         id, organization_id, case_id, object_key, file_name, content_type,
         bytes, sha256, visibility, uploaded_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CLIENT', ?)`,
    )
    .bind(
      attachmentId,
      user.organization_id,
      caseId,
      objectKey,
      payload.fileName,
      payload.file.type,
      payload.file.size,
      payload.hash,
      user.id,
    )
    .run();
  await audit(db, {
    organizationId: user.organization_id,
    actorType: "CLIENT",
    actorId: user.id,
    action: "ATTACHMENT_UPLOADED",
    entityType: "ATTACHMENT",
    entityId: attachmentId,
    requestId: ctx.requestId,
    metadata: { caseId, fileName: payload.fileName, bytes: payload.file.size },
  });
  return json({ ok: true, id: attachmentId }, 201);
}

export async function uploadOperatorDocument(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const form = await ctx.request.formData();
  const organizationId = cleanLine(form.get("organizationId"), 100);
  const caseId = cleanLine(form.get("caseId"), 100);
  const title = cleanLine(form.get("title"), 240);
  const kind = cleanEnum(form.get("kind"), DOCUMENT_KINDS, "OTHER");
  const externalUrl = cleanLine(form.get("externalUrl"), 1_500);
  const issuedOn = cleanLine(form.get("issuedOn"), 20) || null;
  const dueOn = cleanLine(form.get("dueOn"), 20) || null;
  const totalRaw = cleanLine(form.get("totalCents"), 20);
  const totalCents = totalRaw ? Math.max(0, Math.round(Number(totalRaw))) : null;
  const currency = cleanLine(form.get("currency"), 3).toUpperCase() || "EUR";
  const paymentStatus = cleanEnum(
    form.get("paymentStatus"),
    PAYMENT_STATES,
    "NOT_APPLICABLE",
  );
  const clientVisible = form.get("clientVisible") === "0" ? 0 : 1;

  if (!organizationId || !title || (externalUrl && !isSafeExternalUrl(externalUrl))) {
    return problem(
      400,
      "DOCUMENT_INVALID",
      "Dokument mora imati klijenta, naslov i valjanu HTTPS poveznicu.",
      ctx.requestId,
    );
  }
  if (caseId && !(await caseBelongsToOrganization(db, caseId, organizationId))) {
    return problem(400, "CASE_MISMATCH", "Zahtjev ne pripada odabranom klijentu.", ctx.requestId);
  }

  const entry = form.get("file");
  let objectKey = "";
  let fileName = "";
  let contentType = "";
  let bytes = 0;
  let hash = "";
  if (entry instanceof File && entry.size > 0) {
    if (!ctx.env.PORTAL_FILES) {
      return problem(
        503,
        "FILES_NOT_CONFIGURED",
        "Pohrana datoteka još nije konfigurirana.",
        ctx.requestId,
      );
    }
    const payload = await filePayload(form, ctx.requestId);
    if (!payload.ok) return payload.response;
    const documentId = rowId("document");
    objectKey = `${organizationId}/documents/${documentId}/${payload.fileName}`;
    await ctx.env.PORTAL_FILES.put(objectKey, payload.bytes, {
      httpMetadata: { contentType: payload.file.type },
      customMetadata: {
        organizationId,
        uploadedBy: identity,
        sha256: payload.hash,
      },
    });
    fileName = payload.fileName;
    contentType = payload.file.type;
    bytes = payload.file.size;
    hash = payload.hash;
    await db
      .prepare(
        `INSERT INTO portal_documents (
           id, organization_id, case_id, kind, title, object_key, external_url,
           content_type, file_name, bytes, sha256, issued_on, due_on,
           total_cents, currency, payment_status, client_visible
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        documentId,
        organizationId,
        caseId || null,
        kind,
        title,
        objectKey,
        externalUrl,
        contentType,
        fileName,
        bytes,
        hash,
        issuedOn,
        dueOn,
        totalCents,
        currency,
        paymentStatus,
        clientVisible,
      )
      .run();
    await audit(db, {
      organizationId,
      actorType: "OPERATOR",
      actorId: identity,
      action: "DOCUMENT_CREATED",
      entityType: "DOCUMENT",
      entityId: documentId,
      requestId: ctx.requestId,
    });
    return json({ ok: true, id: documentId }, 201);
  }

  if (!externalUrl) {
    return problem(
      400,
      "DOCUMENT_SOURCE_REQUIRED",
      "Dodajte datoteku ili HTTPS poveznicu.",
      ctx.requestId,
    );
  }

  const documentId = rowId("document");
  await db
    .prepare(
      `INSERT INTO portal_documents (
         id, organization_id, case_id, kind, title, external_url,
         issued_on, due_on, total_cents, currency, payment_status, client_visible
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      documentId,
      organizationId,
      caseId || null,
      kind,
      title,
      externalUrl,
      issuedOn,
      dueOn,
      totalCents,
      currency,
      paymentStatus,
      clientVisible,
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "DOCUMENT_CREATED",
    entityType: "DOCUMENT",
    entityId: documentId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, id: documentId }, 201);
}

function contentDisposition(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function downloadPortalFile(
  ctx: PortalRequestContext,
  auth: AuthContext,
  fileId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db || !ctx.env.PORTAL_FILES) {
    return problem(
      503,
      "FILES_NOT_CONFIGURED",
      "Pohrana datoteka još nije konfigurirana.",
      ctx.requestId,
    );
  }
  const clientOrganizationId = auth.kind === "client" ? auth.user.organization_id : "";
  const attachment = await db
    .prepare(
      `SELECT id, organization_id, object_key, file_name, content_type, visibility
       FROM portal_attachments WHERE id = ? LIMIT 1`,
    )
    .bind(fileId)
    .first<Record<string, unknown>>();
  const document = attachment
    ? null
    : await db
        .prepare(
          `SELECT id, organization_id, object_key, file_name, content_type, client_visible
           FROM portal_documents WHERE id = ? LIMIT 1`,
        )
        .bind(fileId)
        .first<Record<string, unknown>>();
  const record = attachment || document;
  if (!record || typeof record.organization_id !== "string") {
    return problem(404, "FILE_NOT_FOUND", "Datoteka nije pronađena.", ctx.requestId);
  }
  if (auth.kind === "client") {
    const visible =
      attachment ? attachment.visibility !== "OPERATOR" : Number(document?.client_visible) === 1;
    if (record.organization_id !== clientOrganizationId || !visible) {
      return problem(404, "FILE_NOT_FOUND", "Datoteka nije pronađena.", ctx.requestId);
    }
  }
  const objectKey = cleanLine(record.object_key, 1_000);
  if (!objectKey) {
    return problem(404, "FILE_NOT_FOUND", "Datoteka nema pohranjenu datoteku.", ctx.requestId);
  }
  const object = await ctx.env.PORTAL_FILES.get(objectKey);
  if (!object) {
    return problem(404, "FILE_NOT_FOUND", "Datoteka nije pronađena.", ctx.requestId);
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", cleanLine(record.content_type, 200) || "application/octet-stream");
  headers.set("content-disposition", contentDisposition(cleanLine(record.file_name, 180)));
  headers.set("cache-control", "private, no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(object.body, { headers });
}
