import { audit, nextCaseNumber, organizationBySlug, portalDb, rowId } from "./db";
import {
  cleanEnum,
  cleanLine,
  cleanText,
  hmacSha256,
  isoNow,
  json,
  problem,
  readJson,
  timingSafeEqual,
} from "./security";
import type {
  CasePriority,
  HealthStatus,
  PortalEnv,
  PortalRequestContext,
  SignalPayload,
} from "./types";

const SEVERITIES = ["INFO", "WARNING", "OUTAGE", "RECOVERY"] as const;

function healthFromSeverity(severity: (typeof SEVERITIES)[number]): HealthStatus {
  if (severity === "OUTAGE") return "OUTAGE";
  if (severity === "WARNING") return "DEGRADED";
  if (severity === "RECOVERY") return "HEALTHY";
  return "HEALTHY";
}

function priorityFromSeverity(severity: (typeof SEVERITIES)[number]): CasePriority {
  return severity === "OUTAGE" ? "CRITICAL" : severity === "WARNING" ? "HIGH" : "NORMAL";
}

async function verifyWebhook(
  request: Request,
  rawBody: string,
  secret: string,
): Promise<boolean> {
  const timestamp = cleanLine(request.headers.get("x-km-timestamp"), 20);
  const signature = cleanLine(request.headers.get("x-km-signature"), 100);
  if (!timestamp || !signature.startsWith("sha256=")) return false;
  const timestampNumber = Number(timestamp);
  if (!Number.isFinite(timestampNumber)) return false;
  if (Math.abs(Date.now() - timestampNumber * 1000) > 5 * 60_000) return false;
  const expected = await hmacSha256(secret, `${timestamp}.${rawBody}`);
  return timingSafeEqual(signature.slice(7).toLowerCase(), expected);
}

export async function ingestSignal(ctx: PortalRequestContext): Promise<Response> {
  const db = portalDb(ctx.env);
  if (!db) {
    return problem(503, "PORTAL_NOT_CONFIGURED", "Portal nije konfiguriran.", ctx.requestId);
  }
  const secret = ctx.env.PORTAL_WEBHOOK_SECRET || "";
  if (!secret) {
    return problem(503, "WEBHOOK_NOT_CONFIGURED", "Webhook nije konfiguriran.", ctx.requestId);
  }

  const parsed = await readJson<SignalPayload>(ctx.request, ctx.requestId, 128 * 1024);
  if (!parsed.ok) return parsed.response;
  if (!(await verifyWebhook(ctx.request, parsed.raw, secret))) {
    return problem(401, "INVALID_SIGNATURE", "Potpis događaja nije valjan.", ctx.requestId);
  }

  const organizationSlug = cleanLine(parsed.value.organizationSlug, 100).toLowerCase();
  const source = cleanLine(parsed.value.source, 100);
  const kind = cleanLine(parsed.value.kind, 100);
  const severity = cleanEnum(parsed.value.severity, SEVERITIES, "INFO");
  const summary = cleanText(parsed.value.summary, 2_000);
  const systemId = cleanLine(parsed.value.systemId, 100);
  const externalRef = cleanLine(parsed.value.externalRef, 300);
  const observedAtRaw = cleanLine(parsed.value.observedAt, 40);
  const observedAt = Number.isFinite(Date.parse(observedAtRaw)) ? observedAtRaw : isoNow();
  const dedupeKey =
    cleanLine(parsed.value.dedupeKey, 240) ||
    `${source}:${organizationSlug}:${systemId || externalRef}:${kind}:${observedAt}`;

  if (!organizationSlug || !source || !kind || !summary) {
    return problem(
      400,
      "SIGNAL_INCOMPLETE",
      "Događaju nedostaje organizacija, izvor, vrsta ili sažetak.",
      ctx.requestId,
    );
  }

  const organization = await organizationBySlug(db, organizationSlug);
  if (!organization || typeof organization.id !== "string") {
    return problem(404, "ORGANIZATION_NOT_FOUND", "Klijent nije pronađen.", ctx.requestId);
  }

  const system = systemId
    ? await db
        .prepare("SELECT * FROM portal_systems WHERE id = ? AND organization_id = ? LIMIT 1")
        .bind(systemId, organization.id)
        .first<Record<string, unknown>>()
    : externalRef
      ? await db
          .prepare(
            "SELECT * FROM portal_systems WHERE organization_id = ? AND external_ref = ? LIMIT 1",
          )
          .bind(organization.id, externalRef)
          .first<Record<string, unknown>>()
      : null;

  const signalId = rowId("signal");
  const publishedAt = severity === "OUTAGE" || severity === "RECOVERY" ? isoNow() : null;
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO portal_signals (
         id, organization_id, system_id, source, kind, severity,
         summary, dedupe_key, observed_at, published_at, raw_json
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      signalId,
      organization.id,
      typeof system?.id === "string" ? system.id : null,
      source,
      kind,
      severity,
      summary,
      dedupeKey,
      observedAt,
      publishedAt,
      JSON.stringify(parsed.value.raw ?? {}),
    )
    .run();

  if (!inserted.meta.changes) return json({ ok: true, duplicate: true });

  if (system && typeof system.id === "string") {
    await db
      .prepare(
        `UPDATE portal_systems
         SET health_status = ?, status_summary = ?, last_verified_at = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .bind(healthFromSeverity(severity), summary, observedAt, system.id)
      .run();
  }

  let caseId: string | null = null;
  if (severity === "OUTAGE") {
    const existing = system
      ? await db
          .prepare(
            `SELECT id FROM portal_cases
             WHERE organization_id = ? AND system_id = ? AND kind = 'INCIDENT'
               AND status NOT IN ('RESOLVED', 'CLOSED')
             ORDER BY opened_at DESC LIMIT 1`,
          )
          .bind(organization.id, system.id)
          .first<{ id: string }>()
      : null;
    caseId = existing?.id || rowId("case");
    if (!existing) {
      const caseNumber = await nextCaseNumber(db, organization.id);
      await db.batch([
        db
          .prepare(
            `INSERT INTO portal_cases (
               id, organization_id, system_id, case_number, kind, priority,
               status, title, summary, source_channel, reply_token,
               client_visible, created_by
             ) VALUES (?, ?, ?, ?, 'INCIDENT', ?, 'ACTIVE', ?, ?, 'MONITOR', ?, 1, ?)`,
          )
          .bind(
            caseId,
            organization.id,
            typeof system?.id === "string" ? system.id : null,
            caseNumber,
            priorityFromSeverity(severity),
            typeof system?.name === "string" ? `${system.name}: prekid usluge` : "Prekid usluge",
            summary,
            crypto.randomUUID().replace(/-/g, ""),
            source,
          ),
        db
          .prepare(
            `INSERT INTO portal_case_events (
               id, organization_id, case_id, event_type, body,
               visibility, actor_type, actor_name, metadata_json
             ) VALUES (?, ?, ?, 'DETECTED', ?, 'CLIENT', 'INTEGRATION', ?, ?)`,
          )
          .bind(
            rowId("event"),
            organization.id,
            caseId,
            summary,
            source,
            JSON.stringify({ signalId, kind }),
          ),
      ]);
    }
  } else if (severity === "RECOVERY" && system && typeof system.id === "string") {
    const openCase = await db
      .prepare(
        `SELECT id FROM portal_cases
         WHERE organization_id = ? AND system_id = ? AND kind = 'INCIDENT'
           AND status NOT IN ('RESOLVED', 'CLOSED')
         ORDER BY opened_at DESC LIMIT 1`,
      )
      .bind(organization.id, system.id)
      .first<{ id: string }>();
    if (openCase) {
      caseId = openCase.id;
      await db.batch([
        db
          .prepare(
            `UPDATE portal_cases
             SET status = 'MONITORING', summary = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          )
          .bind(summary, openCase.id),
        db
          .prepare(
            `INSERT INTO portal_case_events (
               id, organization_id, case_id, event_type, body,
               visibility, actor_type, actor_name, metadata_json
             ) VALUES (?, ?, ?, 'RECOVERY', ?, 'CLIENT', 'INTEGRATION', ?, ?)`,
          )
          .bind(
            rowId("event"),
            organization.id,
            openCase.id,
            summary,
            source,
            JSON.stringify({ signalId, kind }),
          ),
      ]);
    }
  }

  await audit(db, {
    organizationId: organization.id,
    actorType: "INTEGRATION",
    actorId: source,
    action: "SIGNAL_INGESTED",
    entityType: "SIGNAL",
    entityId: signalId,
    requestId: ctx.requestId,
    metadata: { severity, kind, caseId },
  });
  return json({ ok: true, signalId, caseId, published: Boolean(publishedAt) }, 201);
}

export async function runScheduledPortalTasks(env: PortalEnv): Promise<void> {
  const db = portalDb(env);
  if (!db) return;

  const systems = await db
    .prepare(
      `SELECT id, organization_id, last_verified_at, metadata_json
       FROM portal_systems
       WHERE coverage_role IN ('MANAGED', 'MONITORED')
         AND health_status <> 'OUTAGE'`,
    )
    .all<Record<string, unknown>>();
  const now = Date.now();
  const updates: D1PreparedStatement[] = [];
  for (const system of systems.results || []) {
    let freshnessHours = 24;
    try {
      const metadata = JSON.parse(String(system.metadata_json || "{}")) as {
        freshness_hours?: unknown;
      };
      const candidate = Number(metadata.freshness_hours);
      if (Number.isFinite(candidate) && candidate > 0) freshnessHours = candidate;
    } catch {
      // Use the conservative default.
    }
    const verified = Date.parse(String(system.last_verified_at || ""));
    if (!Number.isFinite(verified) || now - verified > freshnessHours * 3_600_000) {
      updates.push(
        db
          .prepare(
            `UPDATE portal_systems
             SET health_status = 'UNKNOWN',
                 status_summary = 'Izvor nadzora nije se javio u očekivanom roku.',
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
          )
          .bind(system.id),
      );
    }
  }
  if (updates.length) await db.batch(updates);

  await db
    .prepare(
      `DELETE FROM portal_signals
       WHERE datetime(observed_at) < datetime('now', '-90 days')
         AND published_at IS NULL`,
    )
    .run();
  await db
    .prepare(
      `DELETE FROM portal_magic_links
       WHERE datetime(expires_at) < datetime('now', '-1 day') OR used_at IS NOT NULL`,
    )
    .run();
  await db
    .prepare("DELETE FROM portal_sessions WHERE datetime(expires_at) <= CURRENT_TIMESTAMP")
    .run();
}
