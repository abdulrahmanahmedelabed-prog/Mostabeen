// Performance rewrites must give exactly the same results as the straightforward code they replace.
// Also: the core part of app.html must evaluate inside the analysis worker (no DOM access at load),
// and a .docx that mammoth cannot read is still read as a document (word/document.xml fallback).
const { ok, done } = require('./helpers');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.html'), 'utf8');
let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

// 1. ranks: counting / typed-array paths == the original sort
for (const [n, k] of [[50, 3], [500, 5], [5000, 11], [3000, 1e9], [70, 300]]){
  const a = Array.from({ length: n }, () => k > 1e6 ? rnd() * 100 - 50 : Math.floor(rnd() * k));
  ok(`rank n=${n} k=${k}`, JSON.stringify(ST.rank(a)) === JSON.stringify(ST.rank0(a)));
  const g = [a.slice(0, n / 2), a.slice(n / 2)]; ok(`kw n=${n}`, Number.isFinite(ST.kw(g).H) || k === 1);
}
// 2. the core in a worker-like sandbox (same stub as the Blob worker)
const body = src.slice(src.indexOf('<script>\ndocument.documentElement') + 9), core = body.slice(0, body.indexOf('/*__CORE_END__*/'));
const stub = core.match(/const WSTUB="(.*?)";\n/)[1].replace(/\\n$/, '');
const ctx = { performance, console, URL, setTimeout, clearTimeout, navigator: { hardwareConcurrency: 4 } }; ctx.self = ctx; vm.createContext(ctx);
let loaded = true; try { vm.runInContext(stub + core + '\n;globalThis.__x={S,get A(){return A},tableCols,analyzeCore,parseCSV,MB,alphaDel,ST,AR_NORM,AR_NORM0,toNum,toNum0,readDocxXml};', ctx); } catch (e) { loaded = false; console.error(e); }
ok('core evaluates under the worker stub', loaded);
const X = ctx.__x;
// 3. parseCSV fast path == the character loop (original implementation)
function parseRef(text){ text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n'); const cnt = { '\t': 0, ';': 0, ',': 0 }; for (let i = 0, q = false; i < text.length; i++){ const ch = text[i]; if (ch === '"') q = !q; else if (!q){ if (ch === '\n') break; if (ch in cnt) cnt[ch]++; } }
  const delim = ['\t', ';', ','].sort((a, b) => cnt[b] - cnt[a])[0]; const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++){ const ch = text[i]; if (q){ if (ch === '"'){ if (text[i + 1] === '"'){ cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"' && cur === '') q = true; else if (ch === delim){ row.push(cur); cur = ''; } else if (ch === '\n'){ row.push(cur); rows.push(row); row = []; cur = ''; } else cur += ch; }
  if (cur !== '' || row.length){ row.push(cur); rows.push(row); } return rows; }
let bad = 0; for (let k = 0; k < 30000; k++){ let s = ''; const L = rnd() * 16 | 0; for (let i = 0; i < L; i++) s += 'ab",\n;\t\r'[rnd() * 8 | 0]; if (JSON.stringify(X.parseCSV(s)) !== JSON.stringify(parseRef(s))) bad++; }
ok('parseCSV fuzz identical', bad === 0);
// 4. alpha if item deleted == ST.alpha on the reduced matrix
const M = Array.from({ length: 300 }, () => Array.from({ length: 6 }, () => 1 + Math.floor(rnd() * 5)));
const cv = [0, 1, 2, 3, 4, 5].map(j => X.ST.vari(M.map(r => r[j])));
for (let j = 0; j < 6; j++) ok('alphaDel ' + j, X.alphaDel(M, j, cv) === X.ST.alpha(M.map(r => r.filter((_, k) => k !== j))));
// 5. memoised string helpers == the plain ones
for (const v of ['أحمد', 'موافق بشدة', 'user1@example.com', 'ABC', ' x ', '١٢٣', '12,5', '1,234', '-3', 'Na', '٣٫٥']){ ok('AR_NORM ' + v, X.AR_NORM(v) === X.AR_NORM0(v) && X.AR_NORM(v) === X.AR_NORM(v)); ok('toNum ' + v, Object.is(X.toNum(v), X.toNum0(v))); }
// 6. table analysis is deterministic in the sandbox (sanity for the worker path)
X.MB.quiet = true; const rows = [['g', 'q1', 'q2', 'q3', 'q4', 'q5', 'n']].concat(Array.from({ length: 200 }, (_, i) => [i % 2 ? 'a' : 'b', ...[1, 2, 3, 4, 5].map(() => String(1 + Math.floor(rnd() * 5))), String(Math.floor(rnd() * 11))]));
X.tableCols(rows, 't.csv', false); X.analyzeCore(); const s1 = JSON.stringify(X.A.scan); X.tableCols(rows, 't.csv', false); X.analyzeCore();
ok('analysis repeatable', s1 === JSON.stringify(X.A.scan) && X.A.scan.length > 0);
// 6b. integrity near-duplicate clusters: coded fast path == plain joins
{ const I = require('../src/modules/63-integrity.js');
  for (const [n, k, vals] of [[400, 10, 3], [2000, 12, 2], [300, 10, 5]]){ const V = Array.from({ length: n }, () => rnd() < .05 ? null : Array.from({ length: k }, () => rnd() < .1 ? '' : String(1 + Math.floor(rnd() * vals))));
    for (let i = 0; i < 20; i++){ const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n); if (V[a]) { V[b] = V[a].slice(); if (rnd() < .5) V[b][0] = 'x'; } }
    ok(`nearDup n=${n}`, JSON.stringify(I.nearDupClusters(V)) === JSON.stringify(I.nearDupPlain(V))); } }
// 6c. corpus TextRank with integer word ids == the Set-based original
{ const Cm = require('../src/modules/60-corpus.js');
  function textRankRef(tokLists, d = 0.85, tol = 1e-8, maxIt = 200){ const n = tokLists.length, sets = tokLists.map(t => new Set(t)), W = Array.from({ length: n }, () => new Map()), out = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++){ const a = sets[i], b = sets[j]; if (!a.size || !b.size) continue; const den = Math.log(a.size) + Math.log(b.size); if (den <= 0) continue;
      let c = 0; const [s, l] = a.size < b.size ? [a, b] : [b, a]; for (const w of s) if (l.has(w)) c++; if (c){ const w = c / den; W[i].set(j, w); W[j].set(i, w); out[i] += w; out[j] += w; } }
    let ws = new Float64Array(n).fill(1); for (let it = 0; it < maxIt; it++){ const nx = new Float64Array(n); let diff = 0; for (let i = 0; i < n; i++){ let s = 0; for (const [j, w] of W[i]) s += w / out[j] * ws[j]; nx[i] = (1 - d) + d * s; diff = Math.max(diff, Math.abs(nx[i] - ws[i])); } ws = nx; if (diff < tol) break; } return Array.from(ws); }
  const V = 'a b c d e f g h i j k l m n o p'.split(' '), L = Array.from({ length: 150 }, () => Array.from({ length: Math.floor(rnd() * 12) }, () => V[Math.floor(rnd() * V.length)]));
  ok('textRank identical', Cm.textRank && JSON.stringify(Cm.textRank(L)) === JSON.stringify(textRankRef(L))); }
// 6d. factor: Horn's parallel analysis on a flat buffer == arrays of rows
{ const Fm = require('../src/modules/21-factor.js');
  const ref = (n, p, reps, seed = 20240521, pct = .95) => { const g = Fm.rng(seed), all = Array.from({ length: p }, () => []);
    for (let r = 0; r < reps; r++){ const M = Array.from({ length: n }, () => Array.from({ length: p }, g.normal)); Fm.jacobi(Fm.corr(M)).values.forEach((v, j) => all[j].push(v)); }
    all.forEach(a => a.sort((x, y) => x - y)); return { threshold: all.map(a => ST.q(a, pct)), mean: all.map(a => ST.mean(a)), reps, pct }; };
  ok('parallel identical', JSON.stringify(Fm.parallel(300, 6, 20)) === JSON.stringify(ref(300, 6, 20))); }
// 7. .docx fallback reader (non-standard namespace, tracked changes, hidden text, a table)
(async () => {
  const { DOMParser } = require('linkedom'); const JSZip = require('jszip'); ctx.DOMParser = DOMParser; ctx.JSZip = JSZip; ctx.loadLib = async () => {};
  vm.runInContext('loadLib=async()=>{};', ctx);
  const z = new JSZip(); z.file('word/document.xml', '<w:document xmlns:w="w"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title here</w:t></w:r></w:p><w:p><w:r><w:t>Visible </w:t></w:r><w:ins w:id="1"><w:r><w:t>added</w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText>old</w:delText></w:r></w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r><w:r><w:rPr><w:color w:val="FFFFFF"/></w:rPr><w:t> white</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
  const buf = await z.generateAsync({ type: 'arraybuffer' }); const d = await X.readDocxXml(buf, 'x.docx');
  ok('docx fallback heading', d.blocks[0].t === 'h' && d.blocks[0].text === 'Title here');
  ok('docx fallback text (ins kept, del and vanish dropped)', d.blocks[1].text === 'Visible added white');
  ok('docx fallback table', d.tables.length === 1 && d.tables[0].rows[0].join('|') === 'A|B');
  ok('docx fallback is a Word document', d.kind === 'Word');
  done();
})();
