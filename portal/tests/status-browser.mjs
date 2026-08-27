import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";

const baseUrl = (process.env.STATUS_TEST_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const outputDir = resolve(".portal-test", "screenshots");
await mkdir(outputDir, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  locale: "hr-HR",
  viewport: { width: 900, height: 900 },
});
const errors = [];

page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(`console: ${message.text()}`);
});

try {
  await page.goto(`${baseUrl}/primjer`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { level: 1 }).waitFor();
  assert.equal(await page.getByRole("heading", { level: 1 }).textContent(), "Sustavi rade uredno");
  assert.equal(await page.locator(".system").count(), 2);
  assert.match(await page.locator(".updated").textContent(), /kol 2026/);
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true,
  );
  await page.screenshot({ path: `${outputDir}/status-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true,
  );
  await page.screenshot({ path: `${outputDir}/status-mobile.png`, fullPage: true });

  await page.getByRole("button", { name: "Tamna" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await page.screenshot({ path: `${outputDir}/status-dark.png`, fullPage: true });

  const badge = await page.request.get(`${baseUrl}/primjer/badge.svg`);
  assert.equal(badge.status(), 200);
  assert.match(badge.headers()["content-type"] || "", /image\/svg\+xml/);
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log(`Status checks passed. Screenshots: ${outputDir}`);
} finally {
  await browser.close();
}
