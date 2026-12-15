#!/usr/bin/env bash
# Build the Chrome Web Store upload zip for the current manifest version.
#
# Only runtime files are included. Dev files (tests, scripts, docs, configs,
# node_modules) are excluded. Verifies every file referenced by manifest.json
# exists before zipping, so a missing CodeMirror bundle or content script fails
# loudly instead of shipping a broken package.

set -euo pipefail

cd "$(dirname "$0")/.."

VERSION="$(node -p "require('./manifest.json').version")"
ZIP="markdown-to-servicenow-v${VERSION}.zip"

INCLUDE=(
  manifest.json
  background
  content
  shared
  editor/commands.js
  editor/codemirror.bundle.js
  editor/editor.js
  editor/diagnostics.js
  lib
  popup
  icons
)

# --- verify manifest references resolve -------------------------------------
node - <<'NODE'
const fs = require('fs');
const path = require('path');
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const refs = new Set([manifest.background?.service_worker, manifest.action?.default_popup]);
for (const icon of Object.values({ ...(manifest.icons || {}), ...(manifest.action?.default_icon || {}) })) refs.add(icon);
for (const script of manifest.content_scripts || []) {
  for (const f of [...(script.js || []), ...(script.css || [])]) refs.add(f);
}
for (const war of manifest.web_accessible_resources || []) {
  for (const f of war.resources || []) if (!f.includes('*')) refs.add(f);
}
const missing = [...refs].filter((f) => f && !fs.existsSync(path.join(process.cwd(), f)));
if (missing.length) {
  console.error('Missing manifest-referenced files:\n  ' + missing.join('\n  '));
  process.exit(1);
}
console.log(`manifest.json v${manifest.version}: ${refs.size} referenced files present`);
NODE

# --- build zip ---------------------------------------------------------------
rm -f "$ZIP"
zip -r -q "$ZIP" "${INCLUDE[@]}" -x "*.DS_Store" -x "*/.DS_Store"

# --- verify zip --------------------------------------------------------------
SIZE="$(du -h "$ZIP" | cut -f1)"
echo
echo "Built $ZIP ($SIZE)"
unzip -l "$ZIP" | tail -1

echo
echo "Top-level entries:"
unzip -Z1 "$ZIP" | cut -d/ -f1 | sort -u
