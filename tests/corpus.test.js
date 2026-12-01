// Corpus module: zip expansion, limits, aggregation, TextRank/MMR, SHA-256 grouping, shingles.
const { close, ok, done } = require('./helpers');
const path = require('path');
const C = require('../src/modules/60-corpus.js');
const JSZip = require(path.join(__dirname, '..', 'vendor', 'jszip.min.js'));
(async () => {
  // limits
  ok('limits ok', C.checkLimits(5000, 2 * 1024 ** 3).ok);
  ok('limits files', !C.checkLimits(5001, 1).ok);
  ok('limits bytes', !C.checkLimits(1, 2 * 1024 ** 3 + 1).ok);
  // zip expansion: nested folders, junk skipped, zip-in-zip one level, deeper skipped
  const deep = new JSZip(); deep.file('x.txt', 'deep');
  const inner = new JSZip(); inner.file('in.txt', 'inner'); inner.file('deeper.zip', await deep.generateAsync({ type: 'uint8array' }));
  const z = new JSZip(); z.file('a/b/c.txt', 'hello'); z.file('a/d.csv', 'x,y\n1,2'); z.file('__MACOSX/a/._c.txt', 'junk'); z.file('.DS_Store', 'junk'); z.file('a/.hidden', 'junk');
  z.file('a/inner.zip', await inner.generateAsync({ type: 'uint8array' }));
  const r = await C.expandZip(JSZip, await z.generateAsync({ type: 'uint8array' }), 'top.zip');
  const paths = r.files.map(f => f.path).sort();
  ok('zip paths ' + paths, JSON.stringify(paths) === JSON.stringify(['top/a/b/c.txt', 'top/a/d.csv', 'top/a/inner/in.txt']));
  ok('zip deeper skipped', r.skipped.length === 1 && /deeper\.zip$/.test(r.skipped[0].path));
  ok('zip bytes', Buffer.from(r.files.find(f => f.path.endsWith('c.txt')).bytes).toString() === 'hello');
  const b = { files: 4999, bytes: 0 }; const r2 = await C.expandZip(JSZip, await z.generateAsync({ type: 'uint8array' }), 'top.zip', 0, b);
  ok('zip limit stop', r2.files.length === 1 && /5000/.test(r2.stopped));
  const bad = await C.expandZip(JSZip, new Uint8Array([1, 2, 3]), 'bad.zip'); ok('bad zip', bad.skipped.length === 1);
  // TextRank vs numpy power iteration
  const want = [1.1266685299622996, 0.9195137406375099, 0.849438544820368, 0.15, 1.1043791845798205];
  const got = C.textRank([['a','b','c'],['a','b','d'],['c','d','e','f'],['x','y'],['a','c','e']]);
  want.forEach((w, i) => close('textrank ' + i, got[i], w, 1e-6));
  const pick = C.mmr(got, [['a','b','c'],['a','b','d'],['c','d','e','f'],['x','y'],['a','c','e']], 2, .7);
  ok('mmr first is top', pick[0] === 0 && pick.length === 2 && pick[1] !== 0);
  // SHA-256 and grouping
  ok('sha256', await C.sha256Hex(new TextEncoder().encode('abc')) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const g = C.groupByHash([{ hash: 'h1', path: 'a' }, { hash: 'h2', path: 'b' }, { hash: 'h1', path: 'c' }, { hash: null, path: 'd' }, { hash: null, path: 'e' }]);
  ok('groups', g.length === 1 && g[0].map(x => x.path).join() === 'a,c');
  // shingles / Jaccard
  const t1 = 'one two three four five six seven'.split(' '), t2 = 'one two three four five six eight'.split(' ');
  close('jaccard', C.jaccard(C.shingles(t1), C.shingles(t2)), 2 / 4);
  // aggregation
  const card = o => ({ overall: o, weaknesses: [{ t: 'w', severity: 2 }], gaps: [], strengths: [{ t: 's', degree: o > 70 ? 5 : 3 }], compliance: [{ standard: 'X', t: 'c', status: o > 70 ? 'pass' : 'fail' }] });
  const items = [{ path: 'f/a.md', type: 'doc', card: card(90), stats: { words: 100, pages: 2 }, flags: [] }, { path: 'f/g/b.csv', type: 'table', card: card(60), stats: { rows: 10 }, flags: [{ t: 'dup', severity: 4 }] }, { path: 'c.png', type: 'image', card: card(30), stats: {}, flags: [] }, { path: 'z.bin', type: 'skipped', stats: {}, flags: [] }];
  const a = C.aggregate(items);
  close('overall', a.overall, 60); ok('grade C', a.grade === 'C'); ok('by', a.by.skipped === 1 && a.by.table === 1); close('words', a.words, 100); close('rows', a.rows, 10);
  ok('strongest', a.strongest[0].path === 'f/a.md' && a.weakest[0].path === 'c.png');
  const fo = Object.fromEntries(a.folders.map(x => [x.path, x])); close('folder f', fo['f'].overall, 75); close('folder f/g', fo['f/g'].overall, 60); close('root', fo[''].overall, 60);
  const iss = C.groupIssues(items); ok('issues', iss[0].t === 'dup' && iss[1].files.length === 3);
  const st = C.groupStrengths(items); ok('strength deg', st[0].degree === 4); // mean(5,3,3)=3.67 -> 4
  const cg = C.groupCompliance(items); ok('compliance', cg[0].pass === 1 && cg[0].fail === 2 && cg[0].rows[0].failing.length === 2);
  ok('grades', C.gradeOf(85) === 'A' && C.gradeOf(39.9) === 'E' && C.gradeOf(null) === null);
  // facts
  ok('dates', C.findDates('صدر في 2026-03-15 ثم 5/4/2025 و12 مارس 2024').length === 3);
  const sg = C.sectionGaps([{ id: 1, group: 'g', headings: ['الغرض', 'النطاق'] }, { id: 2, group: 'g', headings: ['الغرض', 'النطاق'] }, { id: 3, group: 'g', headings: ['الغرض'] }]);
  ok('section gaps', sg.length === 1 && sg[0].missing[0] === 3);
  // rev2 regressions
{ const M = require('../src/modules/60-corpus.js');
  ok('rev2 arText status', M.arText('لغة الصفحة محددة: pass (lang) · عنوان: fail') === 'لغة الصفحة محددة: مستوفى (lang) · عنوان: غير مستوفى');
  ok('rev2 arText refs', !/Broder|resemblance/.test(M.arText('الأساس: Broder 1997 (resemblance / MinHash)')));
  const it = (p, o) => ({ path: p, type: 'doc', card: { overall: o } });
  const ag = M.aggregate([it('a', 90), it('b', 80), it('c', 70)]);
  ok('rev2 strongest/weakest disjoint', !ag.strongest.some(x => ag.weakest.includes(x)));
  close('rev2 aggregate mean', ag.overall, 80, 1e-12); }
done();
})();
