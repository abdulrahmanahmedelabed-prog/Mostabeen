// Copies the built web app into apps/www for both native shells. Run from the repository root after
//   node tools/build-ai-runtime.js <dir> && node tools/build-ocr-pack.js && node build.js
// app.html is the start page (also copied as index.html for Capacitor, whose start page is index.html);
// the public landing page is kept as landing.html. Nothing in www/ loads from the network.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(__dirname, 'www'));
for (const f of ['app.html', 'index.html', 'vendor/ocr/ara.js', 'vendor/ai/transformers.iife.js']) if (!fs.existsSync(path.join(root, f))) { console.error('missing ' + f + ' — build the web app first'); process.exit(1); }
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const appSrc = process.env.MOSTABEEN_APP_HTML || path.join(root, 'app.html'); // override for isolated local builds
fs.copyFileSync(appSrc, path.join(out, 'app.html'));
fs.copyFileSync(appSrc, path.join(out, 'index.html'));
fs.copyFileSync(path.join(root, 'index.html'), path.join(out, 'landing.html'));
for (const f of ['icon.svg', 'manifest.webmanifest']) fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
if (fs.existsSync(path.join(root, 'brand'))) fs.cpSync(path.join(root, 'brand'), path.join(out, 'brand'), { recursive: true });
// No service worker in the apps: the files are already local and a stale cache would outlive an app update.
const app = fs.readFileSync(path.join(out, 'app.html'), 'utf8');
if (/<script[^>]+src=["']https?:/i.test(app) || /<link[^>]+href=["']https?:/i.test(app)) { console.error('app.html references a remote script or stylesheet'); process.exit(1); }
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const files = walk(out), bytes = files.reduce((a, f) => a + fs.statSync(f).size, 0);
console.log(`staged ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB in ${out}`);
