#!/usr/bin/env node
/**
 * package.json is the single source of truth for the version.
 * This script copies it into manifest.json so the two can never disagree.
 *
 *   node scripts/sync-version.mjs          # write manifest.json
 *   node scripts/sync-version.mjs --check   # exit 1 if they differ (use in CI/pre-push)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const manifestPath = join(root, "manifest.json");
const raw = readFileSync(manifestPath, "utf8");
const manifest = JSON.parse(raw);

const checkOnly = process.argv.includes("--check");

if (manifest.version === pkg.version) {
  console.log(`version ok: ${pkg.version} (package.json = manifest.json)`);
  process.exit(0);
}

if (checkOnly) {
  console.error(
    `version mismatch: package.json ${pkg.version} vs manifest.json ${manifest.version}\n` +
      `run: npm run version:sync`,
  );
  process.exit(1);
}

manifest.version = pkg.version;
// Preserve the file's 2-space formatting; manifest.json is hand-maintained otherwise.
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(`manifest.json version: ${manifest.version} -> ${pkg.version}`);
