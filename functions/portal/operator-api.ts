import { audit, nextCaseNumber, organizationById, portalDb, rowId } from "./db";
import { caseDetail, operatorSnapshot } from "./data";
import { uploadOperatorDocument } from "./files";
import { enqueuePortalMail } from "./mail";
import {
  allowedPortalOrigin,
  cleanEnum,
  cleanLine,
  cleanText,
  isSafeExternalUrl,
  json,
  problem,
  readJson,
} from "./security";
import type {
  CaseKind,
  CasePriority,
  CaseStatus,
  CoverageRole,
  HealthStatus,
  PortalRequestContext,
  Visibility,
} from "./types";

const CASE_KINDS = ["INCIDENT", "REQUEST", "CHANGE", "ADVISORY"] as const;
const CASE_PRIORITIES = ["CRITICAL", "HIGH", "NORMAL", "PLANNED"] as const;
const CASE_STATUSES = [
  "RECEIVED",
  "TRIAGE",
  "SCHEDULED",
  "ACTIVE",
  "WAITING_CLIENT",
  "MONITORING",
  "RESOLVED",
  "CLOSED",
] as const;
const COVERAGE_ROLES = ["MANAGED", "MONITORED", "THIRD_PARTY", "UNOWNED"] as const;
const HEALTH_STATUSES = ["HEALTHY", "DEGRADED", "OUTAGE", "UNKNOWN"] as const;
const VISIBILITIES = ["OPERATOR", "CLIENT", "PUBLIC"] as const;
const SERVICE_MODELS = ["HOURLY", "MONTHLY", "PROJECT"] as const;
const DECISION_STATUSES = ["PENDING", "APPROVED", "DECLINED", "EXPIRED", "SUPERSEDED"] as const;
const RENEWAL_STATUSES = [
  "UPCOMING",
  "DECISION_REQUIRED",
  "APPROVED",
  "COMPLETED",
  "CANCELLED",
] as const;

function numberOrNull(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function booleanInt(value: unknown, fallback = 1): number {
  if (value === true || value === 1 || value === "1") return 1;
  if (value === false || value === 0 || value === "0") return 0;
  return fallback;
}

function validSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function operatorDisplayName(ctx: PortalRequestContext, identity: string): string {
  return cleanLine(ctx.env.PORTAL_OPERATOR_NAME, 160) || identity;
}

async function relatedRecordBelongs(
  db: D1Database,
  table: "portal_cases" | "portal_projects" | "portal_systems",
  id: string,
  organizationId: string,
): Promise<boolean> {
  if (!id) return true;
  const record = await db
    .prepare(`SELECT 1 AS hit FROM ${table} WHERE id = ? AND organization_id = ? LIMIT 1`)
    .bind(id, organizationId)
    .first<{ hit: number }>();
  return Boolean(record);
}

async function requireWriteOrigin(ctx: PortalRequestContext): Promise<Response | null> {
  return allowedPortalOrigin(ctx.request, ctx.env)
    ? null
    : problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten.", ctx.requestId);
}

export async function getOperatorBootstrap(
  ctx: PortalRequestContext,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const organizationId = cleanLine(ctx.url.searchParams.get("organizationId"), 100);
  return json(await operatorSnapshot(db, organizationId || undefined));
}

export async function getOperatorCase(
  ctx: PortalRequestContext,
  caseId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const organizationId = cleanLine(ctx.url.searchParams.get("organizationId"), 100);
  if (!organizationId) {
    return problem(400, "ORGANIZATION_REQUIRED", "Odaberite klijenta.", ctx.requestId);
  }
  const detail = await caseDetail(db, organizationId, caseId, true);
  if (!detail) return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);
  return json(detail);
}

interface OrganizationBody {
  id?: unknown;
  slug?: unknown;
  name?: unknown;
  legalName?: unknown;
  primaryContactName?: unknown;
  primaryContactEmail?: unknown;
  serviceModel?: unknown;
  monthlyBudgetMinutes?: unknown;
  rolloverMinutes?: unknown;
  operatorNote?: unknown;
  nextReviewAt?: unknown;
  publicStatusEnabled?: unknown;
  status?: unknown;
}

export async function createOrganization(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<OrganizationBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);

  const slug = cleanLine(parsed.value.slug, 80).toLowerCase();
  const name = cleanLine(parsed.value.name, 160);
  const legalName = cleanLine(parsed.value.legalName, 240);
  const contactName = cleanLine(parsed.value.primaryContactName, 160);
  const email = cleanLine(parsed.value.primaryContactEmail, 254).toLowerCase();
  const serviceModel = cleanEnum(parsed.value.serviceModel, SERVICE_MODELS, "HOURLY");
  if (!validSlug(slug) || !name || !contactName || !validEmail(email)) {
    return problem(
      400,
      "ORGANIZATION_INVALID",
      "Klijent treba valjan naziv, oznaku i kontaktnu e-adresu.",
      ctx.requestId,
    );
  }
  const organizationId = cleanLine(parsed.value.id, 100) || rowId("org");
  const userId = rowId("user");
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_organizations (
           id, slug, name, legal_name, primary_contact_name, primary_contact_email,
           service_model, monthly_budget_minutes, rollover_minutes,
           operator_note, next_review_at, public_status_enabled
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        organizationId,
        slug,
        name,
        legalName,
        contactName,
        email,
        serviceModel,
        Math.max(0, numberOrNull(parsed.value.monthlyBudgetMinutes) || 0),
        Math.max(0, numberOrNull(parsed.value.rolloverMinutes) || 0),
        cleanText(parsed.value.operatorNote, 2_000),
        cleanLine(parsed.value.nextReviewAt, 40) || null,
        booleanInt(parsed.value.publicStatusEnabled, 0),
      ),
    db
      .prepare(
        `INSERT INTO portal_users (id, organization_id, email, name)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(userId, organizationId, email, contactName),
    db
      .prepare(
        `INSERT INTO portal_public_status (
           organization_id, slug, headline, summary, enabled
         ) VALUES (?, ?, '', '', ?)`,
      )
      .bind(organizationId, slug, booleanInt(parsed.value.publicStatusEnabled, 0)),
  ]);
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "ORGANIZATION_CREATED",
    entityType: "ORGANIZATION",
    entityId: organizationId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, organizationId, userId }, 201);
}

export async function updateOrganization(
  ctx: PortalRequestContext,
  identity: string,
  organizationId: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<OrganizationBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await organizationById(db, organizationId);
  if (!existing) return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);

  const name = cleanLine(parsed.value.name, 160) || String(existing.name);
  const legalName =
    parsed.value.legalName === undefined
      ? String(existing.legal_name || "")
      : cleanLine(parsed.value.legalName, 240);
  const contactName =
    cleanLine(parsed.value.primaryContactName, 160) ||
    String(existing.primary_contact_name);
  const email =
    cleanLine(parsed.value.primaryContactEmail, 254).toLowerCase() ||
    String(existing.primary_contact_email);
  const serviceModel = cleanEnum(
    parsed.value.serviceModel ?? existing.service_model,
    SERVICE_MODELS,
    "HOURLY",
  );
  const status = cleanEnum(
    parsed.value.status ?? existing.status,
    ["ACTIVE", "PAUSED", "ARCHIVED"] as const,
    "ACTIVE",
  );
  if (!name || !contactName || !validEmail(email)) {
    return problem(400, "ORGANIZATION_INVALID", "Podaci o klijentu nisu valjani.", ctx.requestId);
  }

  await db.batch([
    db
      .prepare(
        `UPDATE portal_organizations SET
           name = ?, legal_name = ?, primary_contact_name = ?,
           primary_contact_email = ?, service_model = ?,
           monthly_budget_minutes = ?, rollover_minutes = ?,
           operator_note = ?, next_review_at = ?,
           public_status_enabled = ?, status = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`,
      )
      .bind(
        name,
        legalName,
        contactName,
        email,
        serviceModel,
        Math.max(
          0,
          numberOrNull(parsed.value.monthlyBudgetMinutes) ??
            Number(existing.monthly_budget_minutes || 0),
        ),
        Math.max(
          0,
          numberOrNull(parsed.value.rolloverMinutes) ??
            Number(existing.rollover_minutes || 0),
        ),
        parsed.value.operatorNote === undefined
          ? String(existing.operator_note || "")
          : cleanText(parsed.value.operatorNote, 2_000),
        parsed.value.nextReviewAt === undefined
          ? existing.next_review_at || null
          : cleanLine(parsed.value.nextReviewAt, 40) || null,
        parsed.value.publicStatusEnabled === undefined
          ? Number(existing.public_status_enabled || 0)
          : booleanInt(parsed.value.publicStatusEnabled, 0),
        status,
        organizationId,
      ),
    db
      .prepare(
        `UPDATE portal_users SET email = ?, name = ?
         WHERE organization_id = ? AND id = (
           SELECT id FROM portal_users WHERE organization_id = ? ORDER BY created_at LIMIT 1
         )`,
      )
      .bind(email, contactName, organizationId, organizationId),
    db
      .prepare(
        `UPDATE portal_public_status SET enabled = ?, updated_at = CURRENT_TIMESTAMP
         WHERE organization_id = ?`,
      )
      .bind(
        parsed.value.publicStatusEnabled === undefined
          ? Number(existing.public_status_enabled || 0)
          : booleanInt(parsed.value.publicStatusEnabled, 0),
        organizationId,
      ),
  ]);
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "ORGANIZATION_UPDATED",
    entityType: "ORGANIZATION",
    entityId: organizationId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface OperatorCaseBody {
  organizationId?: unknown;
  systemId?: unknown;
  kind?: unknown;
  priority?: unknown;
  status?: unknown;
  title?: unknown;
  summary?: unknown;
  impact?: unknown;
  cause?: unknown;
  resolution?: unknown;
  prevention?: unknown;
  sourceChannel?: unknown;
  clientVisible?: unknown;
}

export async function createOperatorCase(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<OperatorCaseBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const title = cleanLine(parsed.value.title, 240);
  const summary = cleanText(parsed.value.summary, 8_000);
  if (!organizationId || !title) {
    return problem(400, "CASE_INCOMPLETE", "Odaberite klijenta i upišite naslov.", ctx.requestId);
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const systemId = cleanLine(parsed.value.systemId, 100);
  if (
    systemId &&
    !(await relatedRecordBelongs(db, "portal_systems", systemId, organizationId))
  ) {
    return problem(
      400,
      "SYSTEM_MISMATCH",
      "Odabrani sustav ne pripada ovom klijentu.",
      ctx.requestId,
    );
  }
  const caseId = rowId("case");
  const caseNumber = await nextCaseNumber(db, organizationId);
  const kind = cleanEnum<CaseKind>(parsed.value.kind, CASE_KINDS, "REQUEST");
  const priority = cleanEnum<CasePriority>(parsed.value.priority, CASE_PRIORITIES, "NORMAL");
  const status = cleanEnum<CaseStatus>(parsed.value.status, CASE_STATUSES, "RECEIVED");
  const displayName = operatorDisplayName(ctx, identity);
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_cases (
           id, organization_id, system_id, case_number, kind, priority, status,
           title, summary, impact, cause, resolution, prevention, source_channel,
           reply_token, client_visible, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        caseId,
        organizationId,
        systemId || null,
        caseNumber,
        kind,
        priority,
        status,
        title,
        summary,
        cleanText(parsed.value.impact, 4_000),
        cleanText(parsed.value.cause, 4_000),
        cleanText(parsed.value.resolution, 4_000),
        cleanText(parsed.value.prevention, 4_000),
        cleanEnum(
          parsed.value.sourceChannel,
          ["PORTAL", "EMAIL", "PHONE", "MONITOR"] as const,
          "PHONE",
        ),
        crypto.randomUUID().replace(/-/g, ""),
        booleanInt(parsed.value.clientVisible, 1),
        displayName,
      ),
    db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, 'OPENED', ?, ?, 'OPERATOR', ?)`,
      )
      .bind(
        rowId("event"),
        organizationId,
        caseId,
        summary || title,
        booleanInt(parsed.value.clientVisible, 1) ? "CLIENT" : "OPERATOR",
        displayName,
      ),
  ]);
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "CASE_CREATED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, caseId, caseNumber }, 201);
}

export async function updateOperatorCase(
  ctx: PortalRequestContext,
  identity: string,
  caseId: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<OperatorCaseBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await db
    .prepare("SELECT * FROM portal_cases WHERE id = ? LIMIT 1")
    .bind(caseId)
    .first<Record<string, unknown>>();
  if (!existing) return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);

  const status = cleanEnum<CaseStatus>(
    parsed.value.status ?? existing.status,
    CASE_STATUSES,
    "RECEIVED",
  );
  const systemId =
    parsed.value.systemId === undefined
      ? cleanLine(existing.system_id, 100)
      : cleanLine(parsed.value.systemId, 100);
  if (
    systemId &&
    !(await relatedRecordBelongs(
      db,
      "portal_systems",
      systemId,
      String(existing.organization_id),
    ))
  ) {
    return problem(
      400,
      "SYSTEM_MISMATCH",
      "Odabrani sustav ne pripada ovom klijentu.",
      ctx.requestId,
    );
  }
  await db
    .prepare(
      `UPDATE portal_cases SET
         system_id = ?, kind = ?, priority = ?, status = ?, title = ?,
         summary = ?, impact = ?, cause = ?, resolution = ?, prevention = ?,
         client_visible = ?,
         acknowledged_at = CASE
           WHEN ? IN ('TRIAGE','SCHEDULED','ACTIVE','WAITING_CLIENT','MONITORING','RESOLVED','CLOSED')
             THEN COALESCE(acknowledged_at, CURRENT_TIMESTAMP)
           ELSE acknowledged_at END,
         resolved_at = CASE
           WHEN ? IN ('RESOLVED','CLOSED') THEN COALESCE(resolved_at, CURRENT_TIMESTAMP)
           ELSE NULL END,
         closed_at = CASE WHEN ? = 'CLOSED' THEN COALESCE(closed_at, CURRENT_TIMESTAMP) ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      systemId || null,
      cleanEnum<CaseKind>(parsed.value.kind ?? existing.kind, CASE_KINDS, "REQUEST"),
      cleanEnum<CasePriority>(
        parsed.value.priority ?? existing.priority,
        CASE_PRIORITIES,
        "NORMAL",
      ),
      status,
      cleanLine(parsed.value.title, 240) || String(existing.title),
      parsed.value.summary === undefined
        ? String(existing.summary || "")
        : cleanText(parsed.value.summary, 8_000),
      parsed.value.impact === undefined
        ? String(existing.impact || "")
        : cleanText(parsed.value.impact, 4_000),
      parsed.value.cause === undefined
        ? String(existing.cause || "")
        : cleanText(parsed.value.cause, 4_000),
      parsed.value.resolution === undefined
        ? String(existing.resolution || "")
        : cleanText(parsed.value.resolution, 4_000),
      parsed.value.prevention === undefined
        ? String(existing.prevention || "")
        : cleanText(parsed.value.prevention, 4_000),
      parsed.value.clientVisible === undefined
        ? Number(existing.client_visible)
        : booleanInt(parsed.value.clientVisible, 1),
      status,
      status,
      status,
      caseId,
    )
    .run();
  if (status !== existing.status) {
    await db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, 'STATUS', ?, 'CLIENT', 'OPERATOR', ?)`,
      )
      .bind(
        rowId("event"),
        existing.organization_id,
        caseId,
        `Status je promijenjen iz ${String(existing.status)} u ${status}.`,
        operatorDisplayName(ctx, identity),
      )
      .run();
  }
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "CASE_UPDATED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
    metadata: { status },
  });
  return json({ ok: true });
}

interface EventBody {
  body?: unknown;
  eventType?: unknown;
  visibility?: unknown;
  notifyClient?: unknown;
}

export async function addOperatorCaseEvent(
  ctx: PortalRequestContext,
  identity: string,
  caseId: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<EventBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const body = cleanText(parsed.value.body, 12_000);
  if (!body) return problem(400, "EVENT_REQUIRED", "Upišite bilješku.", ctx.requestId);
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const item = await db
    .prepare(
      `SELECT c.id, c.organization_id, c.case_number, c.title,
              o.primary_contact_email, o.primary_contact_name
       FROM portal_cases c
       JOIN portal_organizations o ON o.id = c.organization_id
       WHERE c.id = ? LIMIT 1`,
    )
    .bind(caseId)
    .first<Record<string, unknown>>();
  if (!item) return problem(404, "CASE_NOT_FOUND", "Zahtjev nije pronađen.", ctx.requestId);
  const visibility = cleanEnum<Visibility>(
    parsed.value.visibility,
    VISIBILITIES,
    "CLIENT",
  );
  const eventId = rowId("event");
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_case_events (
           id, organization_id, case_id, event_type, body, visibility,
           actor_type, actor_name
         ) VALUES (?, ?, ?, ?, ?, ?, 'OPERATOR', ?)`,
      )
      .bind(
        eventId,
        item.organization_id,
        caseId,
        cleanLine(parsed.value.eventType, 60).toUpperCase() || "UPDATE",
        body,
        visibility,
        operatorDisplayName(ctx, identity),
      ),
    db
      .prepare("UPDATE portal_cases SET updated_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(caseId),
  ]);
  await audit(db, {
    organizationId: String(item.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "CASE_EVENT_CREATED",
    entityType: "CASE",
    entityId: caseId,
    requestId: ctx.requestId,
    metadata: { eventId, visibility },
  });
  if (
    visibility !== "OPERATOR" &&
    booleanInt(parsed.value.notifyClient, 0) === 1 &&
    typeof item.primary_contact_email === "string"
  ) {
    await enqueuePortalMail(ctx.env, {
      to: item.primary_contact_email,
      subject: `Ažuriranje zahtjeva #${item.case_number}: ${item.title}`,
      text: [
        `${String(item.primary_contact_name || "Pozdrav")},`,
        "",
        body,
        "",
        operatorDisplayName(ctx, identity),
        "",
        `Detalji: ${(ctx.env.PORTAL_BASE_URL || "https://moj.kompmajstor.eu").replace(/\/+$/, "")}/zahtjevi/${caseId}`,
      ].join("\n"),
    });
  }
  return json({ ok: true, eventId }, 201);
}

interface SystemBody {
  organizationId?: unknown;
  name?: unknown;
  kind?: unknown;
  coverageRole?: unknown;
  healthStatus?: unknown;
  statusSummary?: unknown;
  provider?: unknown;
  externalRef?: unknown;
  lastVerifiedAt?: unknown;
  nextReviewAt?: unknown;
  renewalAt?: unknown;
  clientVisible?: unknown;
  publicVisible?: unknown;
  sortOrder?: unknown;
  metadata?: unknown;
}

export async function createSystem(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<SystemBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const name = cleanLine(parsed.value.name, 200);
  const kind = cleanLine(parsed.value.kind, 80).toUpperCase();
  if (!organizationId || !name || !kind) {
    return problem(400, "SYSTEM_INCOMPLETE", "Odaberite klijenta, naziv i vrstu.", ctx.requestId);
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const systemId = rowId("system");
  await db
    .prepare(
      `INSERT INTO portal_systems (
         id, organization_id, name, kind, coverage_role, health_status,
         status_summary, provider, external_ref, last_verified_at,
         next_review_at, renewal_at, client_visible, public_visible,
         sort_order, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      systemId,
      organizationId,
      name,
      kind,
      cleanEnum<CoverageRole>(parsed.value.coverageRole, COVERAGE_ROLES, "MANAGED"),
      cleanEnum<HealthStatus>(parsed.value.healthStatus, HEALTH_STATUSES, "UNKNOWN"),
      cleanText(parsed.value.statusSummary, 1_000),
      cleanLine(parsed.value.provider, 160),
      cleanLine(parsed.value.externalRef, 300),
      cleanLine(parsed.value.lastVerifiedAt, 40) || null,
      cleanLine(parsed.value.nextReviewAt, 40) || null,
      cleanLine(parsed.value.renewalAt, 20) || null,
      booleanInt(parsed.value.clientVisible, 1),
      booleanInt(parsed.value.publicVisible, 0),
      numberOrNull(parsed.value.sortOrder) || 0,
      JSON.stringify(parsed.value.metadata ?? {}),
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "SYSTEM_CREATED",
    entityType: "SYSTEM",
    entityId: systemId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, systemId }, 201);
}

export async function updateSystem(
  ctx: PortalRequestContext,
  identity: string,
  systemId: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<SystemBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await db
    .prepare("SELECT * FROM portal_systems WHERE id = ? LIMIT 1")
    .bind(systemId)
    .first<Record<string, unknown>>();
  if (!existing) return problem(404, "SYSTEM_NOT_FOUND", "Sustav nije pronađen.", ctx.requestId);
  await db
    .prepare(
      `UPDATE portal_systems SET
         name = ?, kind = ?, coverage_role = ?, health_status = ?,
         status_summary = ?, provider = ?, external_ref = ?,
         last_verified_at = ?, next_review_at = ?, renewal_at = ?,
         client_visible = ?, public_visible = ?, sort_order = ?,
         metadata_json = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      cleanLine(parsed.value.name, 200) || String(existing.name),
      cleanLine(parsed.value.kind, 80).toUpperCase() || String(existing.kind),
      cleanEnum<CoverageRole>(
        parsed.value.coverageRole ?? existing.coverage_role,
        COVERAGE_ROLES,
        "MANAGED",
      ),
      cleanEnum<HealthStatus>(
        parsed.value.healthStatus ?? existing.health_status,
        HEALTH_STATUSES,
        "UNKNOWN",
      ),
      parsed.value.statusSummary === undefined
        ? String(existing.status_summary || "")
        : cleanText(parsed.value.statusSummary, 1_000),
      parsed.value.provider === undefined
        ? String(existing.provider || "")
        : cleanLine(parsed.value.provider, 160),
      parsed.value.externalRef === undefined
        ? String(existing.external_ref || "")
        : cleanLine(parsed.value.externalRef, 300),
      parsed.value.lastVerifiedAt === undefined
        ? existing.last_verified_at || null
        : cleanLine(parsed.value.lastVerifiedAt, 40) || null,
      parsed.value.nextReviewAt === undefined
        ? existing.next_review_at || null
        : cleanLine(parsed.value.nextReviewAt, 40) || null,
      parsed.value.renewalAt === undefined
        ? existing.renewal_at || null
        : cleanLine(parsed.value.renewalAt, 20) || null,
      parsed.value.clientVisible === undefined
        ? Number(existing.client_visible)
        : booleanInt(parsed.value.clientVisible, 1),
      parsed.value.publicVisible === undefined
        ? Number(existing.public_visible)
        : booleanInt(parsed.value.publicVisible, 0),
      numberOrNull(parsed.value.sortOrder) ?? Number(existing.sort_order || 0),
      parsed.value.metadata === undefined
        ? String(existing.metadata_json || "{}")
        : JSON.stringify(parsed.value.metadata),
      systemId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "SYSTEM_UPDATED",
    entityType: "SYSTEM",
    entityId: systemId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface DecisionBody {
  organizationId?: unknown;
  caseId?: unknown;
  title?: unknown;
  context?: unknown;
  recommendation?: unknown;
  waitRisk?: unknown;
  costCents?: unknown;
  currency?: unknown;
  dueAt?: unknown;
}

export async function createDecision(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<DecisionBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const title = cleanLine(parsed.value.title, 240);
  const recommendation = cleanText(parsed.value.recommendation, 4_000);
  if (!organizationId || !title || !recommendation) {
    return problem(
      400,
      "DECISION_INCOMPLETE",
      "Odluka treba klijenta, naslov i preporuku.",
      ctx.requestId,
    );
  }
  const organization = await organizationById(db, organizationId);
  if (!organization) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const caseId = cleanLine(parsed.value.caseId, 100);
  if (
    caseId &&
    !(await relatedRecordBelongs(db, "portal_cases", caseId, organizationId))
  ) {
    return problem(
      400,
      "CASE_MISMATCH",
      "Odabrani zahtjev ne pripada ovom klijentu.",
      ctx.requestId,
    );
  }
  const decisionId = rowId("decision");
  await db
    .prepare(
      `INSERT INTO portal_decisions (
         id, organization_id, case_id, title, context, recommendation,
         wait_risk, cost_cents, currency, due_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      decisionId,
      organizationId,
      caseId || null,
      title,
      cleanText(parsed.value.context, 4_000),
      recommendation,
      cleanText(parsed.value.waitRisk, 4_000),
      numberOrNull(parsed.value.costCents),
      cleanLine(parsed.value.currency, 3).toUpperCase() || "EUR",
      cleanLine(parsed.value.dueAt, 40) || null,
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "DECISION_CREATED",
    entityType: "DECISION",
    entityId: decisionId,
    requestId: ctx.requestId,
  });
  if (typeof organization.primary_contact_email === "string") {
    const costCents = numberOrNull(parsed.value.costCents);
    const mailResult = await enqueuePortalMail(ctx.env, {
      to: organization.primary_contact_email,
      subject: `Potrebna odluka: ${title}`,
      text: [
        `${String(organization.primary_contact_name || "Pozdrav")},`,
        "",
        "U Mojem KompMajstoru čeka vas odluka.",
        "",
        title,
        recommendation,
        cleanText(parsed.value.waitRisk, 4_000)
          ? `Ako pričekate: ${cleanText(parsed.value.waitRisk, 4_000)}`
          : "",
        costCents === null
          ? ""
          : `Procijenjeni trošak: ${(costCents / 100).toFixed(2)} ${cleanLine(parsed.value.currency, 3).toUpperCase() || "EUR"}`,
        "",
        `Otvorite: ${(ctx.env.PORTAL_BASE_URL || "https://moj.kompmajstor.eu").replace(/\/+$/, "")}/`,
        "",
        operatorDisplayName(ctx, identity),
      ]
        .filter(Boolean)
        .join("\n"),
    });
    if (!mailResult.ok) {
      console.error("[portal.decision_notification_failed]", {
        requestId: ctx.requestId,
        decisionId,
        status: mailResult.status,
        detail: mailResult.detail,
      });
    }
  }
  return json({ ok: true, decisionId }, 201);
}

interface WorkBody {
  organizationId?: unknown;
  caseId?: unknown;
  projectId?: unknown;
  description?: unknown;
  minutes?: unknown;
  billable?: unknown;
  clientVisible?: unknown;
  occurredOn?: unknown;
  externalRef?: unknown;
}

export async function createWorkEntry(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<WorkBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const description = cleanLine(parsed.value.description, 500);
  const minutes = numberOrNull(parsed.value.minutes);
  const occurredOn = cleanLine(parsed.value.occurredOn, 20);
  if (!organizationId || !description || minutes === null || minutes < 0 || !occurredOn) {
    return problem(
      400,
      "WORK_INVALID",
      "Radni zapis treba klijenta, opis, datum i broj minuta.",
      ctx.requestId,
    );
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const caseId = cleanLine(parsed.value.caseId, 100);
  const projectId = cleanLine(parsed.value.projectId, 100);
  if (
    (caseId &&
      !(await relatedRecordBelongs(db, "portal_cases", caseId, organizationId))) ||
    (projectId &&
      !(await relatedRecordBelongs(db, "portal_projects", projectId, organizationId)))
  ) {
    return problem(
      400,
      "WORK_RELATION_MISMATCH",
      "Odabrani zahtjev ili projekt ne pripada ovom klijentu.",
      ctx.requestId,
    );
  }
  const workId = rowId("work");
  await db
    .prepare(
      `INSERT INTO portal_work_entries (
         id, organization_id, case_id, project_id, description, minutes,
         billable, client_visible, occurred_on, external_ref
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      workId,
      organizationId,
      caseId || null,
      projectId || null,
      description,
      minutes,
      booleanInt(parsed.value.billable, 1),
      booleanInt(parsed.value.clientVisible, 1),
      occurredOn,
      cleanLine(parsed.value.externalRef, 200),
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "WORK_CREATED",
    entityType: "WORK",
    entityId: workId,
    requestId: ctx.requestId,
    metadata: { minutes },
  });
  return json({ ok: true, workId }, 201);
}

interface BriefBody {
  organizationId?: unknown;
  period?: unknown;
  title?: unknown;
  body?: unknown;
  status?: unknown;
  generatedByAi?: unknown;
}

export async function saveBrief(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<BriefBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const period = cleanLine(parsed.value.period, 20);
  const title = cleanLine(parsed.value.title, 240);
  const body = cleanText(parsed.value.body, 12_000);
  const status = cleanEnum(parsed.value.status, ["DRAFT", "PUBLISHED"] as const, "DRAFT");
  if (!organizationId || !/^\d{4}-\d{2}$/.test(period) || !title || !body) {
    return problem(
      400,
      "BRIEF_INVALID",
      "Mjesečni pregled treba klijenta, razdoblje, naslov i tekst.",
      ctx.requestId,
    );
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const existingBrief = await db
    .prepare(
      "SELECT id FROM portal_briefs WHERE organization_id = ? AND period = ? LIMIT 1",
    )
    .bind(organizationId, period)
    .first<{ id: string }>();
  const briefId = existingBrief?.id || rowId("brief");
  await db
    .prepare(
      `INSERT INTO portal_briefs (
         id, organization_id, period, title, body, status, author,
         generated_by_ai, published_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(organization_id, period) DO UPDATE SET
         title = excluded.title,
         body = excluded.body,
         status = excluded.status,
         author = excluded.author,
         generated_by_ai = excluded.generated_by_ai,
         published_at = excluded.published_at,
         updated_at = CURRENT_TIMESTAMP`,
    )
    .bind(
      briefId,
      organizationId,
      period,
      title,
      body,
      status,
      operatorDisplayName(ctx, identity),
      booleanInt(parsed.value.generatedByAi, 0),
      status === "PUBLISHED" ? new Date().toISOString() : null,
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: status === "PUBLISHED" ? "BRIEF_PUBLISHED" : "BRIEF_SAVED",
    entityType: "BRIEF",
    entityId: briefId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, briefId }, 201);
}

interface RenewalBody {
  organizationId?: unknown;
  systemId?: unknown;
  title?: unknown;
  dueOn?: unknown;
  estimatedCents?: unknown;
  currency?: unknown;
  status?: unknown;
  notes?: unknown;
}

export async function createRenewal(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<RenewalBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const title = cleanLine(parsed.value.title, 240);
  const dueOn = cleanLine(parsed.value.dueOn, 20);
  if (!organizationId || !title || !dueOn) {
    return problem(
      400,
      "RENEWAL_INVALID",
      "Obnova treba klijenta, naslov i datum.",
      ctx.requestId,
    );
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const systemId = cleanLine(parsed.value.systemId, 100);
  if (
    systemId &&
    !(await relatedRecordBelongs(db, "portal_systems", systemId, organizationId))
  ) {
    return problem(
      400,
      "SYSTEM_MISMATCH",
      "Odabrani sustav ne pripada ovom klijentu.",
      ctx.requestId,
    );
  }
  const renewalId = rowId("renewal");
  await db
    .prepare(
      `INSERT INTO portal_renewals (
         id, organization_id, system_id, title, due_on, estimated_cents,
         currency, status, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      renewalId,
      organizationId,
      systemId || null,
      title,
      dueOn,
      numberOrNull(parsed.value.estimatedCents),
      cleanLine(parsed.value.currency, 3).toUpperCase() || "EUR",
      cleanEnum(parsed.value.status, RENEWAL_STATUSES, "UPCOMING"),
      cleanText(parsed.value.notes, 2_000),
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "RENEWAL_CREATED",
    entityType: "RENEWAL",
    entityId: renewalId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, renewalId }, 201);
}

interface ProjectBody {
  organizationId?: unknown;
  title?: unknown;
  summary?: unknown;
  status?: unknown;
  startsOn?: unknown;
  dueOn?: unknown;
  budgetCents?: unknown;
  currency?: unknown;
}

export async function createProject(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<ProjectBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const title = cleanLine(parsed.value.title, 240);
  if (!organizationId || !title) {
    return problem(400, "PROJECT_INVALID", "Projekt treba klijenta i naslov.", ctx.requestId);
  }
  if (!(await organizationById(db, organizationId))) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const projectId = rowId("project");
  await db
    .prepare(
      `INSERT INTO portal_projects (
         id, organization_id, title, summary, status, starts_on,
         due_on, budget_cents, currency
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      projectId,
      organizationId,
      title,
      cleanText(parsed.value.summary, 4_000),
      cleanEnum(
        parsed.value.status,
        ["PLANNED", "ACTIVE", "WAITING_CLIENT", "COMPLETED", "CANCELLED"] as const,
        "PLANNED",
      ),
      cleanLine(parsed.value.startsOn, 20) || null,
      cleanLine(parsed.value.dueOn, 20) || null,
      numberOrNull(parsed.value.budgetCents),
      cleanLine(parsed.value.currency, 3).toUpperCase() || "EUR",
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "PROJECT_CREATED",
    entityType: "PROJECT",
    entityId: projectId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, projectId }, 201);
}

export async function uploadOperatorPortalDocument(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  return uploadOperatorDocument(ctx, identity);
}

export async function generateBriefDraft(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = await requireWriteOrigin(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<{ organizationId?: unknown; period?: unknown }>(
    ctx.request,
    ctx.requestId,
  );
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const period = cleanLine(parsed.value.period, 20);
  if (!organizationId || !/^\d{4}-\d{2}$/.test(period)) {
    return problem(400, "BRIEF_INVALID", "Odaberite klijenta i mjesec.", ctx.requestId);
  }
  const organization = await organizationById(db, organizationId);
  if (!organization) return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  const snapshot = await operatorSnapshot(db, organizationId);
  const selected = snapshot.selected as Record<string, unknown> | null;
  const fallback = [
    `Pregled za ${String(organization.name)} za razdoblje ${period}.`,
    `Otvoreni zahtjevi: ${Array.isArray(selected?.cases) ? selected.cases.filter((item) => !["RESOLVED", "CLOSED"].includes(String((item as Record<string, unknown>).status))).length : 0}.`,
    `Sustavi koji traže pažnju: ${Array.isArray(selected?.systems) ? selected.systems.filter((item) => (item as Record<string, unknown>).health_status !== "HEALTHY").length : 0}.`,
    "Prije objave dopunite što je napravljeno, što je spriječeno i treba li klijent donijeti odluku.",
  ].join(" ");

  let draft = fallback;
  let generatedByAi = false;
  if (ctx.env.AI) {
    try {
      const result = (await ctx.env.AI.run(
        ctx.env.PORTAL_AI_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
        {
          messages: [
            {
              role: "system",
              content:
                "Napiši kratak mjesečni IT pregled na hrvatskom. Najviše pet rečenica. Bez marketinga, bez nagađanja i bez tehničkog žargona. Navedi samo podatke iz JSON-a. Tekst je nacrt koji mora odobriti čovjek.",
            },
            {
              role: "user",
              content: JSON.stringify({
                organization: organization.name,
                period,
                cases: selected?.cases,
                systems: selected?.systems,
                work: selected?.work,
                decisions: selected?.decisions,
              }).slice(0, 24_000),
            },
          ],
          max_tokens: 420,
        },
      )) as { response?: unknown };
      if (typeof result.response === "string" && result.response.trim()) {
        draft = result.response.trim().slice(0, 6_000);
        generatedByAi = true;
      }
    } catch (error) {
      console.error("[portal.ai_brief_failed]", {
        requestId: ctx.requestId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "BRIEF_DRAFT_GENERATED",
    entityType: "BRIEF",
    requestId: ctx.requestId,
    metadata: { period, generatedByAi },
  });
  return json({ ok: true, draft, generatedByAi });
}
