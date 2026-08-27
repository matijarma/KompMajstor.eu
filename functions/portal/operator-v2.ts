import { audit, organizationById, portalDb, rowId } from "./db";
import {
  allowedPortalOrigin,
  cleanEnum,
  cleanLine,
  cleanText,
  json,
  problem,
  readJson,
} from "./security";
import type { PortalRequestContext } from "./types";

type Row = Record<string, unknown>;

const PROJECT_STATUSES = [
  "PLANNED",
  "ACTIVE",
  "WAITING_CLIENT",
  "COMPLETED",
  "CANCELLED",
] as const;
const MILESTONE_STATUSES = ["UPCOMING", "ACTIVE", "BLOCKED", "COMPLETED"] as const;
const RENEWAL_STATUSES = [
  "UPCOMING",
  "DECISION_REQUIRED",
  "APPROVED",
  "COMPLETED",
  "CANCELLED",
] as const;
const DECISION_STATUSES = [
  "PENDING",
  "APPROVED",
  "DECLINED",
  "EXPIRED",
  "SUPERSEDED",
] as const;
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

function rowsOf(result: D1Result<unknown>): Row[] {
  return Array.isArray(result.results) ? (result.results as Row[]) : [];
}

function numberOrNull(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function booleanInt(value: unknown, fallback = 1): number {
  if (value === true || value === 1 || value === "1" || value === "true") return 1;
  if (value === false || value === 0 || value === "0" || value === "false") return 0;
  return fallback;
}

function writeBlocked(ctx: PortalRequestContext): Response | null {
  return allowedPortalOrigin(ctx.request, ctx.env)
    ? null
    : problem(403, "ORIGIN_BLOCKED", "Zahtjev nije dopušten.", ctx.requestId);
}

async function recordById(
  db: D1Database,
  table: string,
  id: string,
): Promise<Row | null> {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`).bind(id).first<Row>();
}

export async function getOperatorDashboard(ctx: PortalRequestContext): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const [
    organizationsResult,
    casesResult,
    systemsResult,
    renewalsResult,
    documentsResult,
    threadsResult,
    activityResult,
  ] = await db.batch([
    db.prepare(
      `SELECT
         o.*,
         COUNT(DISTINCT CASE WHEN c.status NOT IN ('RESOLVED', 'CLOSED') THEN c.id END) AS open_cases,
         COUNT(DISTINCT CASE WHEN d.status = 'PENDING' THEN d.id END) AS pending_decisions,
         COUNT(DISTINCT CASE WHEN s.health_status IN ('OUTAGE', 'DEGRADED', 'UNKNOWN') THEN s.id END) AS systems_attention,
         MAX(COALESCE(c.updated_at, s.updated_at, o.updated_at)) AS last_activity_at
       FROM portal_organizations o
       LEFT JOIN portal_cases c ON c.organization_id = o.id
       LEFT JOIN portal_decisions d ON d.organization_id = o.id
       LEFT JOIN portal_systems s ON s.organization_id = o.id AND s.client_visible = 1
       WHERE o.status <> 'ARCHIVED'
       GROUP BY o.id
       ORDER BY
         CASE WHEN COUNT(DISTINCT CASE WHEN s.health_status = 'OUTAGE' THEN s.id END) > 0 THEN 0 ELSE 1 END,
         CASE WHEN COUNT(DISTINCT CASE WHEN c.priority = 'CRITICAL' AND c.status NOT IN ('RESOLVED', 'CLOSED') THEN c.id END) > 0 THEN 0 ELSE 1 END,
         o.name`,
    ),
    db.prepare(
      `SELECT c.*, o.name AS organization_name, o.slug AS organization_slug,
              s.name AS system_name
       FROM portal_cases c
       JOIN portal_organizations o ON o.id = c.organization_id
       LEFT JOIN portal_systems s ON s.id = c.system_id
       WHERE o.status <> 'ARCHIVED'
       ORDER BY
         CASE c.status WHEN 'ACTIVE' THEN 0 WHEN 'RECEIVED' THEN 1
           WHEN 'TRIAGE' THEN 2 WHEN 'WAITING_CLIENT' THEN 3
           WHEN 'MONITORING' THEN 4 WHEN 'SCHEDULED' THEN 5 ELSE 6 END,
         CASE c.priority WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END,
         c.updated_at DESC
       LIMIT 160`,
    ),
    db.prepare(
      `SELECT s.*, o.name AS organization_name, o.slug AS organization_slug
       FROM portal_systems s
       JOIN portal_organizations o ON o.id = s.organization_id
       WHERE o.status <> 'ARCHIVED'
       ORDER BY
         CASE s.health_status WHEN 'OUTAGE' THEN 0 WHEN 'DEGRADED' THEN 1
           WHEN 'UNKNOWN' THEN 2 ELSE 3 END,
         o.name, s.sort_order, s.name
       LIMIT 240`,
    ),
    db.prepare(
      `SELECT r.*, o.name AS organization_name, s.name AS system_name
       FROM portal_renewals r
       JOIN portal_organizations o ON o.id = r.organization_id
       LEFT JOIN portal_systems s ON s.id = r.system_id
       WHERE o.status <> 'ARCHIVED'
         AND r.status NOT IN ('COMPLETED', 'CANCELLED')
       ORDER BY r.due_on
       LIMIT 120`,
    ),
    db.prepare(
      `SELECT d.*, o.name AS organization_name
       FROM portal_documents d
       JOIN portal_organizations o ON o.id = d.organization_id
       WHERE o.status <> 'ARCHIVED'
       ORDER BY COALESCE(d.issued_on, d.created_at) DESC
       LIMIT 100`,
    ),
    db.prepare(
      `SELECT t.*, o.name AS organization_name,
              (SELECT COUNT(*) FROM portal_messages m
               WHERE m.thread_id = t.id AND m.direction = 'INBOUND') AS inbound_count
       FROM portal_threads t
       JOIN portal_organizations o ON o.id = t.organization_id
       WHERE o.status <> 'ARCHIVED'
       ORDER BY
         CASE t.status WHEN 'WAITING_KM' THEN 0 WHEN 'OPEN' THEN 1
           WHEN 'WAITING_CLIENT' THEN 2 ELSE 3 END,
         t.last_message_at DESC
       LIMIT 120`,
    ),
    db.prepare(
      `SELECT a.*, o.name AS organization_name
       FROM portal_audit_log a
       LEFT JOIN portal_organizations o ON o.id = a.organization_id
       ORDER BY a.created_at DESC
       LIMIT 80`,
    ),
  ]);

  const organizations = rowsOf(organizationsResult);
  const cases = rowsOf(casesResult);
  const systems = rowsOf(systemsResult);
  const renewals = rowsOf(renewalsResult);
  const threads = rowsOf(threadsResult);
  const activeCases = cases.filter(
    (item) => !["RESOLVED", "CLOSED"].includes(String(item.status)),
  );
  const systemsAttention = systems.filter(
    (item) => item.health_status !== "HEALTHY",
  );
  return json({
    summary: {
      clients: organizations.length,
      activeCases: activeCases.length,
      criticalCases: activeCases.filter((item) => item.priority === "CRITICAL").length,
      systemsAttention: systemsAttention.length,
      awaitingReply: threads.filter((item) => item.status === "WAITING_KM").length,
      upcomingRenewals: renewals.length,
    },
    organizations,
    cases,
    systems,
    renewals,
    documents: rowsOf(documentsResult),
    threads,
    activity: rowsOf(activityResult),
  });
}

export async function getPublicStatusSettings(
  ctx: PortalRequestContext,
  organizationId: string,
): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const organization = await organizationById(db, organizationId);
  if (!organization) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const status = await db
    .prepare("SELECT * FROM portal_public_status WHERE organization_id = ? LIMIT 1")
    .bind(organizationId)
    .first<Row>();
  const systems = rowsOf(
    await db
      .prepare(
        `SELECT id, name, kind, health_status, status_summary, public_visible,
                client_visible, last_verified_at
         FROM portal_systems
         WHERE organization_id = ?
         ORDER BY sort_order, name`,
      )
      .bind(organizationId)
      .all<Row>(),
  );
  const slug = String(status?.slug || organization.slug);
  return json({
    enabled: Number(status?.enabled || organization.public_status_enabled || 0) === 1,
    slug,
    headline: String(status?.headline || ""),
    summary: String(status?.summary || ""),
    url: `https://status.kompmajstor.eu/${encodeURIComponent(slug)}`,
    badgeUrl: `https://status.kompmajstor.eu/${encodeURIComponent(slug)}/badge.svg`,
    systems,
  });
}

interface PublicStatusBody {
  enabled?: unknown;
  headline?: unknown;
  summary?: unknown;
}

export async function updatePublicStatusSettings(
  ctx: PortalRequestContext,
  identity: string,
  organizationId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<PublicStatusBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const organization = await organizationById(db, organizationId);
  if (!organization) {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }
  const enabled = booleanInt(
    parsed.value.enabled,
    Number(organization.public_status_enabled || 0),
  );
  const headline = cleanLine(parsed.value.headline, 180);
  const summary = cleanText(parsed.value.summary, 500);
  await db.batch([
    db
      .prepare(
        `INSERT INTO portal_public_status (
           organization_id, slug, headline, summary, enabled, updated_at
         ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(organization_id) DO UPDATE SET
           headline = excluded.headline,
           summary = excluded.summary,
           enabled = excluded.enabled,
           updated_at = CURRENT_TIMESTAMP`,
      )
      .bind(organizationId, organization.slug, headline, summary, enabled),
    db
      .prepare(
        `UPDATE portal_organizations
         SET public_status_enabled = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(enabled, organizationId),
  ]);
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "PUBLIC_STATUS_UPDATED",
    entityType: "PUBLIC_STATUS",
    entityId: organizationId,
    requestId: ctx.requestId,
    metadata: { enabled },
  });
  return getPublicStatusSettings(ctx, organizationId);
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

export async function updateProject(
  ctx: PortalRequestContext,
  identity: string,
  projectId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<ProjectBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_projects", projectId);
  if (!existing) return problem(404, "PROJECT_NOT_FOUND", "Projekt nije pronađen.", ctx.requestId);
  const title = cleanLine(parsed.value.title, 240) || String(existing.title);
  await db
    .prepare(
      `UPDATE portal_projects SET
         title = ?, summary = ?, status = ?, starts_on = ?, due_on = ?,
         budget_cents = ?, currency = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      title,
      parsed.value.summary === undefined
        ? String(existing.summary || "")
        : cleanText(parsed.value.summary, 4_000),
      cleanEnum(parsed.value.status ?? existing.status, PROJECT_STATUSES, "PLANNED"),
      parsed.value.startsOn === undefined
        ? existing.starts_on || null
        : cleanLine(parsed.value.startsOn, 20) || null,
      parsed.value.dueOn === undefined
        ? existing.due_on || null
        : cleanLine(parsed.value.dueOn, 20) || null,
      numberOrNull(parsed.value.budgetCents) ?? existing.budget_cents ?? null,
      cleanLine(parsed.value.currency, 3).toUpperCase() ||
        String(existing.currency || "EUR"),
      projectId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "PROJECT_UPDATED",
    entityType: "PROJECT",
    entityId: projectId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface MilestoneBody {
  organizationId?: unknown;
  projectId?: unknown;
  title?: unknown;
  status?: unknown;
  dueOn?: unknown;
  sortOrder?: unknown;
}

export async function createMilestone(
  ctx: PortalRequestContext,
  identity: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<MilestoneBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const organizationId = cleanLine(parsed.value.organizationId, 100);
  const projectId = cleanLine(parsed.value.projectId, 100);
  const title = cleanLine(parsed.value.title, 240);
  if (!organizationId || !projectId || !title) {
    return problem(400, "MILESTONE_INVALID", "Odaberite projekt i upišite naziv etape.", ctx.requestId);
  }
  const project = await db
    .prepare("SELECT id FROM portal_projects WHERE id = ? AND organization_id = ? LIMIT 1")
    .bind(projectId, organizationId)
    .first<{ id: string }>();
  if (!project) {
    return problem(400, "PROJECT_MISMATCH", "Projekt ne pripada odabranom klijentu.", ctx.requestId);
  }
  const milestoneId = rowId("milestone");
  await db
    .prepare(
      `INSERT INTO portal_milestones (
         id, organization_id, project_id, title, status, due_on, sort_order
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      milestoneId,
      organizationId,
      projectId,
      title,
      cleanEnum(parsed.value.status, MILESTONE_STATUSES, "UPCOMING"),
      cleanLine(parsed.value.dueOn, 20) || null,
      numberOrNull(parsed.value.sortOrder) || 0,
    )
    .run();
  await audit(db, {
    organizationId,
    actorType: "OPERATOR",
    actorId: identity,
    action: "MILESTONE_CREATED",
    entityType: "MILESTONE",
    entityId: milestoneId,
    requestId: ctx.requestId,
  });
  return json({ ok: true, milestoneId }, 201);
}

export async function updateMilestone(
  ctx: PortalRequestContext,
  identity: string,
  milestoneId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<MilestoneBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_milestones", milestoneId);
  if (!existing) return problem(404, "MILESTONE_NOT_FOUND", "Etapa nije pronađena.", ctx.requestId);
  await db
    .prepare(
      `UPDATE portal_milestones SET
         title = ?, status = ?, due_on = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      cleanLine(parsed.value.title, 240) || String(existing.title),
      cleanEnum(parsed.value.status ?? existing.status, MILESTONE_STATUSES, "UPCOMING"),
      parsed.value.dueOn === undefined
        ? existing.due_on || null
        : cleanLine(parsed.value.dueOn, 20) || null,
      numberOrNull(parsed.value.sortOrder) ?? Number(existing.sort_order || 0),
      milestoneId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "MILESTONE_UPDATED",
    entityType: "MILESTONE",
    entityId: milestoneId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface RenewalBody {
  title?: unknown;
  systemId?: unknown;
  dueOn?: unknown;
  estimatedCents?: unknown;
  currency?: unknown;
  status?: unknown;
  notes?: unknown;
}

export async function updateRenewal(
  ctx: PortalRequestContext,
  identity: string,
  renewalId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<RenewalBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_renewals", renewalId);
  if (!existing) return problem(404, "RENEWAL_NOT_FOUND", "Obnova nije pronađena.", ctx.requestId);
  const systemId =
    parsed.value.systemId === undefined
      ? String(existing.system_id || "")
      : cleanLine(parsed.value.systemId, 100);
  if (systemId) {
    const system = await db
      .prepare("SELECT id FROM portal_systems WHERE id = ? AND organization_id = ? LIMIT 1")
      .bind(systemId, existing.organization_id)
      .first<{ id: string }>();
    if (!system) {
      return problem(400, "SYSTEM_MISMATCH", "Sustav ne pripada odabranom klijentu.", ctx.requestId);
    }
  }
  await db
    .prepare(
      `UPDATE portal_renewals SET
         system_id = ?, title = ?, due_on = ?, estimated_cents = ?,
         currency = ?, status = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      systemId || null,
      cleanLine(parsed.value.title, 240) || String(existing.title),
      cleanLine(parsed.value.dueOn, 20) || String(existing.due_on),
      numberOrNull(parsed.value.estimatedCents) ?? existing.estimated_cents ?? null,
      cleanLine(parsed.value.currency, 3).toUpperCase() ||
        String(existing.currency || "EUR"),
      cleanEnum(parsed.value.status ?? existing.status, RENEWAL_STATUSES, "UPCOMING"),
      parsed.value.notes === undefined
        ? String(existing.notes || "")
        : cleanText(parsed.value.notes, 2_000),
      renewalId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "RENEWAL_UPDATED",
    entityType: "RENEWAL",
    entityId: renewalId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface WorkBody {
  description?: unknown;
  minutes?: unknown;
  occurredOn?: unknown;
  caseId?: unknown;
  projectId?: unknown;
  billable?: unknown;
  clientVisible?: unknown;
}

export async function updateWorkEntry(
  ctx: PortalRequestContext,
  identity: string,
  workId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<WorkBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_work_entries", workId);
  if (!existing) return problem(404, "WORK_NOT_FOUND", "Zapis rada nije pronađen.", ctx.requestId);
  const minutes = numberOrNull(parsed.value.minutes) ?? Number(existing.minutes || 0);
  if (minutes < 0) return problem(400, "WORK_INVALID", "Minute ne mogu biti negativne.", ctx.requestId);
  await db
    .prepare(
      `UPDATE portal_work_entries SET
         case_id = ?, project_id = ?, description = ?, minutes = ?,
         billable = ?, client_visible = ?, occurred_on = ?
       WHERE id = ?`,
    )
    .bind(
      parsed.value.caseId === undefined
        ? existing.case_id || null
        : cleanLine(parsed.value.caseId, 100) || null,
      parsed.value.projectId === undefined
        ? existing.project_id || null
        : cleanLine(parsed.value.projectId, 100) || null,
      cleanLine(parsed.value.description, 500) || String(existing.description),
      minutes,
      parsed.value.billable === undefined
        ? Number(existing.billable)
        : booleanInt(parsed.value.billable, 1),
      parsed.value.clientVisible === undefined
        ? Number(existing.client_visible)
        : booleanInt(parsed.value.clientVisible, 1),
      cleanLine(parsed.value.occurredOn, 20) || String(existing.occurred_on),
      workId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "WORK_UPDATED",
    entityType: "WORK",
    entityId: workId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface DecisionBody {
  title?: unknown;
  context?: unknown;
  recommendation?: unknown;
  waitRisk?: unknown;
  costCents?: unknown;
  currency?: unknown;
  status?: unknown;
  dueAt?: unknown;
}

export async function updateDecision(
  ctx: PortalRequestContext,
  identity: string,
  decisionId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<DecisionBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_decisions", decisionId);
  if (!existing) return problem(404, "DECISION_NOT_FOUND", "Odluka nije pronađena.", ctx.requestId);
  await db
    .prepare(
      `UPDATE portal_decisions SET
         title = ?, context = ?, recommendation = ?, wait_risk = ?,
         cost_cents = ?, currency = ?, status = ?, due_at = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      cleanLine(parsed.value.title, 240) || String(existing.title),
      parsed.value.context === undefined
        ? String(existing.context || "")
        : cleanText(parsed.value.context, 4_000),
      parsed.value.recommendation === undefined
        ? String(existing.recommendation || "")
        : cleanText(parsed.value.recommendation, 4_000),
      parsed.value.waitRisk === undefined
        ? String(existing.wait_risk || "")
        : cleanText(parsed.value.waitRisk, 3_000),
      numberOrNull(parsed.value.costCents) ?? existing.cost_cents ?? null,
      cleanLine(parsed.value.currency, 3).toUpperCase() ||
        String(existing.currency || "EUR"),
      cleanEnum(parsed.value.status ?? existing.status, DECISION_STATUSES, "PENDING"),
      parsed.value.dueAt === undefined
        ? existing.due_at || null
        : cleanLine(parsed.value.dueAt, 40) || null,
      decisionId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "DECISION_UPDATED",
    entityType: "DECISION",
    entityId: decisionId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}

interface DocumentBody {
  title?: unknown;
  kind?: unknown;
  issuedOn?: unknown;
  dueOn?: unknown;
  totalCents?: unknown;
  currency?: unknown;
  paymentStatus?: unknown;
  clientVisible?: unknown;
}

export async function updateDocumentMetadata(
  ctx: PortalRequestContext,
  identity: string,
  documentId: string,
): Promise<Response> {
  const blocked = writeBlocked(ctx);
  if (blocked) return blocked;
  const parsed = await readJson<DocumentBody>(ctx.request, ctx.requestId);
  if (!parsed.ok) return parsed.response;
  const db = portalDb(ctx.env);
  if (!db) return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  const existing = await recordById(db, "portal_documents", documentId);
  if (!existing) return problem(404, "DOCUMENT_NOT_FOUND", "Dokument nije pronađen.", ctx.requestId);
  await db
    .prepare(
      `UPDATE portal_documents SET
         title = ?, kind = ?, issued_on = ?, due_on = ?, total_cents = ?,
         currency = ?, payment_status = ?, client_visible = ?,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    )
    .bind(
      cleanLine(parsed.value.title, 240) || String(existing.title),
      cleanEnum(parsed.value.kind ?? existing.kind, DOCUMENT_KINDS, "OTHER"),
      parsed.value.issuedOn === undefined
        ? existing.issued_on || null
        : cleanLine(parsed.value.issuedOn, 20) || null,
      parsed.value.dueOn === undefined
        ? existing.due_on || null
        : cleanLine(parsed.value.dueOn, 20) || null,
      numberOrNull(parsed.value.totalCents) ?? existing.total_cents ?? null,
      cleanLine(parsed.value.currency, 3).toUpperCase() ||
        String(existing.currency || "EUR"),
      cleanEnum(
        parsed.value.paymentStatus ?? existing.payment_status,
        PAYMENT_STATES,
        "NOT_APPLICABLE",
      ),
      parsed.value.clientVisible === undefined
        ? Number(existing.client_visible)
        : booleanInt(parsed.value.clientVisible, 1),
      documentId,
    )
    .run();
  await audit(db, {
    organizationId: String(existing.organization_id),
    actorType: "OPERATOR",
    actorId: identity,
    action: "DOCUMENT_UPDATED",
    entityType: "DOCUMENT",
    entityId: documentId,
    requestId: ctx.requestId,
  });
  return json({ ok: true });
}
