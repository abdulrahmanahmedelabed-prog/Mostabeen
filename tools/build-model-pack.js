// Builds the offline AI model packs (for computers that never had internet).
//   node tools/build-model-pack.js light|full|mobile|mobile-llm [--out dist] [--cache dir] [--no-zip]
//   node tools/build-model-pack.js vision [--out dist] [--cache dir] [--no-zip]   (models of 71-vision.js; writes ai-models/index-vision.js)
//   node tools/build-model-pack.js native|native-small|native-arabic|native-test [--out dist] [--cache dir]
//     Desktop packs (GGUF for llama.cpp): downloads the GGUF files from NATIVE in 70-ai.js and re-splits them with
//     tools/gguf-split.js into <out>/<tier>/ai-models/<name>-0000k-of-0000N.gguf (each part < 2 GiB, llama.cpp's own split
//     format, loaded directly by the desktop app: no joining needed), plus MODELS-<tier>.txt with the licences.
// Downloads the files listed in src/modules/70-ai.js (CATALOG/PACKS) from huggingface.co into
//   <out>/<tier>/ai-models/<owner>/<model>/<file>   (the layout transformers.js and the app expect)
// plus ai-models/index.js (window.MB_AI_PACK = {...}, loadable by a script tag from file://), MODELS.txt (licences), and zips it
// as <out>/mostabeen-ai-<tier>.zip (stored, zip64). The user unzips it next to app.html so a folder "ai-models" sits beside it.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
global.addModule = () => {};
const AI = require('../src/modules/70-ai.js');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const tier = process.argv[2];
if (AI.NATIVE_PACKS[tier]) { nativePack(tier); process.exit(0); }
if (tier === 'vision') { visionPack(); process.exit(0); }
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

function nativePack(tier){
  const { split } = require('./gguf-split.js');
  const out = path.resolve(arg('--out', 'dist')), cache = arg('--cache', null), dir = path.join(out, tier, AI.PACK_ROOT), src = path.join(out, tier, 'src');
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(src, { recursive: true });
  const notes = [];
  for (const key of AI.NATIVE_PACKS[tier]) {
    const c = AI.NATIVE[key]; if (c.noRedistribute || !c.out) { console.error(key + ': licence does not allow redistribution; skipped'); continue; }
    const ins = c.src.map(f => { const local = cache && path.join(cache, f), dst = path.join(src, f);
      if (local && fs.existsSync(local) && fs.statSync(local).size) return local;
      if (!fs.existsSync(dst) || !fs.statSync(dst).size) { console.log('download', c.repo + '/' + f);
        execFileSync('curl', ['-sSL', '--fail', '--retry', '5', '--retry-delay', '5', '-o', dst, `https://huggingface.co/${c.repo}/resolve/main/${f}`], { stdio: 'inherit' }); }
      return dst; });
    const parts = split(ins, path.join(dir, c.out), 1.9e9);
    parts.forEach(p => { console.log(path.basename(p.file), (p.bytes / 1e9).toFixed(2), 'GB'); if (p.bytes >= 2 * 1024 ** 3) { console.error('part exceeds 2 GiB'); process.exit(1); } });
    if (!cache) c.src.forEach(f => fs.rmSync(path.join(src, f), { force: true }));
    notes.push(`${c.ar}\n  ${c.repo} (Q4_K_M) — licence: ${c.licence}\n  https://huggingface.co/${c.repo}\n  files: ${parts.map(p => path.basename(p.file)).join(', ')}`);
  }
  fs.rmSync(src, { recursive: true, force: true });
  fs.writeFileSync(path.join(dir, `MODELS-${tier}.txt`), 'نماذج مستبين لتطبيق سطح المكتب (GGUF) — Mostabeen desktop AI models\n' +
    'نزّل كل الأجزاء ‎-0000k-of-0000N.gguf‎ وضعها معاً في مجلد ai-models بجوار البرنامج (Mostabeen.exe) أو في أي مجلد ثم اختره من قائمة ملف ← مجلد نماذج الذكاء الاصطناعي.\n' +
    'لا حاجة لدمج الأجزاء: يقرؤها المحرك مباشرة. Put all parts in one folder; no joining is needed (llama.cpp split format).\n\n' + notes.join('\n\n') + '\n');
}

function visionPack(){
  const V = require('../src/modules/71-vision.js'), kinds = V.VPACKS.vision, files = V.visionPackFiles(kinds);
  const out = path.resolve(arg('--out', 'dist')), cache = arg('--cache', null), root = path.join(out, 'vision'), sizes = {};
  for (const x of files) {
    const dst = path.join(root, x.path); fs.mkdirSync(path.dirname(dst), { recursive: true });
    const local = cache && path.join(cache, x.model, x.file);
    if (local && fs.existsSync(local) && fs.statSync(local).size) { fs.rmSync(dst, { force: true }); try { fs.linkSync(local, dst); } catch (e) { fs.copyFileSync(local, dst); } }
    else if (!fs.existsSync(dst) || !fs.statSync(dst).size) { console.log('download', x.model + '/' + x.file);
      execFileSync('curl', ['-sSL', '--fail', '--retry', '5', '--retry-delay', '5', '-o', dst, `https://huggingface.co/${x.model}/resolve/main/${x.file}`], { stdio: 'inherit' }); }
    sizes[x.model + '/' + x.file] = fs.statSync(dst).size;
  }
  const models = {}; kinds.forEach(k => { const c = V.VCATALOG[k]; models[k] = { id: c.id, dtype: c.dtype, files: Object.fromEntries(files.filter(f => f.kind === k).map(f => [f.file, sizes[f.model + '/' + f.file] || 0])) }; });
  // A separate index so unzipping next to the light/full packs never overwrites ai-models/index.js.
  fs.writeFileSync(path.join(root, V.PACK_ROOT, 'index-vision.js'), `window.MB_AI_PACK_VISION=${JSON.stringify({ format: 'mostabeen-ai-pack/1', tier: 'vision', models })};\n`);
  fs.writeFileSync(path.join(root, V.PACK_ROOT, 'MODELS-vision.txt'), 'نماذج الرؤية لمستبين — Mostabeen offline vision models\nفك الملف بجوار app.html ليُضاف إلى مجلد ai-models.\n\n' +
    kinds.map(k => { const c = V.VCATALOG[k]; return `${c.ar || k}\n  ${c.id} (${c.dtype}) — licence: ${c.licence || 'see model card'}\n  https://huggingface.co/${c.id}`; }).join('\n\n') + '\n');
  const total = Object.values(sizes).reduce((a, b) => a + b, 0); console.log(`vision: ${files.length} files, ${(total / 1e6).toFixed(1)} MB`);
  if (!process.argv.includes('--no-zip')) { const zip = path.join(out, 'mostabeen-ai-vision.zip'); fs.rmSync(zip, { force: true });
    execFileSync('zip', ['-0', '-q', '-r', zip, V.PACK_ROOT], { cwd: root, stdio: 'inherit' }); if (fs.statSync(zip).size >= 2 * 1024 ** 3) { console.error('zip exceeds 2 GiB'); process.exit(1); } }
}
