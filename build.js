// Builds the pages from src/. Modules in src/modules/*.js are inlined into the app, in file-name order.
// Outputs: app.html, index.html (open anywhere, GitHub Pages) and build/app.fragment.html (body-only, for embedding).
// Usage: node build.js
const fs = require('fs'), path = require('path');
const shell = (body) => {
  // Leading <title>/<meta>/<link> tags belong in <head>: browsers ignore icons placed in <body>.
  const m = body.match(/^(\s*(?:<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>)\s*)+/);
  const head = m ? m[0].trim() + '\n' : '', rest = m ? body.slice(m[0].length) : body;
  return '<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' + head +
    '<style>body{margin:0}[hidden]{display:none!important}img{max-width:100%}</style></head><body>\n' + rest + '</body></html>\n';
};
// Optional: `--only a,b` builds with only the modules whose file names contain a or b, `--out <dir>` writes app.html there instead of the repo root.
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const only = arg('--only'), out = arg('--out');
// The analysis worker parses XLSX off the main thread. A worker made from a Blob cannot load vendor files from file://,
// so the library's source text is also shipped as a plain script that sets window.MB_SRC.xlsx (loaded only on demand).
// The same for the pdf.js worker, so PDF parsing also runs in a real worker from file:// (instead of pdf.js's main-thread fallback).
for (const [lib, dst, key] of [['xlsx.full.min.js', 'xlsx.src.js', 'xlsx'], ['pdf.worker.min.js', 'pdf.worker.src.js', 'pdfw']]){ const L = path.join('vendor', lib), T = path.join('vendor', dst);
  if (fs.existsSync(L)){ const txt = 'window.MB_SRC=window.MB_SRC||{};window.MB_SRC.' + key + '=' + JSON.stringify(fs.readFileSync(L, 'utf8')) + ';\n';
    if (!fs.existsSync(T) || fs.readFileSync(T, 'utf8') !== txt) fs.writeFileSync(T, txt); } }
const dir = path.join('src', 'modules');
const mods = (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort() : []).filter(f => !only || only.split(',').some(o => f.includes(o)));
const code = mods.map(f => `/* ---- module: ${f} ---- */\n` + fs.readFileSync(path.join(dir, f), 'utf8').replace(/<\/script/gi, '<\\/script')).join('\n');
const app = fs.readFileSync('src/app.html', 'utf8').replace('/*__MODULES__*/', () => code);
if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'app.html'), shell(app));
  for (const f of ['vendor', 'manifest.webmanifest', 'icon.svg']) { const t = path.join(out, f); if (!fs.existsSync(t)) fs.symlinkSync(path.resolve(f), t); } console.log(`built ${out}/app.html (${mods.length} modules)`); process.exit(0); }
fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/app.fragment.html', app);
fs.writeFileSync('app.html', shell(app));
fs.writeFileSync('index.html', shell(fs.readFileSync('src/landing.html', 'utf8').replace(/__APP_URL__/g, 'app.html')));
// Offline: precache every file the app needs, versioned by content.
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const assets = ['index.html', 'app.html', 'manifest.webmanifest', 'icon.svg', ...walk('vendor').filter(f => !/LICENSES/.test(f)), ...(fs.existsSync('brand/png') ? walk('brand/png') : []), ...['brand/favicon.svg', 'brand/logo-horizontal.svg'].filter(f => fs.existsSync(f))].map(f => f.split(path.sep).join('/'));
const hash = require('crypto').createHash('sha256'); assets.forEach(f => hash.update(fs.readFileSync(f)));
fs.writeFileSync('sw.js', fs.readFileSync('src/sw.js', 'utf8').replace('__VERSION__', 'mostabeen-' + hash.digest('hex').slice(0, 12)).replace('__FILES__', JSON.stringify(['./', ...assets])));
console.log(`built index.html, app.html, sw.js (${mods.length} modules, ${assets.length} offline files)`);
