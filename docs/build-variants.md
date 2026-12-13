# Two builds from one tree: public, and the private oto-contract variant

The extension ships in two forms and only one of them is public:

| build | command | artefact |
|---|---|---|
| **public** (Chrome Web Store, anyone) | `npm run package` | `dist/jobmatchai-<version>.zip` |
| **contract** (private, talks to oto-contract) | `scripts/package.sh --overlay <private>/extension-overlay --label contract` | `dist/jobmatchai-<version>-contract.zip` |

## Why two builds instead of a hidden switch

The capture integration needs `tabs`, `scripting` and optional host permissions, and it posts to a private board with a
token. A runtime flag cannot hide any of that:

- **manifest permissions are visible** — a public listing asking to read your tabs, for a feature it does not have,
  is a review and trust cost;
- **a published build carrying dormant code that reaches a private address** is what store review treats as remote
  code, and it would put a private hostname in a public artefact;
- this repository is **public**, and the integration's home is **private**.

So the integration is *not in this tree*. It is composed in at build time from the private repository.

## The overlay contract

An overlay is a directory — today `oto-contract/extension-overlay` — containing:

```
files/…                  files copied over the built extension (paths relative to the extension root)
manifest.fragment.json   merged into manifest.json
```

`manifest.fragment.json` may carry:

```json
{
  "name": "JobMatch AI (oto-contract)",
  "permissions": ["tabs", "scripting"],
  "optional_host_permissions": ["http://*/*", "https://*/*"],
  "key": "<base64 public key — the private build's own extension id>"
}
```

Merging rules (`scripts/merge-manifest.mjs`): list keys are **unioned** (`permissions`, `optional_permissions`,
`host_permissions`, `optional_host_permissions`), `content_scripts` and `web_accessible_resources` are
**concatenated**, and every scalar (`name`, `key`, …) overrides the base. The base manifest is never modified.

The private build should carry **its own `key`**, so it has its own extension ID and therefore its own storage — the
private build's data never mixes with the public profile.

## The check that makes this safe

Every build runs `scripts/check-variant.mjs <zip> <public|contract>`:

- **public** — fails if the manifest requests `tabs` or `scripting`, or if any file contains `oto-contract`,
  `oto-server`, `:8140` or `X-Oto-Capture-Token`;
- **contract** — fails if those permissions are missing or no file talks to the integration.

Both directions were verified against real artefacts: the public zip passes the public check and fails the contract
one; the contract zip does the reverse. That pair is the guard that stops a stray commit shipping the private
integration to the store.

## What the overlay still has to do (not built here)

The overlay carries the integration code itself: a panel action that posts the current job to oto-contract, a
"scan my tabs" tab, the board settings and token, and the per-domain permission grant. The pure parts of the existing
capture extension (`registrableDomain`, `hostAllowed`, `tabCandidates` in `oto-contract/extension/lib.mjs`) move into
the overlay unchanged — they are already tested.

The standalone capture extension stays installed until this build demonstrably captures and scans, then it is retired.

## Naming a variant without forking it

A variant may ship under its own product name, icon and version line, and none of that is a fork:

- **`manifest.fragment.json`** — permissions, hosts, key. Never the name.
- **`brand.json`** (overlay root, optional) — `manifest` (name, short_name, description, icons) and
  `panel` (name, tagline). `scripts/stamp-build.mjs` applies the manifest half to the staged manifest
  only; the public build passes no overlay and keeps the base name.
- **`lib/build.js`** — generated at package time, never edited by hand. It carries the short name, the
  tagline, the manifest version and the commit the build came from, with `-dirty` appended when the
  tree had uncommitted work. The panel header draws it, so a screenshot states its own build.
- **`lib/branding.js`** — the single resolver. Code asks `window.JMBrand`, never a literal product
  name. A rename is a build input; it is not a search-and-replace.

The contract variant ships as **Otomuzo Job** from build 1.1.0: `brand.json` names it and points at
`icons/otomuzo-{16,48,128}.png`; the public build is unchanged.
