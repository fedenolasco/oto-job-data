# Running JobMatch AI locally (dev mode)

The extension is plain JavaScript with **no build step** — the checkout *is* the extension. Nothing to compile
before you load it.

## 1 · Load it unpacked

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select this repository's root directory (the one containing `manifest.json`)

The panel is an in-page overlay injected by `content.js` (a closed shadow root), not a Chrome side panel and not a
popup.

## 2 · Open the panel

- **Toolbar icon**, or
- **Ctrl+Shift+K** / **Cmd+Shift+K** — a shortcut is handy between reloads and works when the page hides the icon

If the page cannot host a content script — `chrome://` pages, the Web Store, the PDF viewer, `file://` pages without
"Allow access to file URLs" — clicking the icon now **opens Settings** instead of doing nothing.

## 3 · Add an API key

Settings live in `profile.html` (also reachable from the panel's **Settings** tab). The key is stored in
`chrome.storage.local`, never `storage.sync`, so it does not travel between machines.

One key is enough to start. Provider and model are chosen in Settings; every provider the extension supports is listed
in `manifest.json` under `host_permissions`.

## 4 · The DEV badge

When the extension is loaded unpacked, the panel header shows **`v<version> · DEV`**. It is hidden in the store build
(`update_url` is absent from an unpacked manifest), so the build in front of you names itself.

## 5 · After you change code

| changed | what to do |
|---|---|
| `content.js`, `styles.css`, `lib/*.js` | reload the page (content scripts are injected per page load) |
| `background.js` | click ↻ on the extension card in `chrome://extensions` |
| `manifest.json` | click ↻ on the extension card, then reload the page |

`chrome://extensions` → **Errors** shows the service worker log; the page's own DevTools console shows content-script
log lines.

## 6 · Tests and packaging

```bash
npm install          # once — vitest + happy-dom, no runtime dependencies
npm test             # 346 tests across 15 files, under a second
npm run version:check  # fails if package.json and manifest.json disagree
npm run package        # dist/jobmatchai-<version>.zip, verified from inside the archive
```

`package.json` is the version of record; `scripts/sync-version.mjs` copies it into `manifest.json`.

## Where your data lives, and how not to lose it

Everything is in `chrome.storage.local` under the extension's ID — profile, Q&A answers, saved and applied jobs,
AI settings **including your API keys**.

**The ID is now pinned.** `manifest.json` carries a `key`, so the ID is
`nalpnbpanmdjbjdeblkfoehdmbpijogj` no matter which folder the extension is loaded from — moving, renaming or
re-extracting the folder no longer looks like data loss. The matching private key is **not** in this repository; it
lives at `~/.local/state/jobmatchai/dev-key.pem` (mode 600) and is only needed to build a signed `.crx`.

| action | data |
|---|---|
| ↻ Reload, or replace files in the same folder | kept |
| Extract a new build into a *different* folder (ID pinned) | kept |
| **Remove** the extension from `chrome://extensions` | **deleted by Chrome** |
| Update from the Web Store | kept |

**Export before anything risky.** Settings → *Backup & Restore* → **Export all data** writes one JSON file with every
key above. **Import data…** restores it, and refuses files that are not backups, backups from a newer format, and
sections it does not recognise. The export contains your API keys: keep it private, and note `*.pem` and
`jobmatchai-backup-*.json` are gitignored.
