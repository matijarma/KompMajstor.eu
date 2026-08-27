import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { extname, join, normalize, relative } from "node:path";

const root = process.cwd();
const ignoredDirectories = new Set([
  ".git",
  ".portal-test",
  ".wrangler",
  "dist",
  "node_modules",
  "playwright-report",
  "test-results",
]);
const sourceExtensions = new Set([".css", ".html", ".js", ".webmanifest"]);
const virtualAssets = new Set([
  "/assets/app.js",
  "/manifest.webmanifest",
  "/portal.css",
  "/status.css",
  "/status.js",
]);

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(fullPath));
    else if (sourceExtensions.has(extname(entry.name))) files.push(fullPath);
  }
  return files;
}

function localReferences(file, source) {
  const references = [];
  for (const match of source.matchAll(/(?:src|href)=["'](\/[^"'#?\s]+)["']/g)) {
    references.push(match[1]);
  }
  for (const match of source.matchAll(/url\(\s*["']?(\/[^"')?#\s]+)/g)) {
    references.push(match[1]);
  }
  return references.map((reference) => ({ file, reference }));
}

function resolves(file, reference) {
  if (virtualAssets.has(reference)) return true;
  const decoded = decodeURIComponent(reference);
  if (relative(root, file).split(/[\\/]/)[0] === "portal" && decoded.startsWith("/src/")) {
    return existsSync(join(root, "portal", decoded.replace(/^\/+/, "")));
  }
  const target = normalize(join(root, decoded.replace(/^\/+/, "")));
  if (!target.startsWith(root)) return false;
  return existsSync(target) || existsSync(join(target, "index.html"));
}

const files = walk(root);
const missing = files
  .flatMap((file) => localReferences(file, readFileSync(file, "utf8")))
  .filter(({ file, reference }) => !resolves(file, reference))
  .map(({ file, reference }) => `${relative(root, file)} -> ${reference}`);

const malformed = [];
for (const file of files.filter((candidate) => extname(candidate) === ".css")) {
  const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const opens = [...source].filter((character) => character === "{").length;
  const closes = [...source].filter((character) => character === "}").length;
  if (opens !== closes) {
    malformed.push(`${relative(root, file)} has ${opens} opening and ${closes} closing braces`);
  }
}

assert.deepEqual(missing, [], `Missing local assets or pages:\n${missing.join("\n")}`);
assert.deepEqual(malformed, [], `Malformed CSS:\n${malformed.join("\n")}`);

console.log(`Static asset checks passed across ${files.length} source files.`);
