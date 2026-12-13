#!/usr/bin/env node
/**
 * Stamp a staged build with its identity.
 *
 * One job: the packaged extension must be able to say what it is and which build it is, without any
 * of that being hard-coded in twenty files.
 *
 *   - `lib/build.js` is written with the product's short name, tagline, version and the commit the
 *     build came from — the panel shows it, so a screenshot identifies its own build;
 *   - when the overlay carries a `brand.json`, its manifest fields are applied to the staged
 *     `manifest.json` (name, short_name, description, icons). The public build passes no overlay and
 *     keeps the base manifest untouched.
 *
 * Usage: node scripts/stamp-build.mjs <stageDir> [overlayDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const stage = process.argv[2];
const overlay = process.argv[3] && process.argv[3] !== '--' ? process.argv[3] : '';
if (!stage) {
  console.error('usage: stamp-build.mjs <stageDir> [overlayDir]');
  process.exit(2);
}

const manifestPath = path.join(stage, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

let brand = {};
if (overlay) {
  const brandPath = path.join(overlay, 'brand.json');
  if (fs.existsSync(brandPath)) brand = JSON.parse(fs.readFileSync(brandPath, 'utf8'));
}

// 1. Manifest fields for a branded variant.
if (brand.manifest && typeof brand.manifest === 'object') {
  for (const key of ['name', 'short_name', 'description', 'icons']) {
    if (brand.manifest[key] !== undefined) manifest[key] = brand.manifest[key];
  }
  if (brand.manifest.icons) manifest.action = { ...(manifest.action || {}), default_icon: brand.manifest.icons };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

// 2. The build stamp.
let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  // A build that ships uncommitted work must not claim a commit it is not: say so in the stamp.
  const dirty = execSync('git status --porcelain', { encoding: 'utf8' }).trim();
  if (dirty) commit += '-dirty';
} catch (e) { /* a build outside a checkout still ships, with commit "unknown" */ }

const panel = brand.panel || {};
// The variant's short name, falling back to the manifest's own.
const shortName = String(brand.manifest && (brand.manifest.short_name || brand.manifest.name) || '')
  || String(manifest.short_name || manifest.name || '').split(/\s+[–—-]\s+/)[0].trim();

// 3. A branded variant must not read "JobMatch AI" anywhere a user can see it. Only content.js carries
// user-visible strings and console prefixes; aiService.js keeps the upstream attribution headers on
// purpose, and identifiers (storage keys, hosts) are untouched.
if (brand.manifest || brand.panel) {
  const contentPath = path.join(stage, 'content.js');
  if (fs.existsSync(contentPath)) {
    const before = fs.readFileSync(contentPath, 'utf8');
    // The attribution line must keep naming the upstream project: it is provenance, and rebranding it
    // would turn "based on JobMatch AI" into a false claim about this build's own origin.
    const attribution = 'Based on <strong>JobMatch AI</strong>';
    const guarded = before.split(attribution).join('@@UPSTREAM@@');
    const after = guarded.split('JobMatch AI').join(shortName || 'this extension').split('@@UPSTREAM@@').join(attribution);
    fs.writeFileSync(contentPath, after);
    const replaced = before.split('JobMatch AI').length - 1;
    if (replaced) console.log(`rebranded ${replaced} occurrences in content.js`);
  }

  // 4. The upstream privacy policy names a different product, a different developer, their store
  // listing and their bug tracker. Renaming it would misattribute their statements to this build, so
  // a branded variant does not ship it; it ships this notice instead.
  const policyPath = path.join(stage, 'docs', 'privacy-policy.html');
  if (fs.existsSync(policyPath)) fs.unlinkSync(policyPath);

  fs.writeFileSync(path.join(stage, 'NOTICE.md'), `# ${shortName || manifest.name} — ${manifest.version}

This build is a modified variant of **JobMatch AI** (https://github.com/wadekarg/JobMatchAI).

At the time this build was cut (${new Date().toISOString().slice(0, 10)}) the upstream repository
carried **no LICENSE file**; its README shows an MIT badge. This build therefore makes no licence
claim of its own. If you intend to publish or redistribute it, confirm the upstream licence first.

What this variant changes: resume slots with a lock and a review gate, per-experience skill tag
lines, a house-style CV (PDF and DOCX), a gap-aware, editable cover letter, and the oto-contract
capture overlay.

The additions in this variant (resume slots, the review gate, skill tag lines, the CV, the cover
letter work) are **proprietary: all rights reserved**, until the upstream licence is settled. They
are not offered under the upstream project's terms, and the upstream project's terms are not changed
by this notice.

What it keeps on purpose: the OpenRouter attribution headers in \`aiService.js\` still name the
upstream project, because they tell the API aggregator where the software comes from.

The upstream privacy policy describes the upstream build and is **not** shipped here.
`);
}

const buildJs = `/**
 * Generated by scripts/stamp-build.mjs at package time — do not edit in the packaged zip.
 */
window.JMBuild = ${JSON.stringify({
  name: String(panel.name || shortName || 'JobMatch AI'),
  tagline: String(panel.tagline || 'Resume & Job Analyzer'),
  version: String(manifest.version || ''),
  build: commit,
}, null, 2)};
`;
fs.writeFileSync(path.join(stage, 'lib', 'build.js'), buildJs);

console.log(JSON.stringify({
  name: manifest.name,
  short_name: manifest.short_name || null,
  version: manifest.version,
  commit,
  branded: !!(brand.manifest || brand.panel),
}));
