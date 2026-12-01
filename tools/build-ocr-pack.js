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
console.log('built', fs.readdirSync(out).map(f => f + ' ' + (fs.statSync(path.join(out, f)).size / 1e6).toFixed(1) + 'MB').join(', '));
