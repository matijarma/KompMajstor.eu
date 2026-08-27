import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = (process.env.SITE_TEST_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const paths = [
  "/",
  "/aplikacije/",
  "/domene/",
  "/kako-naplacujemo/",
  "/o-nama/",
  "/politika-privatnosti/",
  "/procjena/",
  "/savjeti/",
  "/savjeti/prepoznavanje-prijevara/",
  "/savjeti/pristupni-podaci-i-mfa/",
  "/savjeti/sigurnosne-kopije-3-2-1/",
  "/sektori/",
  "/sektori/kultura/",
  "/sektori/neprofitne-organizacije/",
  "/sto-su-kolacici/",
  "/usluge/",
  "/usluge/dnevnik-potrosnje/",
  "/usluge/generator-lozinki/",
  "/usluge/odrzavanje/",
  "/usluge/razvoj-softvera/",
  "/usluge/savjetovanje/",
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({
  locale: "hr-HR",
  viewport: { width: 390, height: 844 },
  reducedMotion: "reduce",
});
const runtimeErrors = [];
const failedResponses = [];

page.on("pageerror", (error) => runtimeErrors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
    runtimeErrors.push(message.text());
  }
});
page.on("response", (response) => {
  const url = new URL(response.url());
  if (url.origin === new URL(baseUrl).origin && response.status() >= 400) {
    failedResponses.push(`${response.status()} ${url.pathname}`);
  }
});

try {
  for (const path of paths) {
    const response = await page.goto(`${baseUrl}${path}`, { waitUntil: "networkidle" });
    assert.equal(response?.status(), 200, `${path} did not return 200`);
    assert.ok((await page.title()).trim(), `${path} has no document title`);
    assert.ok(await page.locator("h1").count(), `${path} has no h1`);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 1, `${path} has ${overflow}px horizontal overflow`);
  }

  assert.deepEqual(runtimeErrors, [], runtimeErrors.join("\n"));
  assert.deepEqual(failedResponses, [], failedResponses.join("\n"));
  console.log(`Marketing browser checks passed across ${paths.length} pages.`);
} finally {
  await browser.close();
}
