#!/usr/bin/env node
/**
 * Merges a variant manifest fragment into a base manifest.
 *
 * A variant (today: the private oto-contract build) ships the same extension plus
 * extra permissions, extra hosts and its own name and key. Keeping the fragment
 * separate means the base manifest never mentions the integration, so the public
 * artefact provably cannot contain it — which is the point of two builds rather
 * than a runtime switch.
 *
 * Usage:
 *   node scripts/merge-manifest.mjs base.json fragment.json out.json
 *   node scripts/merge-manifest.mjs base.json fragment.json --check   (no write)
 */
import { readFileSync, writeFileSync } from 'node:fs';

const ARRAY_UNION_KEYS = [
  'permissions',
  'optional_permissions',
  'host_permissions',
  'optional_host_permissions',
];

/** Union of two string arrays, order preserved, no duplicates. */
export function unionList(base, extra) {
  const out = [];
  for (const value of [...(Array.isArray(base) ? base : []), ...(Array.isArray(extra) ? extra : [])]) {
    if (typeof value === 'string' && !out.includes(value)) out.push(value);
  }
  return out;
}

/**
 * Returns a new manifest: the fragment's scalar keys override the base's, list keys
 * are unioned, and web_accessible_resources entries are concatenated (a variant may
 * expose resources the base does not).
 */
export function mergeManifest(base, fragment) {
  const merged = { ...base };
  const extra = fragment && typeof fragment === 'object' ? fragment : {};

  for (const [key, value] of Object.entries(extra)) {
    if (ARRAY_UNION_KEYS.includes(key)) {
      merged[key] = unionList(merged[key], value);
    } else if (key === 'web_accessible_resources' && Array.isArray(value)) {
      merged[key] = [...(Array.isArray(merged[key]) ? merged[key] : []), ...value];
    } else if (key === 'content_scripts' && Array.isArray(value)) {
      // Concatenate rather than replace: the base needs its own content script.
      merged[key] = [...(Array.isArray(merged[key]) ? merged[key] : []), ...value];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

/** What a variant adds, for the build log and for review. */
export function describeFragment(base, fragment) {
  const before = new Set(base.permissions || []);
  const addedPermissions = (fragment.permissions || []).filter(p => !before.has(p));
  const beforeHosts = new Set(base.host_permissions || []);
  const addedHosts = (fragment.host_permissions || []).filter(h => !beforeHosts.has(h));
  return { addedPermissions, addedHosts };
}

const isMain = process.argv[1] && process.argv[1].endsWith('merge-manifest.mjs');
if (isMain) {
  const [basePath, fragmentPath, outPathOrFlag] = process.argv.slice(2);
  if (!basePath || !fragmentPath) {
    console.error('usage: merge-manifest.mjs <base.json> <fragment.json> <out.json|--check>');
    process.exit(2);
  }
  const base = JSON.parse(readFileSync(basePath, 'utf8'));
  const fragment = JSON.parse(readFileSync(fragmentPath, 'utf8'));
  const merged = mergeManifest(base, fragment);
  const { addedPermissions, addedHosts } = describeFragment(base, fragment);
  console.log(`variant adds permissions: ${addedPermissions.join(', ') || 'none'}`);
  console.log(`variant adds hosts: ${addedHosts.join(', ') || 'none'}`);
  if (outPathOrFlag !== '--check') {
    writeFileSync(outPathOrFlag || basePath, JSON.stringify(merged, null, 2) + '\n');
  }
}
