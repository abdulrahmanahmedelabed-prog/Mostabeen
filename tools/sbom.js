// Writes docs/SBOM.json: every third-party file shipped in vendor/ with its package, version, licence file and SHA-256.
// Usage: node tools/sbom.js
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const PKG = {
  'xlsx.full.min.js': ['xlsx (SheetJS)', '0.18.5', 'xlsx.txt'],
  'mammoth.browser.min.js': ['mammoth', '1.6.0', 'mammoth.txt'],
  'pdf.min.js': ['pdfjs-dist', '3.11.174', 'pdfjs-dist.txt'], 'pdf.worker.min.js': ['pdfjs-dist', '3.11.174', 'pdfjs-dist.txt'],
  'jszip.min.js': ['jszip', '3.10.1', 'jszip.txt'], 'docx.iife.js': ['docx', '8.5.0', 'docx.txt'],
  'pptxgen.bundle.js': ['pptxgenjs', '3.12.0', 'pptxgenjs.txt'],
  'tesseract.min.js': ['tesseract.js', '5.1.1', 'tesseract.js.txt'], 'tesseract.worker.min.js': ['tesseract.js', '5.1.1', 'tesseract.js.txt'],
  'tesseract-core-simd-lstm.wasm.js': ['tesseract.js-core', '5.1.1', 'tesseract.js-core.txt'], 'tesseract-core-lstm.wasm.js': ['tesseract.js-core', '5.1.1', 'tesseract.js-core.txt'],
};
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk('vendor').filter(f => !f.includes('LICENSES')).sort().map(f => {
  const b = path.basename(f);
  const p = PKG[b] || (f.includes('fonts') ? ['@fontsource (IBM Plex Sans Arabic, Alexandria, IBM Plex Mono)', '5.3.0', 'fontsource']
    : f.includes('tessdata') ? ['tessdata_best (via @tesseract.js-data)', '4.0.0', 'tessdata.txt'] : ['see vendor/LICENSES', '', '']);
  return { file: f.split(path.sep).join('/'), package: p[0], version: p[1], licence: p[2], bytes: fs.statSync(f).size,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') };
});
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/SBOM.json', JSON.stringify({ generated: 'node tools/sbom.js', components: files }, null, 1) + '\n');
console.log(`docs/SBOM.json: ${files.length} files`);
