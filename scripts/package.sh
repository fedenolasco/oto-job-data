#!/usr/bin/env bash
# Build the Chrome Web Store upload from the working tree.
#
# The file list is explicit rather than "everything except .git": a store package
# that silently gains a file (a test, a screenshot, a stray zip) is how a review
# submission ends up containing something nobody meant to publish. Anything new
# that must ship is added here on purpose.
#
#   npm run package            # -> dist/jobmatchai-<version>.zip
#   VERSION=1.0.8 npm run package   # refuses: the version lives in package.json
#
# The version is read from package.json after sync-version has made manifest.json
# agree with it, and the manifest inside the zip is checked against both.

set -euo pipefail
cd "$(dirname "$0")/.."

node scripts/sync-version.mjs

VERSION=$(node -p 'require("./package.json").version')
OUT_DIR="dist"
OUT="$OUT_DIR/jobmatchai-$VERSION.zip"

# Everything the extension loads at runtime, and nothing else.
FILES=(
  manifest.json
  background.js
  content.js
  profile.html
  profile.js
  aiService.js
  deterministicMatcher.js
  directFill.js
  styles.css
  icons
  lib
  libs
  # Ships inside the package on purpose (decided 2026-12-11): the zip is
  # self-contained, so a reviewer or a user who opens it finds the policy it
  # describes. The hosted copy under GitHub Pages is the one users see, and the
  # two can differ between a docs commit and the next release — that window is
  # accepted, not accidental.
  docs/privacy-policy.html
)

missing=()
for path in "${FILES[@]}"; do
  [[ -e "$path" ]] || missing+=("$path")
done
if ((${#missing[@]})); then
  printf 'missing required file(s):\n' >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"
rm -f "$OUT"
# -X drops extra attributes for a stable archive; -D omits directory entries the store does not need.
zip -q -X -D -r "$OUT" "${FILES[@]}"

# Prove the archive is what we think: version agreement, and the runtime files present.
INNER=$(unzip -p "$OUT" manifest.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')
if [[ "$INNER" != "$VERSION" ]]; then
  echo "manifest inside $OUT says $INNER, package.json says $VERSION — refusing to ship" >&2
  exit 1
fi

COUNT=$(unzip -Z1 "$OUT" | grep -vc '/$' || true)
echo "built $OUT"
echo "  version  $VERSION (package.json = manifest.json = manifest in zip)"
echo "  files    $COUNT"
echo "  size     $(stat -c%s "$OUT") bytes"
echo "  sha256   $(sha256sum "$OUT" | cut -d' ' -f1)"
