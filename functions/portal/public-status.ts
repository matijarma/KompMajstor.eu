import { portalDb } from "./db";
import { cleanLine, portalSecurityHeaders } from "./security";
import type { PortalEnv } from "./types";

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

function statusLabel(status: unknown): string {
  if (status === "HEALTHY") return "Uredno";
  if (status === "DEGRADED") return "Otežano";
  if (status === "OUTAGE") return "Prekid";
  return "Nije potvrđeno";
}

function publicDate(value: unknown, includeTime = true): string {
  if (!value) return "nije određeno";
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  return new Intl.DateTimeFormat("hr-HR", {
    dateStyle: "medium",
    ...(includeTime ? { timeStyle: "short" } : {}),
    timeZone: "Europe/Zagreb",
  }).format(parsed);
}

function overallStatus(systems: Array<Record<string, unknown>>): string {
  if (systems.some((item) => item.health_status === "OUTAGE")) return "OUTAGE";
  if (systems.some((item) => item.health_status === "DEGRADED")) return "DEGRADED";
  if (systems.length && systems.every((item) => item.health_status === "HEALTHY")) {
    return "HEALTHY";
  }
  return "UNKNOWN";
}

function pageHtml(
  organization: Record<string, unknown>,
  publicStatus: Record<string, unknown>,
  systems: Array<Record<string, unknown>>,
  incidents: Array<Record<string, unknown>>,
): string {
  const status = overallStatus(systems);
  const title = cleanLine(publicStatus.headline, 180) || statusLabel(status);
  const summary =
    cleanLine(publicStatus.summary, 500) ||
    "Javno stanje usluga koje klijent i KompMajstor zajednički objavljuju.";
  return `<!doctype html>
<html lang="hr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="#f4efe3" data-theme-color>
  <title>${escapeHtml(organization.name)} · stanje usluga</title>
  <link rel="icon" href="/assets/img/logo-icon.png">
  <link rel="stylesheet" href="/assets/css/tokens.css">
  <link rel="stylesheet" href="/status.css">
  <script type="module" src="/status.js"></script>
</head>
<body>
  <main>
    <header class="status-topbar">
      <div class="brand">KOMP MAJSTOR · JAVNO STANJE</div>
      <div class="theme-switch" role="group" aria-label="Tema">
        <button type="button" data-theme-choice="light">Svijetla</button>
        <button type="button" data-theme-choice="auto">Auto</button>
        <button type="button" data-theme-choice="dark">Tamna</button>
      </div>
    </header>
    <section class="status">
      <p class="eyebrow">${escapeHtml(organization.name)}</p>
      <h1>${escapeHtml(title)}</h1>
      <p class="summary">${escapeHtml(summary)}</p>
      <p class="updated">Ažurirano ${escapeHtml(publicDate(publicStatus.updated_at))}</p>
    </section>
    <section aria-label="Javno objavljene usluge" class="systems">
      ${
        systems.length
          ? systems
              .map(
                (system) => `<article class="system">
          <div><strong>${escapeHtml(system.name)}</strong><p>${escapeHtml(system.status_summary)}</p></div>
          <span class="pill ${escapeHtml(system.health_status)}">${escapeHtml(statusLabel(system.health_status))}</span>
        </article>`,
              )
              .join("")
          : "<p>Nema javno objavljenih usluga.</p>"
      }
    </section>
    ${
      incidents.length
        ? `<section class="incidents" aria-labelledby="incident-title">
      <p class="eyebrow">javne objave</p>
      <h2 id="incident-title">Nedavne promjene</h2>
      <ol>
        ${incidents
          .map(
            (item) => `<li>
          <time datetime="${escapeHtml(item.occurred_at)}">${escapeHtml(publicDate(item.occurred_at))}</time>
          <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.body)}</p></div>
        </li>`,
          )
          .join("")}
      </ol>
    </section>`
        : ""
    }
    <footer>
      Stanje objavljuju ${escapeHtml(organization.name)} i
      <a href="https://kompmajstor.eu">KompMajstor</a>. Ova stranica nije sigurnosni certifikat.
    </footer>
  </main>
</body>
</html>`;
}

export async function publicStatusResponse(
  request: Request,
  env: PortalEnv,
): Promise<Response> {
  const db = portalDb(env);
  if (!db) return new Response("Status nije dostupan.", { status: 503 });
  const url = new URL(request.url);
  const slug = cleanLine(url.pathname.replace(/^\/+/, "").split("/")[0], 100).toLowerCase();
  if (!slug) return new Response("Status nije pronađen.", { status: 404 });

  const publicStatus = await db
    .prepare(
      `SELECT ps.*, o.id AS organization_id, o.name, o.slug AS organization_slug
       FROM portal_public_status ps
       JOIN portal_organizations o ON o.id = ps.organization_id
       WHERE ps.slug = ? AND ps.enabled = 1 AND o.status = 'ACTIVE'
       LIMIT 1`,
    )
    .bind(slug)
    .first<Record<string, unknown>>();
  if (!publicStatus) return new Response("Status nije pronađen.", { status: 404 });

  const systems = await db
    .prepare(
      `SELECT name, health_status, status_summary, last_verified_at
       FROM portal_systems
       WHERE organization_id = ? AND public_visible = 1
       ORDER BY sort_order, name`,
    )
    .bind(publicStatus.organization_id)
    .all<Record<string, unknown>>();

  const incidents = await db
    .prepare(
      `SELECT c.title, c.case_number, e.body, e.event_type, e.occurred_at
       FROM portal_case_events e
       JOIN portal_cases c ON c.id = e.case_id
       WHERE e.organization_id = ? AND e.visibility = 'PUBLIC'
       ORDER BY e.occurred_at DESC
       LIMIT 12`,
    )
    .bind(publicStatus.organization_id)
    .all<Record<string, unknown>>();

  const body = pageHtml(
    publicStatus,
    publicStatus,
    systems.results || [],
    incidents.results || [],
  );
  return portalSecurityHeaders(
    new Response(body, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=30, stale-while-revalidate=120",
      },
    }),
    false,
  );
}

export async function publicBadgeResponse(
  request: Request,
  env: PortalEnv,
): Promise<Response> {
  const db = portalDb(env);
  if (!db) return new Response("Not configured", { status: 503 });
  const url = new URL(request.url);
  const slug = cleanLine(
    url.pathname.replace(/^\/+/, "").replace(/\/badge\.svg$/, ""),
    100,
  ).toLowerCase();
  const record = await db
    .prepare(
      `SELECT ps.enabled, o.id AS organization_id
       FROM portal_public_status ps
       JOIN portal_organizations o ON o.id = ps.organization_id
       WHERE ps.slug = ? AND ps.enabled = 1 AND o.status = 'ACTIVE'
       LIMIT 1`,
    )
    .bind(slug)
    .first<{ enabled: number; organization_id: string }>();
  if (!record) return new Response("Not found", { status: 404 });
  const rows = await db
    .prepare(
      `SELECT health_status FROM portal_systems
       WHERE organization_id = ? AND public_visible = 1`,
    )
    .bind(record.organization_id)
    .all<{ health_status: string }>();
  const status = overallStatus(rows.results || []);
  const colors: Record<string, string> = {
    HEALTHY: "#1f6b42",
    DEGRADED: "#8a6519",
    OUTAGE: "#a3362a",
    UNKNOWN: "#625f58",
  };
  const label = statusLabel(status);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="238" height="34" role="img" aria-label="KompMajstor nadzor: ${escapeHtml(label)}">
  <rect width="238" height="34" rx="6" fill="#04395e"/>
  <circle cx="17" cy="17" r="5" fill="${colors[status]}"/>
  <text x="30" y="21" fill="#fffdf8" font-family="Arial,sans-serif" font-size="12" font-weight="700">KompMajstor nadzor</text>
  <text x="224" y="21" text-anchor="end" fill="#fabc41" font-family="Arial,sans-serif" font-size="12" font-weight="700">${escapeHtml(label)}</text>
</svg>`;
  return new Response(svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=60",
      "x-content-type-options": "nosniff",
    },
  });
}
