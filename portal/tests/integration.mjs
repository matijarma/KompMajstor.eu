import assert from "node:assert/strict";

const baseUrl = (process.env.PORTAL_TEST_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const origin = new URL(baseUrl).origin;

async function request(path, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("origin", origin);
  if (options.body && !(options.body instanceof FormData)) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  assert.ok(
    response.ok,
    `${options.method || "GET"} ${path} failed with ${response.status}: ${JSON.stringify(payload)}`,
  );
  return payload;
}

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const slug = `qa-${suffix}`;
const organization = await request("/api/portal/km/organizations", {
  method: "POST",
  body: JSON.stringify({
    name: `QA klijent ${suffix}`,
    slug,
    legalName: `QA klijent ${suffix} d.o.o.`,
    primaryContactName: "QA Kontakt",
    primaryContactEmail: `${slug}@example.test`,
    serviceModel: "MONTHLY",
    monthlyBudgetMinutes: 240,
    publicStatusEnabled: true,
  }),
});
assert.ok(organization.organizationId);

await request(`/api/portal/km/organizations/${organization.organizationId}`, {
  method: "PATCH",
  body: JSON.stringify({
    name: `QA klijent ${suffix}`,
    primaryContactName: "QA Kontakt",
    primaryContactEmail: `${slug}@example.test`,
    serviceModel: "MONTHLY",
    monthlyBudgetMinutes: 300,
    rolloverMinutes: 30,
    operatorNote: "Integracijska provjera portala.",
    nextReviewAt: "2026-09-15",
    publicStatusEnabled: true,
  }),
});

const system = await request("/api/portal/km/systems", {
  method: "POST",
  body: JSON.stringify({
    organizationId: organization.organizationId,
    name: "QA web",
    kind: "WEBSITE",
    coverageRole: "MANAGED",
    healthStatus: "HEALTHY",
    statusSummary: "Integracijska provjera je uredna.",
    provider: "KompMajstor",
    clientVisible: true,
    publicVisible: true,
  }),
});
assert.ok(system.systemId);

await request(`/api/portal/km/systems/${system.systemId}`, {
  method: "PATCH",
  body: JSON.stringify({
    healthStatus: "DEGRADED",
    statusSummary: "Namjerno testno odstupanje.",
    lastVerifiedAt: new Date().toISOString(),
  }),
});

const project = await request("/api/portal/km/projects", {
  method: "POST",
  body: JSON.stringify({
    organizationId: organization.organizationId,
    title: "QA projekt",
    summary: "Provjera pretvorbe eura u cente.",
    status: "ACTIVE",
    startsOn: "2026-08-25",
    dueOn: "2026-09-30",
    budgetCents: 12345,
    currency: "EUR",
  }),
});
assert.ok(project.projectId);

const renewal = await request("/api/portal/km/renewals", {
  method: "POST",
  body: JSON.stringify({
    organizationId: organization.organizationId,
    systemId: system.systemId,
    title: "QA obnova",
    dueOn: "2026-12-31",
    estimatedCents: 6789,
    currency: "EUR",
    status: "UPCOMING",
  }),
});
assert.ok(renewal.renewalId);

const publicStatus = await request(
  `/api/portal/km/organizations/${organization.organizationId}/public-status`,
  {
    method: "PATCH",
    body: JSON.stringify({
      enabled: true,
      headline: "QA javni status",
      summary: "Ovo je lokalna integracijska provjera.",
    }),
  },
);
assert.equal(publicStatus.enabled, true);
assert.equal(publicStatus.url, `https://status.kompmajstor.eu/${slug}`);

const draft = await request("/api/portal/km/mail/drafts", {
  method: "POST",
  body: JSON.stringify({
    organizationId: organization.organizationId,
    subject: "QA branded poruka",
    blocks: [
      { id: "qa-heading", type: "heading", text: "Provjera poruke" },
      {
        id: "qa-paragraph",
        type: "paragraph",
        text: "Ovaj nacrt provjerava trajni zapis korespondencije.",
      },
    ],
  }),
});
assert.ok(draft.messageId);
assert.ok(draft.threadId);

const thread = await request(`/api/portal/km/mail/threads/${draft.threadId}`);
assert.equal(thread.thread.subject, "QA branded poruka");
assert.equal(thread.messages.length, 1);
assert.equal(thread.messages[0].status, "DRAFT");

const assist = await request("/api/portal/km/assist", {
  method: "POST",
  body: JSON.stringify({
    task: "DRAFT_EMAIL",
    organizationId: organization.organizationId,
    sourceText: "Potvrdite da ste zaprimili dokumentaciju.",
  }),
});
assert.ok(assist.output.subject);
assert.ok(Array.isArray(assist.output.paragraphs));

const snapshot = await request(
  `/api/portal/km/bootstrap?organizationId=${encodeURIComponent(organization.organizationId)}`,
);
assert.equal(snapshot.selected.organization.monthly_budget_minutes, 300);
assert.equal(snapshot.selected.systems[0].health_status, "DEGRADED");
assert.equal(snapshot.selected.projects[0].budget_cents, 12345);
assert.equal(snapshot.selected.renewals[0].estimated_cents, 6789);

const dashboard = await request("/api/portal/km/dashboard");
assert.ok(
  dashboard.organizations.some((item) => item.id === organization.organizationId),
  "New organization is missing from the cross-client dashboard",
);
assert.ok(
  dashboard.threads.some((item) => item.id === draft.threadId),
  "Draft thread is missing from the correspondence dashboard",
);

console.log(`Portal integration checks passed for ${slug}.`);
