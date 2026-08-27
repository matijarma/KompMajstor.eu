import { organizationById } from "./db";

type Row = Record<string, unknown>;

function rowsOf(result: D1Result<Row>): Row[] {
  return Array.isArray(result.results) ? result.results : [];
}

function numberOf(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function dateValue(value: unknown): number {
  if (typeof value !== "string" || !value) return Number.POSITIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function buildAttention(
  cases: Row[],
  decisions: Row[],
  renewals: Row[],
): Array<Row & { attention_type: string; sort_at: string }> {
  const waitingCases = cases
    .filter((item) => item.status === "WAITING_CLIENT")
    .map((item) => ({
      attention_type: "CASE",
      id: item.id,
      title: item.title,
      summary: item.summary,
      priority: item.priority,
      sort_at: String(item.updated_at || ""),
      case_number: item.case_number,
    }));
  const pendingDecisions = decisions
    .filter((item) => item.status === "PENDING")
    .map((item) => ({
      attention_type: "DECISION",
      id: item.id,
      title: item.title,
      summary: item.recommendation,
      priority: "NORMAL",
      sort_at: String(item.due_at || item.created_at || ""),
      cost_cents: item.cost_cents,
      currency: item.currency,
      due_at: item.due_at,
    }));
  const dueRenewals = renewals
    .filter((item) => item.status === "DECISION_REQUIRED")
    .map((item) => ({
      attention_type: "RENEWAL",
      id: item.id,
      title: item.title,
      summary: item.notes,
      priority: "PLANNED",
      sort_at: String(item.due_on || ""),
      estimated_cents: item.estimated_cents,
      currency: item.currency,
      due_on: item.due_on,
    }));
  return [...waitingCases, ...pendingDecisions, ...dueRenewals].sort(
    (left, right) => dateValue(left.sort_at) - dateValue(right.sort_at),
  );
}

function overallStatus(systems: Row[]): {
  status: "HEALTHY" | "DEGRADED" | "OUTAGE" | "UNKNOWN";
  headline: string;
  detail: string;
  lastVerifiedAt: string | null;
} {
  const visible = systems.filter((item) => numberOf(item.client_visible) === 1);
  const statusSet = new Set(visible.map((item) => item.health_status));
  const lastVerifiedAt = visible
    .map((item) => (typeof item.last_verified_at === "string" ? item.last_verified_at : ""))
    .filter(Boolean)
    .sort()
    .at(-1) || null;

  if (statusSet.has("OUTAGE")) {
    return {
      status: "OUTAGE",
      headline: "Aktivan je prekid usluge.",
      detail: "KompMajstor prati incident i objavljuje promjene na njegovoj vremenskoj crti.",
      lastVerifiedAt,
    };
  }
  if (statusSet.has("DEGRADED")) {
    return {
      status: "DEGRADED",
      headline: "Jedna usluga radi otežano.",
      detail: "Nema potrebe za nagađanjem. U nastavku je objašnjeno što je zahvaćeno.",
      lastVerifiedAt,
    };
  }
  if (visible.length && [...statusSet].every((status) => status === "HEALTHY")) {
    return {
      status: "HEALTHY",
      headline: "Sve je pod kontrolom.",
      detail: "Nema poznatih aktivnih prekida na sustavima koje KompMajstor prati.",
      lastVerifiedAt,
    };
  }
  return {
    status: "UNKNOWN",
    headline: "Dio stanja trenutačno nije potvrđen.",
    detail: "Nepotvrđeno ne znači pokvareno. KompMajstor će provjeriti izvor podataka.",
    lastVerifiedAt,
  };
}

export async function clientSnapshot(
  db: D1Database,
  organizationId: string,
): Promise<Record<string, unknown>> {
  const organization = await organizationById(db, organizationId);
  if (!organization) throw new Error("Organization not found");

  const [
    systemsResult,
    casesResult,
    decisionsResult,
    workResult,
    workSummary,
    projectsResult,
    milestonesResult,
    documentsResult,
    renewalsResult,
    brief,
    publicStatus,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM portal_systems
         WHERE organization_id = ? AND client_visible = 1
         ORDER BY sort_order, name`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT c.*, s.name AS system_name
         FROM portal_cases c
         LEFT JOIN portal_systems s ON s.id = c.system_id
         WHERE c.organization_id = ? AND c.client_visible = 1
         ORDER BY
           CASE c.status
             WHEN 'ACTIVE' THEN 1 WHEN 'RECEIVED' THEN 2 WHEN 'TRIAGE' THEN 3
             WHEN 'WAITING_CLIENT' THEN 4 WHEN 'MONITORING' THEN 5
             WHEN 'SCHEDULED' THEN 6 WHEN 'RESOLVED' THEN 7 ELSE 8 END,
           c.updated_at DESC
         LIMIT 60`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT * FROM portal_decisions
         WHERE organization_id = ?
         ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, due_at, updated_at DESC
         LIMIT 40`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT w.*, c.case_number, c.title AS case_title, p.title AS project_title
         FROM portal_work_entries w
         LEFT JOIN portal_cases c ON c.id = w.case_id
         LEFT JOIN portal_projects p ON p.id = w.project_id
         WHERE w.organization_id = ? AND w.client_visible = 1
         ORDER BY w.occurred_on DESC, w.created_at DESC
         LIMIT 80`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN billable = 1 THEN minutes ELSE 0 END), 0) AS used_minutes
         FROM portal_work_entries
         WHERE organization_id = ?
           AND occurred_on >= date('now', 'start of month')`,
      )
      .bind(organizationId)
      .first<{ used_minutes: number }>(),
    db
      .prepare(
        `SELECT * FROM portal_projects
         WHERE organization_id = ?
         ORDER BY CASE status WHEN 'ACTIVE' THEN 0 WHEN 'WAITING_CLIENT' THEN 1 ELSE 2 END,
                  due_on, updated_at DESC`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT * FROM portal_milestones
         WHERE organization_id = ?
         ORDER BY project_id, sort_order, due_on`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT id, case_id, kind, title, external_url, content_type, file_name,
                bytes, issued_on, due_on, total_cents, currency, payment_status,
                created_at
         FROM portal_documents
         WHERE organization_id = ? AND client_visible = 1
         ORDER BY COALESCE(issued_on, created_at) DESC
         LIMIT 80`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT r.*, s.name AS system_name
         FROM portal_renewals r
         LEFT JOIN portal_systems s ON s.id = r.system_id
         WHERE r.organization_id = ?
         ORDER BY r.due_on
         LIMIT 80`,
      )
      .bind(organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT id, period, title, body, author, published_at
         FROM portal_briefs
         WHERE organization_id = ? AND status = 'PUBLISHED'
         ORDER BY period DESC
         LIMIT 1`,
      )
      .bind(organizationId)
      .first<Row>(),
    db
      .prepare(
        `SELECT organization_id, slug, headline, summary, enabled, updated_at
         FROM portal_public_status
         WHERE organization_id = ?
         LIMIT 1`,
      )
      .bind(organizationId)
      .first<Row>(),
  ]);

  const systems = rowsOf(systemsResult);
  const cases = rowsOf(casesResult);
  const decisions = rowsOf(decisionsResult);
  const renewals = rowsOf(renewalsResult);
  const milestones = rowsOf(milestonesResult);
  const projects = rowsOf(projectsResult).map((project) => ({
    ...project,
    milestones: milestones.filter((milestone) => milestone.project_id === project.id),
  }));
  const usedMinutes = numberOf(workSummary?.used_minutes);
  const budgetMinutes =
    numberOf(organization.monthly_budget_minutes) + numberOf(organization.rollover_minutes);

  return {
    organization,
    overall: overallStatus(systems),
    attention: buildAttention(cases, decisions, renewals),
    cases,
    systems,
    decisions,
    work: {
      entries: rowsOf(workResult),
      used_minutes: usedMinutes,
      budget_minutes: budgetMinutes,
      remaining_minutes: Math.max(0, budgetMinutes - usedMinutes),
    },
    projects,
    documents: rowsOf(documentsResult),
    renewals,
    brief: brief || null,
    publicStatus: publicStatus || null,
  };
}

export async function caseDetail(
  db: D1Database,
  organizationId: string,
  caseId: string,
  includePrivate = false,
): Promise<Record<string, unknown> | null> {
  const item = await db
    .prepare(
      `SELECT c.*, s.name AS system_name
       FROM portal_cases c
       LEFT JOIN portal_systems s ON s.id = c.system_id
       WHERE c.id = ? AND c.organization_id = ?
         ${includePrivate ? "" : "AND c.client_visible = 1"}
       LIMIT 1`,
    )
    .bind(caseId, organizationId)
    .first<Row>();
  if (!item) return null;

  const [events, work, documents, attachments] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM portal_case_events
         WHERE case_id = ? AND organization_id = ?
           ${includePrivate ? "" : "AND visibility IN ('CLIENT', 'PUBLIC')"}
         ORDER BY occurred_at`,
      )
      .bind(caseId, organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT * FROM portal_work_entries
         WHERE case_id = ? AND organization_id = ?
           ${includePrivate ? "" : "AND client_visible = 1"}
         ORDER BY occurred_on, created_at`,
      )
      .bind(caseId, organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT id, kind, title, external_url, content_type, file_name, bytes,
                issued_on, due_on, total_cents, currency, payment_status, created_at
         FROM portal_documents
         WHERE case_id = ? AND organization_id = ?
           ${includePrivate ? "" : "AND client_visible = 1"}
         ORDER BY created_at`,
      )
      .bind(caseId, organizationId)
      .all<Row>(),
    db
      .prepare(
        `SELECT id, file_name, content_type, bytes, visibility, created_at
         FROM portal_attachments
         WHERE case_id = ? AND organization_id = ?
           ${includePrivate ? "" : "AND visibility IN ('CLIENT', 'PUBLIC')"}
         ORDER BY created_at`,
      )
      .bind(caseId, organizationId)
      .all<Row>(),
  ]);

  return {
    case: item,
    events: rowsOf(events),
    work: rowsOf(work),
    documents: rowsOf(documents),
    attachments: rowsOf(attachments),
  };
}

export async function operatorSnapshot(
  db: D1Database,
  organizationId?: string,
): Promise<Record<string, unknown>> {
  const organizations = rowsOf(
    await db
      .prepare(
        `SELECT
           o.*,
           COUNT(DISTINCT CASE WHEN c.status NOT IN ('RESOLVED', 'CLOSED') THEN c.id END) AS open_cases,
           COUNT(DISTINCT CASE WHEN d.status = 'PENDING' THEN d.id END) AS pending_decisions,
           COUNT(DISTINCT CASE WHEN s.health_status IN ('OUTAGE', 'DEGRADED', 'UNKNOWN') THEN s.id END) AS systems_attention
         FROM portal_organizations o
         LEFT JOIN portal_cases c ON c.organization_id = o.id
         LEFT JOIN portal_decisions d ON d.organization_id = o.id
         LEFT JOIN portal_systems s ON s.organization_id = o.id AND s.client_visible = 1
         WHERE o.status <> 'ARCHIVED'
         GROUP BY o.id
         ORDER BY
           CASE WHEN COUNT(DISTINCT CASE WHEN s.health_status = 'OUTAGE' THEN s.id END) > 0 THEN 0 ELSE 1 END,
           o.name`,
      )
      .all<Row>(),
  );
  const selectedId =
    organizationId && organizations.some((item) => item.id === organizationId)
      ? organizationId
      : typeof organizations[0]?.id === "string"
        ? organizations[0].id
        : "";
  return {
    organizations,
    selectedOrganizationId: selectedId,
    selected: selectedId ? await clientSnapshot(db, selectedId) : null,
  };
}
