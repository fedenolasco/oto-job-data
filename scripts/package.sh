#!/usr/bin/env bash
# Build a Chrome upload from this tree.
#
#   npm run package                    # public build  -> dist/jobmatchai-<version>.zip
#   scripts/package.sh --overlay ../oto-contract/extension-overlay --label contract
#                                      # private build -> dist/jobmatchai-<version>-contract.zip
#
# The file list is explicit rather than "everything except .git": a store package
# that silently gains a file (a test, a screenshot, a stray zip) is how a review
# submission ends up containing something nobody meant to publish.
#
# AN OVERLAY IS A PRIVATE VARIANT, COMPOSED AT BUILD TIME. It lives in a private
# repository and is never committed here, so the public artefact cannot contain a
# private endpoint, a token header or the permissions that reach them. An overlay is:
#
#   <overlay>/files/…                 files copied over the built extension
#   <overlay>/manifest.fragment.json  permissions/hosts/name/key merged into manifest.json
#
# Both artefacts are then checked by scripts/check-variant.mjs: the build fails if
# the public zip carries a private marker, or the private zip is missing them.

set -euo pipefail
cd "$(dirname "$0")/.."

OVERLAY=""
LABEL=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --overlay) OVERLAY="${2:?--overlay needs a directory}"; shift 2 ;;
    --label)   LABEL="${2:?--label needs a value}";          shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -n "$OVERLAY" && ! -d "$OVERLAY" ]]; then
  echo "overlay not found: $OVERLAY" >&2
  exit 1
fi
if [[ -n "$OVERLAY" && -z "$LABEL" ]]; then
  LABEL="variant"
fi

node scripts/sync-version.mjs

VERSION=$(node -p 'require("./package.json").version')

# Everything the extension loads at runtime, and nothing else.
FILES=(
  manifest.json
  background.js
  content.js
  profile.html
  profile.js
  cv.html
  cv.js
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

# Build in a staging directory so an overlay can be composed in without ever
# touching the working tree — the tree stays the public product.
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
for path in "${FILES[@]}"; do
  mkdir -p "$STAGE/$(dirname "$path")"
  cp -R "$path" "$STAGE/$(dirname "$path")/"
done

if [[ -n "$OVERLAY" ]]; then
  if [[ -d "$OVERLAY/files" ]]; then
    cp -R "$OVERLAY/files/." "$STAGE/"
  fi
  if [[ -f "$OVERLAY/manifest.fragment.json" ]]; then
    node scripts/merge-manifest.mjs "$STAGE/manifest.json" "$OVERLAY/manifest.fragment.json" "$STAGE/manifest.json"
  fi
fi

# Every build states what it is: the short name, the tagline, the version and the commit it came from
# go into lib/build.js, and a branded variant's manifest fields are applied here. A rename is a build
# input — the overlay's brand.json — never a search-and-replace through the source.
node scripts/stamp-build.mjs "$STAGE" "${OVERLAY:-}"

# The version must agree in three places: package.json, the staged manifest, and the
# manifest inside the finished archive (checked below).
STAGED=$(node -p "require('$STAGE/manifest.json').version")
if [[ "$STAGED" != "$VERSION" ]]; then
  echo "staged manifest says $STAGED, package.json says $VERSION — refusing to ship" >&2
  exit 1
fi

OUT_DIR="dist"
# The artefact carries the product's name: a zip called jobmatchai-… for a build that says Otomuzo Job
# on every screen is the first confusion a user meets.
SLUG=$(node -e "import('./scripts/brand-slug.mjs').then(m => console.log(m.default(process.argv[1])))" "${OVERLAY:-}" 2>/dev/null || echo jobmatchai)
OUT="$OUT_DIR/$SLUG-$VERSION${LABEL:+-$LABEL}.zip"
mkdir -p "$OUT_DIR"
rm -f "$OUT"
# -X drops extra attributes; -D omits directory entries the store does not need.
(cd "$STAGE" && zip -q -X -D -r "$OLDPWD/$OUT" . -x '.*')

# Prove the archive is what we think: version agreement, then the variant check.
INNER=$(unzip -p "$OUT" manifest.json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).version))')
if [[ "$INNER" != "$VERSION" ]]; then
  echo "manifest inside $OUT says $INNER, package.json says $VERSION — refusing to ship" >&2
  exit 1
fi

VARIANT=$([[ -n "$OVERLAY" ]] && echo contract || echo public)
node scripts/check-variant.mjs "$OUT" "$VARIANT"

COUNT=$(unzip -Z1 "$OUT" | grep -vc '/$' || true)
echo "built $OUT"
echo "  variant  $VARIANT${LABEL:+ ($LABEL)}"
echo "  version  $VERSION (package.json = staged manifest = manifest in zip)"
echo "  files    $COUNT"
echo "  size     $(stat -c%s "$OUT") bytes"
echo "  sha256   $(sha256sum "$OUT" | cut -d' ' -f1)"
