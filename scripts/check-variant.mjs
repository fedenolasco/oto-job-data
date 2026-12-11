#!/usr/bin/env node
/**
 * Proves a built artefact is the variant it claims to be.
 *
 * Two ways this goes wrong, both silent until review or a user notices:
 *   - the PUBLIC zip carrying the private integration (permissions, hostnames, code);
 *   - the PRIVATE zip built without it, so capture simply is not there.
 *
 * Usage: node scripts/check-variant.mjs <zip> <public|contract>
 *
 * Exits non-zero on the first violation, naming the file it was found in.
 */
import { execFileSync } from 'node:child_process';

const PRIVATE_MARKERS = ['oto-contract', 'oto-server', ':8140', 'X-Oto-Capture-Token'];
// The capture integration reads the page the user is already on, through the panel's
// own extractors, so it needs NO tabs and NO scripting. What it must have is host
// access to the private board, and a file that talks to it.
const PRIVATE_HOST_MARKER = 'oto-server';
const TEXT_EXTENSIONS = ['.js', '.mjs', '.json', '.html', '.css', '.md', '.txt'];

const [zipPath, variant] = process.argv.slice(2);

function fail(message) {
  console.error(`variant check FAILED: ${message}`);
  process.exit(1);
}

if (!zipPath || !['public', 'contract'].includes(variant)) {
  console.error('usage: check-variant.mjs <zip> <public|contract>');
  process.exit(2);
}

const entries = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
  .split('\n')
  .filter(name => name && !name.endsWith('/'));

const readEntry = name => execFileSync('unzip', ['-p', zipPath, name], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const manifest = JSON.parse(readEntry('manifest.json'));
const permissions = [...(manifest.permissions || []), ...(manifest.optional_permissions || [])];
const hosts = [...(manifest.host_permissions || []), ...(manifest.optional_host_permissions || [])];
const manifestText = JSON.stringify(manifest);

if (variant === 'public') {
  for (const permission of ['tabs', 'scripting']) {
    if (permissions.includes(permission)) fail(`public build requests "${permission}"`);
  }
  for (const marker of PRIVATE_MARKERS) {
    if (manifestText.includes(marker)) fail(`public manifest mentions "${marker}"`);
    const hit = entries
      .filter(name => TEXT_EXTENSIONS.some(ext => name.endsWith(ext)))
      .find(name => readEntry(name).includes(marker));
    if (hit) fail(`public build contains "${marker}" in ${hit}`);
  }
  console.log(`variant check ok: public build carries none of ${PRIVATE_MARKERS.join(', ')}`);
} else {
  if (!hosts.some(host => host.includes(PRIVATE_HOST_MARKER))) {
    fail(`contract build has no host permission for the board (expected one containing "${PRIVATE_HOST_MARKER}")`);
  }
  const integration = entries
    .filter(name => name !== 'manifest.json')
    .find(name => {
      const text = readEntry(name);
      return PRIVATE_MARKERS.some(marker => text.includes(marker));
    });
  if (!integration) fail('contract build contains no file (other than the manifest name) that talks to oto-contract');
  console.log(`variant check ok: contract build grants the board host and carries ${integration}`);
}

if (!manifest.version) fail('manifest has no version');
console.log(`manifest: ${manifest.name} v${manifest.version}`);
