// Builds the offline AI model packs (for computers that never had internet).
//   node tools/build-model-pack.js light|full [--out dist] [--cache dir] [--no-zip]
// Downloads the files listed in src/modules/70-ai.js (CATALOG/PACKS) from huggingface.co into
//   <out>/<tier>/ai-models/<owner>/<model>/<file>   (the layout transformers.js and the app expect)
// plus ai-models/index.js (window.MB_AI_PACK = {...}, loadable by a script tag from file://), MODELS.txt (licences), and zips it
// as <out>/mostabeen-ai-<tier>.zip (stored, zip64). The user unzips it next to app.html so a folder "ai-models" sits beside it.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
global.addModule = () => {};
const AI = require('../src/modules/70-ai.js');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const tier = process.argv[2];
if (!AI.PACKS[tier]) { console.error('usage: node tools/build-model-pack.js light|full [--out dist] [--cache dir] [--no-zip]'); process.exit(2); }
const out = path.resolve(arg('--out', 'dist')), cache = arg('--cache', null);
const root = path.join(out, tier), kinds = AI.PACKS[tier], files = AI.packFiles(kinds), sizes = {};
for (const x of files) {
  const dst = path.join(root, x.path); fs.mkdirSync(path.dirname(dst), { recursive: true });
  const local = cache && path.join(cache, x.model, x.file);
  if (local && fs.existsSync(local) && fs.statSync(local).size) { fs.rmSync(dst, { force: true }); try { fs.linkSync(local, dst); } catch (e) { fs.copyFileSync(local, dst); } }
  else if (!fs.existsSync(dst) || !fs.statSync(dst).size) { console.log('download', x.model + '/' + x.file);
    execFileSync('curl', ['-sSL', '--fail', '--retry', '5', '--retry-delay', '5', '-o', dst, `https://huggingface.co/${x.model}/resolve/main/${x.file}`], { stdio: 'inherit' }); }
  sizes[x.model + '/' + x.file] = fs.statSync(dst).size;
}
const idx = AI.packIndex(kinds, sizes, tier);
fs.writeFileSync(path.join(root, AI.PACK_ROOT, 'index.js'), `window.MB_AI_PACK=${JSON.stringify(idx)};\n`);
fs.writeFileSync(path.join(root, AI.PACK_ROOT, 'MODELS.txt'), 'نماذج مستبين للذكاء المحلي — Mostabeen offline AI models\nضع هذا المجلد ai-models بجوار app.html، ثم اضغط «حمّل مجلد النماذج» في تبويب الذكاء الاصطناعي.\n\n' +
  kinds.map(k => `${AI.CATALOG[k].ar}\n  ${AI.CATALOG[k].id} (${AI.CATALOG[k].dtype}) — licence: ${AI.CATALOG[k].licence}\n  https://huggingface.co/${AI.CATALOG[k].id}`).join('\n\n') + '\n');
const total = Object.values(sizes).reduce((a, b) => a + b, 0);
console.log(`${tier}: ${files.length} files, ${(total / 1e6).toFixed(1)} MB in ${root}`);
if (!process.argv.includes('--no-zip')) {
  const zip = path.join(out, `mostabeen-ai-${tier}.zip`); fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-0', '-q', '-r', zip, AI.PACK_ROOT], { cwd: root, stdio: 'inherit' });
  const z = fs.statSync(zip).size; console.log('zip', zip, (z / 1e6).toFixed(1), 'MB');
  if (z >= 2 * 1024 ** 3) { console.error('zip exceeds the 2 GiB GitHub release asset limit'); process.exit(1); }
}
