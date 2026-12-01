// Builds vendor/ocr/*.js: the Tesseract worker + core and the Arabic/English language data wrapped as plain
// <script> files, so OCR works when the app is opened from a file (file://) with no network and no server.
// Chromium blocks workers, importScripts and fetch for file:// URLs; scripts added with <script src> still load.
// The app creates the worker from a Blob URL that already contains the core, and passes the language data
// as bytes ({code, data}) with cacheMethod 'none', so nothing is fetched. Usage: node tools/build-ocr-pack.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), v = f => path.join(root, 'vendor', f), out = v('ocr');
fs.mkdirSync(out, { recursive: true });
const wrap = (key, value) => `(window.MB_OCR=window.MB_OCR||{})[${JSON.stringify(key)}]=${value};\n`;
// Non-SIMD LSTM core: runs on every CPU with WebAssembly (the SIMD build is faster but fails on older CPUs).
const core = fs.readFileSync(v('tesseract-core-lstm.wasm.js'), 'utf8'), worker = fs.readFileSync(v('tesseract.worker.min.js'), 'utf8');
fs.writeFileSync(path.join(out, 'worker.js'), wrap('worker', JSON.stringify(core + '\n;\n' + worker)));
for (const l of ['ara', 'eng']) fs.writeFileSync(path.join(out, l + '.js'), wrap(l, JSON.stringify(fs.readFileSync(v(`tessdata/${l}.traineddata.gz`)).toString('base64'))));
// Higher-accuracy Arabic model (tessdata_best, float, ~12.6 MB): taken from --ara-best <file> or downloaded once at
// build time (pinned by SHA-256) — only with --with-best or --ara-best. Benchmarked: not more accurate than best_int, so off by default.
const ARA_BEST = { url: 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/ara.traineddata', sha256: 'ab9d157d8e38ca00e7e39c7d5363a5239e053f5b0dbdb3167dde9d8124335896' };
async function best(){ const i = process.argv.indexOf('--ara-best'); if (i < 0 && !process.argv.includes('--with-best')) return; let buf;
  if (i > 0) buf = fs.readFileSync(process.argv[i + 1]); else { const r = await fetch(ARA_BEST.url); if (!r.ok) throw new Error('download failed ' + r.status); buf = Buffer.from(await r.arrayBuffer()); }
  const h = require('crypto').createHash('sha256').update(buf).digest('hex'); if (h !== ARA_BEST.sha256) throw new Error('ara-best checksum mismatch ' + h);
  fs.writeFileSync(path.join(out, 'ara-best.js'), wrap('ara-best', JSON.stringify(require('zlib').gzipSync(buf, { level: 9 }).toString('base64')))); }
best().then(() => console.log('built', fs.readdirSync(out).map(f => f + ' ' + (fs.statSync(path.join(out, f)).size / 1e6).toFixed(1) + 'MB').join(', ')), e => { console.error(e.message); process.exit(1); });
