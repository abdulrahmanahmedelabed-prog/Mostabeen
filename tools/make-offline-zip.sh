#!/bin/sh
# Builds mostabeen-offline.zip from an already-built repository (run `node build.js` first).
# Usage: sh tools/make-offline-zip.sh [output.zip]   (run from the repository root)
set -e
OUT="${1:-mostabeen-offline.zip}"
case "$OUT" in /*) ;; *) OUT="$(pwd)/$OUT" ;; esac
node tools/build-ocr-pack.js
STAGE="$(mktemp -d)/mostabeen"
mkdir -p "$STAGE/tools"
cp -r index.html app.html manifest.webmanifest icon.svg vendor brand start-windows.bat start-mac.command start-linux.sh "$STAGE/"
cp tools/serve.ps1 "$STAGE/tools/"
cp tools/README-OFFLINE.txt "$STAGE/README-OFFLINE.txt"
chmod +x "$STAGE/start-mac.command" "$STAGE/start-linux.sh"
rm -f "$OUT"
(cd "$STAGE/.." && zip -qr -X "$OUT" mostabeen)
rm -rf "$(dirname "$STAGE")"
echo "built $OUT ($(du -h "$OUT" | cut -f1))"
