#!/bin/sh
# مشغّل مُستبين المحلي: يقدّم هذا المجلد على http://127.0.0.1 فقط (لا يصل إليه أي جهاز آخر).
# لا يحتاج تثبيتاً إن وُجد Python 3. ويمكنك ببساطة فتح app.html بالنقر المزدوج.
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8765}"
if command -v python3 >/dev/null 2>&1 && python3 -c "import http.server" >/dev/null 2>&1; then PY=python3
elif command -v python >/dev/null 2>&1 && python -c 'import sys; sys.exit(sys.version_info[0] < 3)' 2>/dev/null; then PY=python
else
  echo "لم يُعثر على Python 3 في هذا الجهاز. افتح الملف app.html مباشرة بالنقر المزدوج عليه؛ التطبيق يعمل كاملاً دون خادم."
  exit 1
fi
URL="http://127.0.0.1:$PORT/app.html"
echo "مُستبين يعمل على $URL"
echo "أغلق هذه النافذة (أو اضغط Ctrl+C) لإيقافه."
( sleep 1; if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; elif command -v open >/dev/null 2>&1; then open "$URL"; fi ) >/dev/null 2>&1 &
exec "$PY" -c '
import http.server, socketserver, sys
H = http.server.SimpleHTTPRequestHandler
H.extensions_map.update({".wasm": "application/wasm", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".onnx": "application/octet-stream"})
socketserver.TCPServer.allow_reuse_address = True
with socketserver.ThreadingTCPServer(("127.0.0.1", int(sys.argv[1])), H) as s: s.serve_forever()
' "$PORT"
