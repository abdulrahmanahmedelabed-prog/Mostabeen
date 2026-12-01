// Arabic/mixed OCR benchmark. Regenerate images: node tools/ocr-bench/mkbench.js. Run (after node build.js --only images --out /tmp/mod-pkg):
// node tools/ocr-bench/runbench.js '{"before":{"pre":false,"layout":false,"psm":"3","model":"int"},"after":{}}'
const { chromium } = require('playwright'); const fs = require('fs'); const M = require('../../src/modules/62-images.js');
const variants = JSON.parse(process.argv[2] || '{"baseline":{"pre":false,"layout":false,"psm":"3","model":"int"}}');
const only = process.argv[3] ? process.argv[3].split(',') : null;
const gt = JSON.parse(fs.readFileSync(__dirname + '/truth.json', 'utf8'));
(async () => { const b = await chromium.launch(); const ctx = await b.newContext(); const ext = [];
  await ctx.route('**/*', r => { const u = r.request().url(); if (/^(file|blob|data):/.test(u)) return r.continue(); ext.push(u); r.abort(); });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.env.APP || 'file:///tmp/mod-pkg/app.html'); await p.waitForFunction(() => typeof MB !== 'undefined' && MB.api.image);
  const res = {};
  for (const id of Object.keys(gt).filter(k => !only || only.includes(k))) { const b64 = fs.readFileSync(__dirname + `/${id}.png`).toString('base64'); res[id] = {};
    for (const [vn, opt] of Object.entries(variants)) { const t0 = Date.now();
      const r = await p.evaluate(async ([b64, opt]) => { const u = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); try { return await MB.api.image.ocrBlob(new Blob([u], { type: 'image/png' }), opt); } catch (e) { return { text: '', err: e.message }; } }, [b64, opt]);
      res[id][vn] = { cer: +M.cer(r.text, gt[id]).toFixed(3), ms: Date.now() - t0, steps: r.steps, psm: r.psm, err: r.err, text: r.text }; }
    console.log(id.padEnd(16), Object.entries(res[id]).map(([k, v]) => `${k}=${v.cer}${v.err ? '!' + v.err : ''}`).join('  ')); }
  const vs = Object.keys(variants); console.log('MEAN'.padEnd(16), vs.map(v => `${v}=${(Object.values(res).reduce((s, r) => s + r[v].cer, 0) / Object.keys(res).length).toFixed(3)}`).join('  '));
  fs.writeFileSync(__dirname + '/result-' + vs.join('_') + '.json', JSON.stringify(res, null, 1)); console.log('external', ext.length, 'errors', errs); await b.close(); })();
