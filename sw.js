// Offline cache. build.js fills in the version and the file list.
const VERSION = 'mostabeen-8f377c841c6f';
const FILES = ["./","index.html","app.html","manifest.webmanifest","icon.svg","vendor/ai/VERSION.json","vendor/ai/ort-wasm.js","vendor/ai/transformers.iife.js","vendor/ai/worker-src.js","vendor/docx.iife.js","vendor/fonts/alexandria-arabic-500-normal.woff2","vendor/fonts/alexandria-arabic-700-normal.woff2","vendor/fonts/alexandria-arabic-800-normal.woff2","vendor/fonts/alexandria-latin-500-normal.woff2","vendor/fonts/alexandria-latin-700-normal.woff2","vendor/fonts/alexandria-latin-800-normal.woff2","vendor/fonts/ibm-plex-mono-latin-400-normal.woff2","vendor/fonts/ibm-plex-mono-latin-500-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-arabic-400-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-arabic-500-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-arabic-600-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-latin-400-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-latin-500-normal.woff2","vendor/fonts/ibm-plex-sans-arabic-latin-600-normal.woff2","vendor/fonts.css","vendor/jszip.min.js","vendor/mammoth.browser.min.js","vendor/ocr/ara.js","vendor/ocr/eng.js","vendor/ocr/worker.js","vendor/pdf.min.js","vendor/pdf.worker.min.js","vendor/pdf.worker.src.js","vendor/pptxgen.bundle.js","vendor/tessdata/ara.traineddata.gz","vendor/tessdata/eng.traineddata.gz","vendor/tesseract-core-lstm.wasm.js","vendor/tesseract-core-simd-lstm.wasm.js","vendor/tesseract.min.js","vendor/tesseract.worker.min.js","vendor/xlsx.full.min.js","vendor/xlsx.src.js","brand/png/icon-16.png","brand/png/icon-180.png","brand/png/icon-192.png","brand/png/icon-32.png","brand/png/icon-48.png","brand/png/icon-512.png","brand/png/icon-maskable-192.png","brand/png/icon-maskable-512.png","brand/favicon.svg","brand/logo-horizontal.svg"];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
