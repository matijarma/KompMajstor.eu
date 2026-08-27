import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  allowedPortalOrigin,
  cleanEnum,
  cleanLine,
  isSafeExternalUrl,
  portalSecurityHeaders,
  requestHostname,
  sha256,
  sha256Bytes,
  timingSafeEqual,
} from "../../functions/portal/security.ts";
import type { PortalEnv } from "../../functions/portal/types.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));

test("security helpers normalize values and reject unsafe URLs", () => {
  assert.equal(cleanLine("  jedan\nred\t "), "jedan red");
  assert.equal(cleanEnum("active", ["ACTIVE", "CLOSED"] as const, "CLOSED"), "ACTIVE");
  assert.equal(isSafeExternalUrl("https://example.com/document.pdf"), true);
  assert.equal(isSafeExternalUrl("http://example.com/document.pdf"), false);
  assert.equal(isSafeExternalUrl("javascript:alert(1)"), false);
  assert.equal(timingSafeEqual("abcdef", "abcdef"), true);
  assert.equal(timingSafeEqual("abcdef", "abcdeg"), false);
});

test("byte hashing handles large binary files without string expansion", async () => {
  const bytes = new Uint8Array(2 * 1024 * 1024);
  bytes.fill(97);
  const binaryHash = await sha256Bytes(bytes.buffer);
  const textHash = await sha256("a".repeat(bytes.byteLength));
  assert.equal(binaryHash, textHash);
});

test("local host routing and origin checks use the forwarded development host", () => {
  const request = new Request("http://moj.localhost:8787/api/portal/health", {
    headers: { origin: "http://moj.localhost:8787" },
  });
  assert.equal(requestHostname(request), "moj.localhost");
  assert.equal(allowedPortalOrigin(request, {} as PortalEnv), true);

  const productionRequest = new Request("https://kompmajstor.eu/", {
    headers: { host: "moj.localhost" },
  });
  assert.equal(requestHostname(productionRequest), "kompmajstor.eu");
});

test("portal responses receive strict security headers", () => {
  const response = portalSecurityHeaders(new Response("ok"));
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.match(response.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);
  assert.doesNotMatch(
    response.headers.get("content-security-policy") || "",
    /unsafe-inline|unsafe-eval/,
  );
});

test("portal build output and schema contain the required boundaries", async () => {
  const [indexHtml, statusCss, statusScript, migration, migrationV2, assetsIgnore, worker] = await Promise.all([
    readFile(`${root}/portal/dist/index.html`, "utf8"),
    readFile(`${root}/portal/dist/status.css`, "utf8"),
    readFile(`${root}/portal/dist/status.js`, "utf8"),
    readFile(`${root}/portal/migrations/0001_portal.sql`, "utf8"),
    readFile(`${root}/portal/migrations/0002_portal_v2.sql`, "utf8"),
    readFile(`${root}/.assetsignore`, "utf8"),
    readFile(`${root}/src/worker.ts`, "utf8"),
  ]);

  assert.match(indexHtml, /<html lang="hr">/);
  assert.match(indexHtml, /src="\/assets\/app\.js"/);
  assert.match(indexHtml, /href="\/portal\.css"/);
  assert.match(statusCss, /\.systems/);
  assert.match(statusScript, /km-portal-theme/);

  for (const table of [
    "portal_organizations",
    "portal_users",
    "portal_sessions",
    "portal_systems",
    "portal_cases",
    "portal_case_events",
    "portal_decisions",
    "portal_work_entries",
    "portal_documents",
    "portal_audit_log",
  ]) {
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }
  for (const table of [
    "portal_attachments",
    "portal_threads",
    "portal_messages",
    "portal_message_attachments",
    "portal_mail_assets",
  ]) {
    assert.match(migrationV2, new RegExp(`CREATE TABLE IF NOT EXISTS ${table}`));
  }

  assert.match(assetsIgnore, /portal\/migrations/);
  assert.match(assetsIgnore, /portal\/public/);
  assert.match(assetsIgnore, /^portal\/seed\.sql$/m);
  assert.match(assetsIgnore, /^tsconfig\.worker\.json$/m);
  assert.doesNotMatch(assetsIgnore, /portal\/dist/);
  assert.match(worker, /moj\.kompmajstor\.eu/);
  assert.match(worker, /status\.kompmajstor\.eu/);
  assert.match(worker, /\/status\.js/);
});

test("SQLite timestamp predicates normalize stored ISO values", async () => {
  const [auth, db, monitor] = await Promise.all([
    readFile(`${root}/functions/portal/auth.ts`, "utf8"),
    readFile(`${root}/functions/portal/db.ts`, "utf8"),
    readFile(`${root}/functions/portal/monitor.ts`, "utf8"),
  ]);

  assert.match(auth, /datetime\(expires_at\) <= CURRENT_TIMESTAMP/);
  assert.match(auth, /datetime\(l\.expires_at\) > CURRENT_TIMESTAMP/);
  assert.match(db, /datetime\(s\.expires_at\) > CURRENT_TIMESTAMP/);
  assert.match(
    monitor,
    /datetime\(observed_at\) < datetime\('now', '-90 days'\)/,
  );
  assert.match(
    monitor,
    /datetime\(expires_at\) < datetime\('now', '-1 day'\)/,
  );
  assert.match(monitor, /datetime\(expires_at\) <= CURRENT_TIMESTAMP/);
});
