#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIST_DIR="$ROOT_DIR/dist"

rm -rf "$DIST_DIR"
mkdir -p "$DIST_DIR/chrome" "$DIST_DIR/firefox"

FILES=(
  "popup.html"
  "popup.css"
  "popup.js"
  "background.js"
  "pageScripts.js"
  "solver.js"
)

for target in chrome firefox; do
  for f in "${FILES[@]}"; do
    cp "$ROOT_DIR/$f" "$DIST_DIR/$target/$f"
  done
  cp -r "$ROOT_DIR/icons" "$DIST_DIR/$target/icons"
done

python3 - "$ROOT_DIR/manifest.json" "$DIST_DIR/chrome/manifest.json" "$DIST_DIR/firefox/manifest.json" <<'PY'
import json, sys

src_path, chrome_path, firefox_path = sys.argv[1:4]
with open(src_path, "r", encoding="utf-8") as f:
    base = json.load(f)

chrome_manifest = dict(base)
chrome_manifest.pop("browser_specific_settings", None)
chrome_manifest["background"] = {
    "service_worker": "background.js",
    "type": "module",
}

firefox_manifest = dict(base)
firefox_manifest["background"] = {
    "scripts": ["background.js"],
    "type": "module",
}

with open(chrome_path, "w", encoding="utf-8") as f:
    json.dump(chrome_manifest, f, indent=2)
    f.write("\n")

with open(firefox_path, "w", encoding="utf-8") as f:
    json.dump(firefox_manifest, f, indent=2)
    f.write("\n")
PY

VERSION="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$ROOT_DIR/manifest.json")"

# Package each target into its own zip at the repo root.
python3 - "$DIST_DIR" "$ROOT_DIR" "$VERSION" <<'PY'
import os, sys, zipfile

dist_dir, root_dir, version = sys.argv[1:4]
for target in ("chrome", "firefox"):
    src = os.path.join(dist_dir, target)
    out = os.path.join(root_dir, f"pasteUforward-{target}-v{version}.zip")
    if os.path.exists(out):
        os.remove(out)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for dirpath, _, filenames in os.walk(src):
            for name in sorted(filenames):
                full = os.path.join(dirpath, name)
                z.write(full, os.path.relpath(full, src))
    print(f"packaged {os.path.basename(out)}")
PY

echo "Built and packaged dist/chrome and dist/firefox"
