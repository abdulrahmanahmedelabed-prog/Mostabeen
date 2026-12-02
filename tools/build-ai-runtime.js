// Rebuilds vendor/ai/ (the offline AI runtime) from pinned npm packages.
//   vendor/ai/transformers.iife.js  @huggingface/transformers (browser bundle incl. onnxruntime-web) as a classic script, global `Transformers`
//   vendor/ai/ort-wasm.js           onnxruntime-web's WASM binary, gzip + base64, as window.MB_AI_WASM (a classic script works on file://)
// Usage: node tools/build-ai-runtime.js [workDir]   (needs network for npm install; run once by a maintainer, not by users)
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');
const MIT_ORT = `onnxruntime-web (https://github.com/microsoft/onnxruntime) — MIT License\n\nCopyright (c) Microsoft Corporation\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.\n`;
const TRANSFORMERS = '4.3.2', ESBUILD = '0.24.2';
const work = path.resolve(process.argv[2] || path.join(require('os').tmpdir(), 'mostabeen-ai-runtime'));
const out = path.join(__dirname, '..', 'vendor', 'ai');
fs.mkdirSync(work, { recursive: true }); fs.mkdirSync(out, { recursive: true });
if (!fs.existsSync(path.join(work, 'package.json'))) fs.writeFileSync(path.join(work, 'package.json'), '{"private":true}');
execFileSync('npm', ['install', '--no-audit', '--no-fund', `@huggingface/transformers@${TRANSFORMERS}`, `esbuild@${ESBUILD}`], { cwd: work, stdio: 'inherit' });
const nm = path.join(work, 'node_modules');
execFileSync(path.join(nm, '.bin', 'esbuild'), [path.join(nm, '@huggingface/transformers/dist/transformers.js'), '--bundle', '--format=iife', '--global-name=Transformers', '--minify', '--log-level=error', '--outfile=' + path.join(out, 'transformers.iife.js')], { stdio: 'inherit' });
// The browser bundle embeds the "asyncify" glue of onnxruntime-web; it needs exactly this binary (serves WASM and WebGPU).
const ortDir = fs.existsSync(path.join(nm, '@huggingface/transformers/node_modules/onnxruntime-web')) ? path.join(nm, '@huggingface/transformers/node_modules/onnxruntime-web') : path.join(nm, 'onnxruntime-web');
const ortVer = require(path.join(ortDir, 'package.json')).version;
const wasm = fs.readFileSync(path.join(ortDir, 'dist', 'ort-wasm-simd-threaded.asyncify.wasm'));
const gz = zlib.gzipSync(wasm, { level: 9 });
fs.writeFileSync(path.join(out, 'ort-wasm.js'), `/* onnxruntime-web ${ortVer} ort-wasm-simd-threaded.asyncify.wasm (MIT, see vendor/LICENSES/onnxruntime-web.txt), gzip+base64 so it loads from file:// with a script tag */\nwindow.MB_AI_WASM={version:${JSON.stringify(ortVer)},bytes:${wasm.length},gz:${JSON.stringify(gz.toString('base64'))}};\n`);
// worker-src.js: both files above as ONE string, so the page can start a Worker from a Blob on file:// (no fetch, no module worker).
const workerSrc = fs.readFileSync(path.join(out, 'ort-wasm.js'), 'utf8') + '\n;' + fs.readFileSync(path.join(out, 'transformers.iife.js'), 'utf8') + '\n;self.Transformers=Transformers;\n';
fs.writeFileSync(path.join(out, 'worker-src.js'), `/* @huggingface/transformers ${TRANSFORMERS} + onnxruntime-web ${ortVer} WASM (MIT / Apache-2.0), as a string for a Blob Worker */\nwindow.MB_AI_WORKER_SRC=${JSON.stringify(workerSrc)};\n`);
fs.writeFileSync(path.join(out, 'VERSION.json'), JSON.stringify({ transformers: TRANSFORMERS, onnxruntimeWeb: ortVer, wasmBytes: wasm.length, wasmGzBytes: gz.length }, null, 1) + '\n');
fs.copyFileSync(path.join(nm, '@huggingface/transformers/LICENSE'), path.join(__dirname, '..', 'vendor', 'LICENSES', 'transformers.js.txt'));
const ortLic = ['LICENSE', 'LICENSE.txt'].map(f => path.join(ortDir, f)).find(fs.existsSync);
fs.writeFileSync(path.join(__dirname, '..', 'vendor', 'LICENSES', 'onnxruntime-web.txt'), ortLic ? fs.readFileSync(ortLic, 'utf8') : MIT_ORT);
console.log('vendor/ai rebuilt:', fs.readdirSync(out).map(f => f + ' ' + fs.statSync(path.join(out, f)).size).join(', '));
