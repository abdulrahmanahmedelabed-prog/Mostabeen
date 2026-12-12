// Runs the benchmark in headless Chromium on file:// with every non-local request blocked.
// Usage: NODE_PATH=<dir with playwright> node tools/bench/run.js <appDir> <dataDir> <label> [scenario,...]
// Scenarios: startup csv100k xlsx100k csv500k xlsx500k pdf300 docx100 folder2000 ocr50 (default: all)
// Prints and writes <dataDir>/result-<label>.json.
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('playwright');
const [appDir, dataDir, label = 'run', only] = process.argv.slice(2);
const want = only ? only.split(',') : ['startup', 'csv100k', 'xlsx100k', 'csv500k', 'xlsx500k', 'pdf300', 'docx100', 'folder2000', 'ocr50'];
const url = 'file://' + path.resolve(appDir, 'app.html');
const INIT = `window.__lt=[];window.__mem=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([e.startTime,e.duration]);}).observe({type:'longtask',buffered:true});}catch(e){}
setInterval(()=>{const m=performance.memory&&performance.memory.usedJSHeapSize;if(m>window.__mem)window.__mem=m;},50);`;
async function fresh(b){ const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }); const ext = [], errs = [];
  await ctx.route('**/*', r => { const u = r.request().url(); if (/^(file:|data:|blob:|http:\/\/localhost)/.test(u)) return r.continue(); ext.push(u); return r.abort(); });
  await ctx.addInitScript(INIT); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(url); await p.waitForFunction(() => document.querySelector('#tabs button')); return { ctx, p, ext, errs }; }
const lt = (arr, from) => { const xs = arr.filter(x => x[0] >= from).map(x => x[1]); return { n: xs.length, max: Math.round(Math.max(0, ...xs)), over100: xs.filter(x => x > 100).length, total: Math.round(xs.reduce((a, b) => a + b, 0)) }; };
async function tabs(p){ // click every tab of the current view and time its first render
  const ids = await p.$$eval('#tabs button', bs => bs.map(b => b.id)), out = {};
  for (const id of ids){ const t = await p.evaluate(async id => { const t0 = performance.now(); document.getElementById(id).click(); await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); return performance.now() - t0; }, id); out[id.replace(/^tab-/, '')] = Math.round(t); }
  return out; }
async function table(b, file, n){ const { ctx, p, ext, errs } = await fresh(b);
  const t0 = await p.evaluate(() => { window.__t0 = performance.now(); window.__mem = 0; return window.__t0; });
  await p.setInputFiles('#file', path.join(dataDir, file));
  await p.waitForFunction(n => S.n === n && document.querySelector('#p-sum:not([hidden]) .sheet, #p-overview-t:not([hidden]) .sheet, #panels section:not([hidden]) .sheet'), n, { timeout: 600000, polling: 20 });
  const first = await p.evaluate(() => performance.now() - window.__t0);
  await p.waitForFunction(() => !(typeof MB !== 'undefined' && MB.pending) && A && A.ins && A.scan, null, { timeout: 600000, polling: 20 });
  const full = await p.evaluate(() => performance.now() - window.__t0);
  // long tasks are counted until 3 s after the results, so deferred work (sections computed after the load) is included
  await p.waitForTimeout(3000); const r = await p.evaluate(t0 => ({ lt: window.__lt, mem: window.__mem }), t0); const tt = await tabs(p);
  const sig = await p.evaluate(() => JSON.stringify({ n: S.n, types: S.cols.map(c => c.type), q: A.q && { miss: A.q.miss, dup: A.q.dup, straight: A.q.straight, full: A.q.full }, scan: A.scan.slice(0, 5).map(x => [x.a, x.b, x.p]), alpha: A.rel && A.rel.alpha, nps: A.nps && A.nps.score }));
  await ctx.close(); return { first: Math.round(first), full: Math.round(full), longTasks: lt(r.lt, t0), peakHeapMB: Math.round(r.mem / 1048576), tabs: tt, ext: ext.length, errors: errs.slice(0, 5), sig }; }
async function doc(b, file){ const { ctx, p, ext, errs } = await fresh(b); const t0 = await p.evaluate(() => (window.__t0 = performance.now(), window.__mem = 0, window.__t0));
  await p.setInputFiles('#file', path.join(dataDir, file));
  await p.waitForFunction(f => S.mode === 'doc' && D && D.name === f && DA && document.querySelector('#panels section:not([hidden]) .sheet'), file, { timeout: 600000, polling: 20 });
  const full = await p.evaluate(() => performance.now() - window.__t0); await p.waitForTimeout(3000); const r = await p.evaluate(() => ({ lt: window.__lt, mem: window.__mem, words: DA.words, blocks: D.blocks.length }));
  const tt = await tabs(p); await ctx.close(); return { full: Math.round(full), longTasks: lt(r.lt, t0), peakHeapMB: Math.round(r.mem / 1048576), words: r.words, blocks: r.blocks, tabs: tt, ext: ext.length, errors: errs.slice(0, 5) }; }
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name === 'done' ? [] : [path.join(d, e.name)]);
async function folder(b){ const { ctx, p, ext, errs } = await fresh(b); const files = walk(path.join(dataDir, 'folder-2000'));
  const t0 = await p.evaluate(() => (window.__t0 = performance.now(), window.__mem = 0, window.__t0));
  await p.setInputFiles('#file', files);
  await p.waitForFunction(() => S.mode === 'corpus' && !document.querySelector('#corpus-cancel') && document.querySelector('#panels section:not([hidden]) .sheet'), null, { timeout: 1800000, polling: 50 });
  const full = await p.evaluate(() => performance.now() - window.__t0); await p.waitForTimeout(3000); const r = await p.evaluate(() => ({ lt: window.__lt, mem: window.__mem }));
  const tt = await tabs(p); await ctx.close(); return { files: files.length, full: Math.round(full), longTasks: lt(r.lt, t0), peakHeapMB: Math.round(r.mem / 1048576), tabs: tt, ext: ext.length, errors: errs.slice(0, 5) }; }
async function ocr(b){ const { ctx, p, ext, errs } = await fresh(b); const dir = path.join(dataDir, 'ocr-50'), files = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort().map(f => path.join(dir, f));
  await p.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.id = 'benchin'; i.hidden = true; document.body.appendChild(i); });
  await p.setInputFiles('#benchin', files);
  const r = await p.evaluate(async () => { const fs = [...document.getElementById('benchin').files], t0 = performance.now(); window.__mem = 0;
    const res = await (MB.api.image.analyzeMany ? MB.api.image.analyzeMany(fs, { ocr: true }) : (async () => { const o = []; for (const f of fs) o.push(await MB.api.image.analyze(f, { name: f.name, ocr: true })); return o; })());
    return { ms: performance.now() - t0, conf: res.map(x => x.ocr ? Math.round(x.ocr.confidence) : null), passes: res.map(x => x.ocr && x.ocr.passes), err: res.filter(x => !x.ocr).length, mem: window.__mem }; });
  await ctx.close(); return { images: files.length, full: Math.round(r.ms), meanConf: Math.round(r.conf.reduce((a, b) => a + (b || 0), 0) / r.conf.length), passes: r.passes.reduce((a, b) => a + (b || 0), 0), failed: r.err, peakHeapMB: Math.round(r.mem / 1048576), ext: ext.length, errors: errs.slice(0, 5) }; }
async function startup(b){ const o = []; for (let i = 0; i < 5; i++){ const ctx = await b.newContext(); await ctx.route('**/*', r => /^(file:|data:|blob:)/.test(r.request().url()) ? r.continue() : r.abort()); const p = await ctx.newPage(); const t = Date.now(); await p.goto(url); await p.waitForFunction(() => document.querySelector('#tabs button') && document.querySelector('#panels section:not([hidden]) .sheet'));
    const m = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, ui: performance.now(), scripts: performance.getEntriesByType('resource').filter(r => r.initiatorType === 'script').map(r => r.name.split('/').pop()) }; }); o.push(m); await ctx.close(); }
  const med = k => Math.round(o.map(x => x[k]).sort((a, b) => a - b)[2]); return { dcl: med('dcl'), load: med('load'), interactive: med('ui'), scripts: o[0].scripts }; }
(async () => { const b = await chromium.launch({ args: ['--enable-precise-memory-info'] }); const res = { label, date: new Date().toISOString(), machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), os: os.type() + ' ' + os.release(), chromium: b.version() } };
  const S = { startup: () => startup(b), csv100k: () => table(b, 'survey-100k.csv', 100000), xlsx100k: () => table(b, 'survey-100k.xlsx', 100000), csv500k: () => table(b, 'survey-500k.csv', 500000), xlsx500k: () => table(b, 'survey-500k.xlsx', 500000),
    pdf300: () => doc(b, 'doc-300p.pdf'), docx100: () => doc(b, 'doc-100p.docx'), folder2000: () => folder(b), ocr50: () => ocr(b) };
  for (const k of want){ try { res[k] = await S[k](); } catch (e) { res[k] = { error: String(e).slice(0, 300) }; } console.log(k, JSON.stringify(res[k])); }
  fs.writeFileSync(path.join(dataDir, `result-${label}.json`), JSON.stringify(res, null, 1)); await b.close(); })();
