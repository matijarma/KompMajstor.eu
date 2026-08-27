import type { PortalEnv, PortalUser } from "./types";
import { id, parseCookies, sha256 } from "./security";

export function portalDb(env: PortalEnv): D1Database | null {
  return env.PORTAL_DB || null;
}

export async function clientFromSession(
  request: Request,
  env: PortalEnv,
): Promise<PortalUser | null> {
  const db = portalDb(env);
  if (!db) return null;
  const token = parseCookies(request).get("km_portal_session") || "";
  if (!token) return null;
  const hash = await sha256(token);
  const row = await db
    .prepare(
      `SELECT
         u.id, u.organization_id, u.email, u.name,
         o.name AS organization_name, o.slug AS organization_slug
       FROM portal_sessions s
       JOIN portal_users u ON u.id = s.user_id
       JOIN portal_organizations o ON o.id = u.organization_id
       WHERE s.token_hash = ?
         AND datetime(s.expires_at) > CURRENT_TIMESTAMP
         AND u.active = 1
         AND o.status = 'ACTIVE'
       LIMIT 1`,
    )
    .bind(hash)
    .first<PortalUser>();
  if (!row) return null;
  await db
    .prepare("UPDATE portal_sessions SET last_seen_at = CURRENT_TIMESTAMP WHERE token_hash = ?")
    .bind(hash)
    .run();
  return row;
}

export async function nextCaseNumber(
  db: D1Database,
  organizationId: string,
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COALESCE(MAX(case_number), 1000) + 1 AS next_number FROM portal_cases WHERE organization_id = ?",
    )
    .bind(organizationId)
    .first<{ next_number: number }>();
  return Number(row?.next_number || 1001);
}

export async function audit(
  db: D1Database,
  input: {
    organizationId?: string | null;
    actorType: string;
    actorId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    requestId?: string;
    metadata?: unknown;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO portal_audit_log (
         id, organization_id, actor_type, actor_id, action,
         entity_type, entity_id, request_id, metadata_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id("audit"),
      input.organizationId || null,
      input.actorType,
      input.actorId || "",
      input.action,
      input.entityType,
      input.entityId || "",
      input.requestId || "",
      JSON.stringify(input.metadata ?? {}),
    )
    .run();
}

export async function organizationBySlug(
  db: D1Database,
  slug: string,
): Promise<Record<string, unknown> | null> {
  return db
    .prepare(
      `SELECT id, slug, name, legal_name, primary_contact_name,
              primary_contact_email, status, service_model,
              monthly_budget_minutes, rollover_minutes, operator_note,
              next_review_at, public_status_enabled, created_at, updated_at
       FROM portal_organizations
       WHERE slug = ?
       LIMIT 1`,
    )
    .bind(slug)
    .first<Record<string, unknown>>();
}

export async function organizationById(
  db: D1Database,
  organizationId: string,
): Promise<Record<string, unknown> | null> {
  return db
    .prepare(
      `SELECT id, slug, name, legal_name, primary_contact_name,
              primary_contact_email, status, service_model,
              monthly_budget_minutes, rollover_minutes, operator_note,
              next_review_at, public_status_enabled, created_at, updated_at
       FROM portal_organizations
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(organizationId)
    .first<Record<string, unknown>>();
}

export async function caseBelongsToOrganization(
  db: D1Database,
  caseId: string,
  organizationId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS hit FROM portal_cases WHERE id = ? AND organization_id = ? LIMIT 1")
    .bind(caseId, organizationId)
    .first<{ hit: number }>();
  return Boolean(row);
}

export function rowId(prefix: string): string {
  return id(prefix);
}
