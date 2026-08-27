import { audit, nextCaseNumber, portalDb, rowId } from "./db";
import { caseDetail, clientSnapshot } from "./data";
import { uploadClientAttachment } from "./files";
import { enqueuePortalMail } from "./mail";
import {
  allowedPortalOrigin,
  applyRateLimit,
  cleanEnum,
  cleanLine,
  cleanText,
  json,
  problem,
  readJson,
} from "./security";
import type {
  CaseKind,
  CasePriority,
  PortalRequestContext,
  PortalUser,
} from "./types";

const CASE_KINDS = ["INCIDENT", "REQUEST", "CHANGE", "ADVISORY"] as const;
const CASE_PRIORITIES = ["CRITICAL", "HIGH", "NORMAL", "PLANNED"] as const;

interface CreateCaseBody {
  kind?: unknown;
  priority?: unknown;
  title?: unknown;
  description?: unknown;
  systemId?: unknown;
}

interface CommentBody {
  body?: unknown;
}

interface DecisionBody {
  response?: unknown;
  note?: unknown;
  version?: unknown;
}

async function requireClientWrite(
  ctx: PortalRequestContext,
  user: PortalUser,
): Promise<Response | null> {
  if (!allowedPortalOrigin(ctx.request, ctx.env)) {
    return problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten.", ctx.requestId);
  }
  const allowed = await applyRateLimit(ctx.env.RL_PORTAL_WRITE, `write:${user.id}`);
  return allowed
    ? null
    : problem(
        429,
        "RATE_LIMITED",
        "Previše zahtjeva u kratkom vremenu. Pričekajte i pokušajte ponovno.",
        ctx.requestId,
      );
}

async function notifyOperator(
  ctx: PortalRequestContext,
  user: PortalUser,
  subject: string,
  lines: string[],
): Promise<void> {
  const target = ctx.env.INQUIRY_TO_EMAIL || "";
  if (!target) return;
  const result = await enqueuePortalMail(ctx.env, {
    to: target,
    subject,
    text: [
      `Klijent: ${user.organization_name}`,
      `Kontakt: ${user.name} <${user.email}>`,
      "",
      ...lines,
    ].join("\n"),
    replyTo: user.email,
  });
  if (!result.ok) {
    console.error("[portal.client_notification_failed]", {
      requestId: ctx.requestId,
      status: result.status,
      detail: result.detail,
    });
  }
}

export async function getClientBootstrap(
  ctx: PortalRequestContext,
  user: PortalUser,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  return json(await clientSnapshot(db, user.organization_id));
}

export async function getClientCase(
  ctx: PortalRequestContext,
  user: PortalUser,
  caseId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const detail = await caseDetail(db, user.organization_id, caseId, false);
  if (!detail) return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);
  return json(detail);
}

export async function createClientCase(
  ctx: PortalRequestContext,
  user: PortalUser,
): Promise<Response> {
  const blocked = await requireClientWrite(ctx, user);
  if (blocked) return blocked;
  const parsed = await readJson<CreateCaseBody>(ctx.request, ctx.requestId, 32 * 1024);
  if (!parsed.ok) return parsed.response;

  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const kind = cleanEnum<CaseKind>(parsed.value.kind, CASE_KINDS, "REQUEST");
  const priority = cleanEnum<CasePriority>(
    parsed.value.priority,
    CASE_PRIORITIES,
    kind === "INCIDENT" ? "HIGH" : "NORMAL",
  );
  const title = cleanLine(parsed.value.title, 240);
  const description = cleanText(parsed.value.description, 8_000);
  const systemId = cleanLine(parsed.value.systemId, 100);
  if (!title || !description) {
    return problem(
      400,
      "CASE_INCOMPLETE",
      "Upišite kratak naslov i opišite što trebate.",
      ctx.requestId,
    );
  }
  if (systemId) {
    const system = await db
      .prepare("SELECT 1 AS hit FROM portal_systems WHERE id = ? AND organization_id = ?")
      .bind(systemId, user.organization_id)
      .first<{ hit: number }>();
    if (!system) {
      return problem(400, "SYSTEM_MISMATCH", "Odabrani sustav nije dostupan.", ctx.requestId);
    }
  }

  const caseId = rowId("case");
  const eventId = rowId("event");
  const caseNumber = await nextCaseNumber(db, user.organization_id);
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_cases (
           id, organization_id, system_id, case_number, kind, priority, status,
           title, summary, source_channel, reply_token, client_visible, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, 'RECEIVED', ?, ?, 'PORTAL', ?, 1, ?)`,
      )
      .bind(
        caseId,
        user.organization_id,
        systemId || null,
        caseNumber,
        kind,
        priority,
        title,
        description.slice(0, 1_000),
        crypto.randomUUID().replace(/-/g, ""),
        user.name,
      ),
    db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, 'REPORTED', ?, 'CLIENT', 'CLIENT', ?)`,
      )
      .bind(eventId, user.organization_id, caseId, description, user.name),
  ]);
  await audit(db, {
    organizationId: user.organization_id,
    actorType: "CLIENT",
    actorId: user.id,
    action: "CASE_CREATED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
    metadata: { kind, priority, caseNumber },
  });
  await notifyOperator(ctx, user, `Novi zahtjev #${caseNumber}: ${title}`, [
    `Vrsta: ${kind}`,
    `Prioritet: ${priority}`,
    "",
    description,
  ]);

  return json(
    {
      ok: true,
      case: await caseDetail(db, user.organization_id, caseId, false),
    },
    201,
  );
}

export async function addClientCaseEvent(
  ctx: PortalRequestContext,
  user: PortalUser,
  caseId: string,
): Promise<Response> {
  const blocked = await requireClientWrite(ctx, user);
  if (blocked) return blocked;
  const parsed = await readJson<CommentBody>(ctx.request, ctx.requestId, 20 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = cleanText(parsed.value.body, 8_000);
  if (!body) {
    return problem(400, "COMMENT_REQUIRED", "Upišite poruku.", ctx.requestId);
  }
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const item = await db
    .prepare(
      "SELECT id, case_number, title FROM portal_cases WHERE id = ? AND organization_id = ? AND client_visible = 1",
    )
    .bind(caseId, user.organization_id)
    .first<{ id: string; case_number: number; title: string }>();
  if (!item) return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);

  const eventId = rowId("event");
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, 'COMMENT', ?, 'CLIENT', 'CLIENT', ?)`,
      )
      .bind(eventId, user.organization_id, caseId, body, user.name),
    db
      .prepare(
        `UPDATE portal_cases
         SET status = CASE WHEN status = 'WAITING_CLIENT' THEN 'ACTIVE' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(caseId),
  ]);
  await audit(db, {
    organizationId: user.organization_id,
    actorType: "CLIENT",
    actorId: user.id,
    action: "CASE_COMMENTED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
  });
  await notifyOperator(ctx, user, `Nova poruka na zahtjevu #${item.case_number}`, [
    item.title,
    "",
    body,
  ]);
  return json({ ok: true, eventId }, 201);
}

export async function respondToDecision(
  ctx: PortalRequestContext,
  user: PortalUser,
  decisionId: string,
): Promise<Response> {
  const blocked = await requireClientWrite(ctx, user);
  if (blocked) return blocked;
  const parsed = await readJson<DecisionBody>(ctx.request, ctx.requestId, 16 * 1024);
  if (!parsed.ok) return parsed.response;
  const response = cleanLine(parsed.value.response, 20).toUpperCase();
  const note = cleanText(parsed.value.note, 2_000);
  const version = Math.max(1, Number(parsed.value.version || 1));
  if (response !== "APPROVED" && response !== "DECLINED") {
    return problem(
      400,
      "DECISION_INVALID",
      "Odaberite odobrenje ili odbijanje.",
      ctx.requestId,
    );
  }
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const decision = await db
    .prepare(
      `SELECT * FROM portal_decisions
       WHERE id = ? AND organization_id = ? AND status = 'PENDING'
       LIMIT 1`,
    )
    .bind(decisionId, user.organization_id)
    .first<Record<string, unknown>>();
  if (!decision) {
    return problem(
      404,
      "DECISION_NOT_FOUND",
      "Odluka više nije dostupna.",
      ctx.requestId,
    );
  }
  if (Number(decision.version) !== version) {
    return problem(
      409,
      "DECISION_CHANGED",
      "Preporuka je u međuvremenu izmijenjena. Osvježite prikaz prije odluke.",
      ctx.requestId,
    );
  }

  const update = await db
    .prepare(
      `UPDATE portal_decisions
       SET status = ?, responded_at = CURRENT_TIMESTAMP,
           response_note = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'PENDING' AND version = ?`,
    )
    .bind(response, note, decisionId, version)
    .run();
  if (!Number(update.meta.changes || 0)) {
    return problem(
      409,
      "DECISION_CHANGED",
      "Odluka je već obrađena. Osvježite prikaz.",
      ctx.requestId,
    );
  }
  if (typeof decision.case_id === "string" && decision.case_id) {
    await db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, 'DECISION', ?, 'CLIENT', 'CLIENT', ?)`,
      )
      .bind(
        rowId("event"),
        user.organization_id,
        decision.case_id,
        `${response === "APPROVED" ? "Odobreno" : "Odbijeno"}: ${String(decision.title)}${note ? `\n${note}` : ""}`,
        user.name,
      )
      .run();
  }
  await audit(db, {
    organizationId: user.organization_id,
    actorType: "CLIENT",
    actorId: user.id,
    action: response === "APPROVED" ? "DECISION_APPROVED" : "DECISION_DECLINED",
    entityType: "DECISION",
    entityId: decisionId,
    requestId: ctx.requestId,
    metadata: { version, note },
  });
  await notifyOperator(ctx, user, `Odluka: ${String(decision.title)}`, [
    response === "APPROVED" ? "Klijent je odobrio preporuku." : "Klijent je odbio preporuku.",
    note ? `Napomena: ${note}` : "",
  ]);
  return json({ ok: true, status: response });
}

export async function uploadClientCaseFile(
  ctx: PortalRequestContext,
  user: PortalUser,
  caseId: string,
): Promise<Response> {
  const blocked = await requireClientWrite(ctx, user);
  if (blocked) return blocked;
  return uploadClientAttachment(ctx, user, caseId);
}
