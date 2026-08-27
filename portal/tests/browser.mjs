import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const baseUrl = (process.env.PORTAL_TEST_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const outputDir = resolve(".portal-test", "screenshots");
await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  locale: "hr-HR",
  colorScheme: "light",
  reducedMotion: "reduce",
});
const page = await context.newPage();
const runtimeErrors = [];
const failedResponses = [];

page.on("pageerror", (error) => runtimeErrors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (
    message.type() === "error" &&
    !message.text().startsWith("Failed to load resource:")
  ) {
    runtimeErrors.push(`console: ${message.text()}`);
  }
});
page.on("response", (response) => {
  if (response.status() < 400) return;
  const url = new URL(response.url());
  if (response.status() === 401 && url.pathname === "/api/portal/session") return;
  failedResponses.push(`${response.status()} ${url.pathname}`);
});

async function assertNoOverflow(label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 1, `${label} has ${overflow}px horizontal overflow`);
}

async function assertUniqueIds(label) {
  const duplicates = await page.evaluate(() => {
    const counts = new Map();
    for (const element of document.querySelectorAll("[id]")) {
      counts.set(element.id, (counts.get(element.id) || 0) + 1);
    }
    return [...counts.entries()].filter(([, count]) => count > 1);
  });
  assert.deepEqual(duplicates, [], `${label} has duplicate DOM ids`);
}

async function assertFormControlsLabeled(label) {
  const unlabeled = await page.evaluate(() =>
    [...document.querySelectorAll("input, select, textarea")]
      .filter((element) => {
        if (element instanceof HTMLInputElement && element.type === "hidden") return false;
        const labels = "labels" in element ? element.labels : null;
        return !labels?.length && !element.getAttribute("aria-label");
      })
      .map((element) => element.outerHTML.slice(0, 180)),
  );
  assert.deepEqual(unlabeled, [], `${label} has unlabeled form controls`);
}

try {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
  await page.locator("#login-email").fill("ana@example.test");
  await page.getByRole("button", { name: "Pošalji poveznicu" }).click();
  const debugLink = page.getByRole("link", { name: "Otvori razvojnu poveznicu" });
  await debugLink.waitFor();
  const debugUrl = new URL((await debugLink.getAttribute("href")) || "", baseUrl);
  await page.goto(`${baseUrl}/prijava/potvrda?token=${encodeURIComponent(debugUrl.searchParams.get("token") || "")}`);
  await page.getByRole("button", { name: "Potvrdi prijavu" }).click();
  await page.locator(".app-shell").waitFor();

  await assertNoOverflow("desktop overview");
  await assertUniqueIds("desktop overview");
  await assertFormControlsLabeled("desktop overview");
  await page.screenshot({ path: `${outputDir}/client-desktop.png`, fullPage: true });

  const decisionButton = page.locator("[data-decision]").first();
  if (await decisionButton.count()) {
    await decisionButton.click();
    await page.locator("dialog[open]").waitFor();
    await assertUniqueIds("decision dialog");
    await page.getByRole("button", { name: "Zatvori" }).click();
  }

  await page.setViewportSize({ width: 900, height: 1100 });
  await page.goto(`${baseUrl}/sustavi`, { waitUntil: "networkidle" });
  await page.locator(".app-shell").waitFor();
  await assertNoOverflow("tablet systems");
  await assertUniqueIds("tablet systems");
  await assertFormControlsLabeled("tablet systems");
  await page.screenshot({ path: `${outputDir}/client-tablet.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseUrl}/zahtjevi`, { waitUntil: "networkidle" });
  await page.locator(".mobile-nav").waitFor();
  await assertNoOverflow("mobile cases");
  await assertUniqueIds("mobile cases");
  await assertFormControlsLabeled("mobile cases");
  assert.equal(await page.getByRole("link", { name: "Dokumenti" }).count(), 1);
  await page.screenshot({ path: `${outputDir}/client-mobile.png`, fullPage: true });

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${baseUrl}/km/`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Operativni pregled" }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Korespondencija" }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Novi klijent" }).count(), 1);
  await assertNoOverflow("operator workspace");
  await assertUniqueIds("operator workspace");
  await assertFormControlsLabeled("operator workspace");
  await page.screenshot({ path: `${outputDir}/operator-desktop.png`, fullPage: true });

  await page.getByRole("button", { name: "Tamna" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  await page.screenshot({ path: `${outputDir}/operator-dark.png`, fullPage: true });

  await page.goto(`${baseUrl}/km/korespondencija?compose=1`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Nova poruka" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Pošalji poruku" }).count(), 1);
  await assertNoOverflow("operator correspondence");
  await assertUniqueIds("operator correspondence");
  await assertFormControlsLabeled("operator correspondence");
  await page.screenshot({ path: `${outputDir}/operator-correspondence.png`, fullPage: true });

  await page.goto(`${baseUrl}/km/klijenti/org-demo/sustavi`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Sustavi" }).last().waitFor();
  await page.getByRole("button", { name: "Dodaj sustav" }).click();
  await page.getByRole("heading", { name: "Dodaj sustav" }).last().waitFor();
  await assertNoOverflow("operator system editor");
  await assertFormControlsLabeled("operator system editor");
  await page.screenshot({ path: `${outputDir}/operator-system-editor.png`, fullPage: true });

  await page.goto(`${baseUrl}/km/klijenti/org-demo/plan`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Plan" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Mjesečni pregled" }).count(), 1);
  await page.getByRole("button", { name: "Odluka" }).click();
  await page.getByRole("heading", { name: "Nova odluka" }).waitFor();
  await assertNoOverflow("operator plan editor");
  await assertFormControlsLabeled("operator plan editor");
  await page.screenshot({ path: `${outputDir}/operator-plan-editor.png`, fullPage: true });

  assert.deepEqual(runtimeErrors, [], runtimeErrors.join("\n"));
  assert.deepEqual(failedResponses, [], failedResponses.join("\n"));
  console.log(`Browser checks passed. Screenshots: ${outputDir}`);
} finally {
  await browser.close();
}
