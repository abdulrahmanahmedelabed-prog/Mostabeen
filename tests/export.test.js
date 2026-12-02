// Tests for src/modules/30-export.js: project payload round-trip, the report model, and the Word / PowerPoint builders.
// Run: node tests/export.test.js
// Word is built with the app's own vendor/docx.iife.js (the file the browser loads). PptxGenJS and JSZip come from npm:
// node_modules next to the repository, NODE_PATH, or the folder in MB_NODE_MODULES. Missing libraries FAIL the run.
const { close, ok, done } = require('./helpers');
const E = require('../src/modules/30-export.js');
const fs = require('fs'), path = require('path');
const NM = [process.env.MB_NODE_MODULES, '/tmp/claude-0/-home-user-mostabeen/01e97071-8f10-5daa-9dd7-83638883bde3/scratchpad/node_modules'].filter(Boolean);
const opt = name => { try { return require(name); } catch (e) { for (const d of NM) { try { return require(path.join(d, name)); } catch (e2) { } } return null; } };
const vendorDocx = () => { try { return new Function(fs.readFileSync(path.join(__dirname, '..', 'vendor', 'docx.iife.js'), 'utf8') + ';return docx;')(); } catch (e) { return opt('docx'); } };

/* ---------- fixture: a small survey state shaped like the core's S and A ---------- */
const N = null;
const col = (name, type, raw, extra) => Object.assign({ name, type, raw, num: null }, extra);
const a = [5, 4, 4, 3, 5, 2, 4, 5, 1, 4, 3, 5], b = [2, 3, 1, 2, 4, 2, 3, 1, 2, 5, N, N], c = [0, 3, 7, 5, 6, 7, 2, 4, N, N, N, N];
const raw = xs => xs.map(x => x == null ? '' : String(x));
const S = {
  mode: 'table', name: 'استبانة <b>تجربة</b>.csv', sample: false, n: 12, pop: 40, title: 'تقرير "الرضا" & الولاء',
  rel: new Set(['بند أ', 'بند ب']), qi: new Set(['الإدارة']), checks: { consent: true, prob: false },
  cols: [
    col('البريد', 'pii', ['x@example.com', 'y@example.com', '', '', '', '', '', '', '', '', '', '']),
    col('الإدارة', 'categorical', ['أ', 'ب', 'أ', 'ب', 'أ', 'ب', 'أ', 'ب', 'أ', 'ب', 'أ', 'ب']),
    col('بند أ', 'scale', raw(a), { num: a, lo: 1, hi: 5 }),
    col('بند ب', 'scale', raw(b), { num: b, lo: 1, hi: 5 }),
    col('بند ج', 'scale', raw(c), { num: c, lo: 0, hi: 7 }),
    col('مؤشر مركّب (2 بنود)', 'numeric', raw(a.map((x, i) => b[i] == null ? null : (x + b[i]) / 2)), { compKey: 'بند أ\u0001بند ب' }),
  ],
};
const scales = S.cols.filter(x => x.type === 'scale');
const A = {
  scales, q: { missRate: .08, dup: 2, straight: 0, full: 8 },
  rel: { alpha: .6412, k: 2, n: 10, rows: [{ name: 'بند أ', mean: 3.7, sd: 1.3, rit: .47, del: NaN }, { name: 'بند ب', mean: 2.5, sd: 1.27, rit: .47, del: NaN }] },
  nps: { name: 'ما احتمال أن توصي بنا؟', n: 12, p: .5, pa: .25, d: .25, score: 25, lo: -21.9, hi: 71.9 },
  scan: [
    { a: 'الإدارة', b: 'بند أ', test: 'كروسكال–واليس', line: 'H(1) = 9.10, p = .003, ε² = 0.412', p: .003, padj: .009, es: .412, esL: 'كبير' },
    { a: 'الإدارة', b: 'بند ب', test: 'كروسكال–واليس', line: 'H(1) = 0.20, p = .655, ε² = 0.010', p: .655, padj: .655, es: .01, esL: 'ضئيل' },
  ],
  comp: { pass: 3, total: 12, auto: [{ t: 'حجم العينة', s: 'bad', d: '12 استجابة.' }, { t: 'أعمدة بيانات شخصية مباشرة', s: 'bad', d: '1 عمود: البريد.' }, { t: 'القيم المفقودة', s: 'warn', d: '8.0% فارغة.' }] },
  ins: { cn: [{ t: 'التقييم العام متوسط', e: 'متوسط البنود = 55' }], st: [{ t: '«بند أ» بند قوي', e: 'المتوسط 3.75 من 5' }], wk: [{ t: '«بند ب» بند ضعيف', e: 'المتوسط 2.50 من 5' }], df: [{ t: 'العينة أصغر من 30', e: 'n = 12' }], ac: [{ t: 'ابدأ بتحسين «بند ب»', e: 'أداء منخفض' }] },
};
const MANUAL = [{ id: 'consent', t: 'وُثّقت موافقة المشاركين', r: 'GDPR م.6' }, { id: 'prob', t: 'العينة احتمالية', r: 'ISO 20252' }];

/* ---------- payload round-trip ---------- */
const p1 = E.makePayload({ mode: 'table', S }, '2026-11-21T10:00:00.000Z');
ok('payload header', p1.app === 'mostabeen' && p1.kind === 'project' && p1.version === E.VERSION && p1.mode === 'table');
ok('payload headers', p1.table.headers.join('|') === S.cols.map(x => x.name).join('|'));
ok('payload rows shape', p1.table.rows.length === 12 && p1.table.rows.every(r => r.length === 6));
ok('payload keeps raw cells', p1.table.rows[0][0] === 'x@example.com' && p1.table.rows[10][3] === '' && p1.table.rows[2][4] === '7');
ok('payload types', p1.table.cols.map(x => x.type).join(',') === 'pii,categorical,scale,scale,scale,numeric');
ok('payload composite key', p1.table.cols[5].compKey === 'بند أ\u0001بند ب');
ok('payload settings', p1.settings.pop === 40 && p1.settings.title === S.title && p1.settings.rel.join() === 'بند أ,بند ب' && p1.settings.qi.join() === 'الإدارة' && p1.settings.checks.consent === true && p1.settings.checks.prob === false);
const text = JSON.stringify(p1), p2 = E.parsePayload(text);
ok('round-trip is lossless', JSON.stringify(p2) === text);
ok('round-trip with BOM', JSON.stringify(E.parsePayload('\uFEFF' + text)) === text);
const rows = E.tableRows(p2);
ok('tableRows', rows.length === 13 && rows[0][2] === 'بند أ' && rows[1][2] === '5' && rows[12][1] === 'ب');
rows[1][2] = 'changed'; ok('tableRows copies', p2.table.rows[0][2] === '5');

const throws = (name, input) => { let msg = ''; try { E.parsePayload(input); } catch (e) { msg = e.message; } ok(name, /[\u0600-\u06FF]/.test(msg)); };
throws('rejects broken JSON', '{not json');
throws('rejects foreign JSON', '{"a":1}');
throws('rejects an array', '[]');
throws('rejects a newer version', JSON.stringify(Object.assign({}, p1, { version: E.VERSION + 1 })));
throws('rejects a table without rows', JSON.stringify(Object.assign({}, p1, { table: { headers: ['a'], rows: [] } })));
throws('rejects a doc without blocks', JSON.stringify({ app: 'mostabeen', kind: 'project', version: 1, mode: 'doc', doc: {} }));

// hostile or sloppy input is normalised, never passed through
const dirty = E.parsePayload(JSON.stringify({ app: 'mostabeen', kind: 'project', version: 1, mode: 'table',
  table: { name: 7, headers: ['a', 5, null], rows: [[1, 2], ['x', 'y', 'z', 'extra'], 'bad', [null, true, 3.5]], cols: [{ type: 'scale' }, { type: 'evil' }, null] },
  settings: { pop: '-4', rel: ['a', 9], qi: 'no', title: 12, checks: JSON.parse('{"consent":1,"__proto__":{"x":1},"bad key!":true,"prob":0}') } }));
ok('dirty headers are strings', dirty.table.headers.join('|') === 'a|5|');
ok('dirty rows padded and cut', dirty.table.rows.length === 3 && dirty.table.rows.every(r => r.length === 3 && r.every(v => typeof v === 'string')) && dirty.table.rows[0][2] === '' && dirty.table.rows[2][0] === '');
ok('dirty types', dirty.table.cols[0].type === 'scale' && dirty.table.cols[1].type === null && dirty.table.cols[2].type === null);
ok('dirty settings', dirty.settings.pop === null && dirty.settings.rel.join() === 'a' && dirty.settings.qi === null && dirty.settings.title === '12');
ok('dirty checks', JSON.stringify(dirty.settings.checks) === '{"consent":true,"prob":false}' && ({}).x === undefined);

/* ---------- document payload ---------- */
const D = { name: 'سياسة.docx', kind: 'Word', sample: false, pages: null, meta: null, checks: { class: true },
  blocks: [{ t: 'h', level: 1, text: 'سياسة العمل', i: 1 }, { t: 'p', text: 'تسري السياسة على الجميع بنسبة 68%.', i: 2 }, { t: 'p', text: 'بند', li: true, page: 2, i: 3 }],
  tables: [{ at: 1, rows: [['أ', 'ب'], ['1', '2']] }], images: [{ alt: 'شعار', src: 'data:image/png;base64,AAAA' }] };
const d1 = E.makePayload({ mode: 'doc', D }, '2026-11-21T10:00:00.000Z'), d2 = E.parsePayload(JSON.stringify(d1));
ok('doc payload mode', d1.mode === 'doc' && d1.doc.checks === undefined && d1.checks.class === true);
ok('doc payload does not alias the live object', d1.doc !== D && d1.doc.blocks !== D.blocks);
ok('doc round-trip blocks', d2.doc.blocks.length === 3 && d2.doc.blocks[0].t === 'h' && d2.doc.blocks[0].level === 1 && d2.doc.blocks[2].li === true && d2.doc.blocks[2].page === 2 && d2.doc.blocks[1].text === D.blocks[1].text);
ok('doc round-trip tables and images', d2.doc.tables[0].rows[1][1] === '2' && d2.doc.tables[0].at === 1 && d2.doc.images[0].src === D.images[0].src);
ok('doc round-trip checks', d2.checks.class === true && d2.doc.name === 'سياسة.docx' && d2.doc.kind === 'Word');
const evil = E.parsePayload(JSON.stringify({ app: 'mostabeen', kind: 'project', version: 1, mode: 'doc',
  doc: { name: 'x', kind: '<img src=x onerror=alert(1)>', pages: 'many', meta: { Author: 'سارة', nested: { a: 1 } }, blocks: [{ t: 'script', text: 'نص' }, { t: 'p' }, 5], tables: [{ rows: 'no' }], images: [{ alt: 'a', src: 'https://tracker.example/x.png' }] } }));
ok('doc kind cannot carry markup', !/[<>"'&]/.test(evil.doc.kind));
ok('doc sloppy fields', evil.doc.pages === null && evil.doc.meta.Author === 'سارة' && !('nested' in evil.doc.meta) && evil.doc.blocks.length === 1 && evil.doc.blocks[0].t === 'p' && evil.doc.tables.length === 0 && evil.doc.images[0].src === '');

/* ---------- report model: numbers against numpy (mean, std ddof=1, top-2-box share) ---------- */
const REF = { a: [3.75, 1.2880570286640687, 0.6666666666666666], b: [2.5, 1.2692955176439846, 0.2], c: [4.25, 2.49284690951645, 0.375], cNorm: 60.714285714285715, moe: 0.23970779933041197 };
const M = E.tableModel({ S, A, MANUAL, findings: ['حُلّلت 12 استجابة.'], date: '2026-11-21' });
['a', 'b', 'c'].forEach((k, i) => { const it = M.items.raw[i]; close('mean ' + k, it.mean, REF[k][0]); close('sd ' + k, it.sd, REF[k][1]); close('top2 ' + k, it.top, REF[k][2]); });
ok('item n excludes missing', M.items.raw.map(x => x.n).join() === '12,10,8');
ok('item table text', M.items.table.rows[0].join('|') === 'بند أ|12|3.75|1.29|5|67%' && M.items.table.rows[2].join('|') === 'بند ج|8|4.25|2.49|7|38%');
ok('mixed scales chart is normalised', M.items.chart.max === 100 && M.items.chart.labels.join() === 'بند أ,بند ج,بند ب');
close('normalised chart value', M.items.chart.values[1], REF.cNorm, 1e-3);
close('normalised chart value a', M.items.chart.values[0], 68.75, 1e-9);
ok('margin of error uses the population size', M.method.some(r => r[1].startsWith('±' + (100 * REF.moe).toFixed(1) + '%')));
ok('only significant differences listed', M.sig.count === 1 && M.sig.total === 2 && M.sig.table.rows.length === 1 && M.sig.table.rows[0][4] === '.009');
ok('compliance rows', M.comp.auto[0][0] === 'غير مستوفى' && M.comp.auto[2][0] === 'يحتاج مراجعة' && M.comp.manual[0][0] === 'مؤكَّد' && M.comp.manual[1][0] === 'غير مؤكَّد');
ok('limitations reflect the data', M.limits.some(t => t.includes('8.0%')) && M.limits.some(t => t.includes('2 صفوف مكررة')) && M.limits.some(t => t.includes('احتمالية')) && M.limits.some(t => t.includes('0.70')));
const sameScale = E.tableModel({ S, A: Object.assign({}, A, { scales: scales.slice(0, 2), rel: null, nps: null, scan: [] }), MANUAL, findings: [], date: 'x' });
ok('same-scale chart keeps raw means', sameScale.items.chart.max === 5 && sameScale.items.chart.values.join() === '3.75,2.5' && sameScale.rel === null && sameScale.nps === null && sameScale.sig.count === 0);
const noScale = E.tableModel({ S, A: Object.assign({}, A, { scales: [] }), MANUAL, findings: [], date: 'x' });
ok('no scale items', noScale.items === null);
ok('plain() strips tags and unescapes', E.plain('أعلى <b class="num">5</b> «a &lt;b&gt; &amp; c»') === 'أعلى 5 «a <b> & c»');
ok('clip()', E.clip('abcdef', 4) === 'abc…' && E.clip('abc', 4) === 'abc' && E.clip(null, 3) === '');

const DA = { words: 320, sents: [{}, {}, {}], paras: [{}, {}], heads: [{}], medS: 14, kw: [['السياسة', 9], ['العمل', 7]], keyS: [{ text: 'تسري السياسة على الجميع.' }],
  facts: { 'تواريخ': [{ v: '1 يناير 2027', n: 2 }], 'نسب مئوية': [{ v: '68%', n: 1 }, { v: '12%', n: 3 }], 'روابط': [] }, pii: { 'بريد إلكتروني': [{ v: 'sara@example.com', n: 2 }] },
  pass: 4, total: 9, auto: [{ t: 'نص قابل للقراءة آلياً', s: 'ok', d: '320 كلمة مستخرجة.' }, { t: 'بيانات وصفية', s: 'na', d: 'لا نقرأ خصائص Word.' }],
  ins: { cn: [{ t: 'يدور المستند حول: السياسة', e: '320 كلمة' }], st: [], wk: [{ t: 'لا تواريخ', e: 'x' }], df: [], ac: [{ t: 'أضف ملخصاً', e: 'y' }] } };
const DM = E.docModel({ D, DA, DOC_MANUAL: [{ id: 'class', t: 'حُدّد تصنيف المستند', r: 'ISO 27001' }], date: '2026-11-21' });
ok('doc model card', DM.title === 'سياسة' && DM.card[1][1] === '320 كلمة · 3 جملة · 2 فقرة' && DM.card[2][1] === '1 عنوان · 1 جدول');
ok('doc model fact counts', DM.facts.table.rows.find(r => r[0] === 'نسب مئوية').join('|') === 'نسب مئوية|2|4' && DM.facts.table.rows.find(r => r[0] === 'روابط').join('|') === 'روابط|0|0');
ok('doc model reports personal data as counts only', DM.facts.table.rows.some(r => r[0].startsWith('بريد إلكتروني') && r[1] === '1' && r[2] === '2') && !JSON.stringify(DM).includes('sara@example.com'));
ok('doc model compliance and key sentences', DM.comp.manual[0][0] === 'مؤكَّد' && DM.comp.auto[1][0] === 'لا ينطبق' && DM.keyS[0] === 'تسري السياسة على الجميع.' && DM.kw.values.join() === '9,7');

/* ---------- Word and PowerPoint builders ---------- */
const docx = vendorDocx(), Pptx = opt('pptxgenjs'), JSZip = opt('jszip');

/* ---------- sections from other modules (shared Card / Flag contracts; loose shapes for weights, audit, models) ---------- */
const CARD = { kind: 'table', name: 'x', overall: 71.6, grade: 'B', gradeLabel: 'جيد',
  dims: [{ id: 'd1', name: 'اكتمال البيانات', score: 88, weight: .3, standard: 'ISO 8000', method: 'm', evidence: ['92% مكتمل', '<b>صفّان</b> مكرران'] }, { id: 'd2', name: 'الثبات', score: null, weight: .2, standard: 'APA', method: 'm', evidence: [] }],
  strengths: [{ t: 'ثبات مرتفع', e: 'α = 0.86', degree: 4 }], weaknesses: [{ t: 'عينة صغيرة', e: 'n = 12', severity: 5 }], gaps: [{ t: 'لا موافقة موثقة', e: 'x', severity: 3 }],
  manipulation: [], compliance: [{ standard: 'GDPR', clause: 'م.5', t: 'تقليل البيانات', status: 'fail', e: 'بريد إلكتروني' }], summary: ['خلاصة البطاقة'] };
const INTEG = { flags: [{ id: 'f', t: 'استجابات متطابقة', e: '4 صفوف', severity: 2, category: 'duplication' }, { id: 'g', t: 'أوقات مستحيلة', e: '3 ثوانٍ', severity: 4, category: 'fabrication', standard: 'ISO 20252' }], checks: [{ id: 'c', t: 'التكرار', status: 'warn', e: 'y' }] };
const X = E.extrasModel({ card: CARD, integrity: INTEG, weights: { items: [{ name: 'بند أ', weight: .4, risk: 3 }, { name: 'بند ب', weight: .6, risk: null, fn: () => 1, deep: { a: { b: 1 } } }], note: 'أوزان يدوية' },
  audit: [{ t: 'وُثّقت الموافقة', status: 'pass' }, { t: 'سياسة الاحتفاظ', status: 'na', e: 'x' }], models: { outcome: 'الرضا', r2: .4123, weights: { 'بند أ': .25, 'بند ب': .1623 } }, failed: ['قائمة التدقيق'] });
const titles = X.map(s => s.title);
ok('extras: every section present', ['بطاقة التقييم', 'بطاقة التقييم: القوة والضعف والفجوات', 'بطاقة التقييم: مطابقة المعايير', 'مؤشرات السلامة والتلاعب', 'أوزان البنود ودرجة الخطر', 'نتائج قائمة التدقيق', 'الأوزان النسبية للمتغيرات', 'أقسام لم تُضمَّن'].every(t => titles.includes(t)), titles);
ok('extras: card numbers and null score', X[0].pairs[0][1] === '72 من 100' && X[0].tables[0].table.rows[1][1] === 'غير مقيس' && X[0].tables[0].table.rows[0][4] === '92% مكتمل؛ صفّان مكرران');
ok('extras: severity and status labels', X[1].tables[0].table.rows[1][2] === 'حرج' && X[1].tables[0].table.rows[0][2] === 'قوي' && X[2].tables[0].table.rows[0][0] === 'غير مستوفى');
const ig = X.find(s => s.title === 'مؤشرات السلامة والتلاعب');
ok('extras: flags sorted by severity, categories in Arabic', ig.tables[0].table.rows[0][0] === 'كبير' && ig.tables[0].table.rows[0][1] === 'اختلاق' && ig.tables[1].table.rows[0][0] === 'يحتاج مراجعة');
const ws = X.find(s => s.title === 'أوزان البنود ودرجة الخطر');
ok('extras: weights table drops functions and nested objects', ws.tables[0].table.head.join() === 'البند,الوزن,الخطر' && ws.tables[0].table.rows[1].join() === 'بند ب,0.600,—' && ws.pairs[0][1] === 'أوزان يدوية');
const mo = X.find(s => s.title === 'الأوزان النسبية للمتغيرات');
ok('extras: relative weights map', mo.pairs.some(p => p[1] === '0.412') && mo.tables[0].table.rows[1].join() === 'بند ب,0.162');
ok('extras: nothing stray', !/undefined|NaN|Infinity|\[object|<b>/.test(JSON.stringify(X)));
ok('extras: empty or junk input gives no section', E.extrasModel({}).length === 0 && E.extrasModel({ card: 5, integrity: [], weights: {}, audit: null, models: () => 1 }).length === 0 && E.extrasModel(null).length === 0);
const MX = Object.assign({}, M, { extra: X, font: 'Tahoma' });

/* ---------- corpus report ---------- */
const CDATA = { items: [{ name: 'a.xlsx', type: 'table', rows: [['secret']] }, { name: '<img src=x onerror=alert(1)>.pdf', type: 'doc', doc: { blocks: [] } }, { name: 'c.png', type: 'image', file: {} }],
  cards: [Object.assign({}, CARD, { name: 'a.xlsx', overall: 80 }), Object.assign({}, CARD, { name: '<img src=x onerror=alert(1)>.pdf', overall: 50, weaknesses: [{ t: 'لا عناوين', e: 'x', severity: 2 }, { t: 'نص ممسوح', e: 'y', severity: 4 }] })],
  summary: Object.assign({}, CARD, { name: 'الكل', overall: 65 }) };
const CM = E.corpusModel({ data: CDATA, integrity: INTEG, date: '2026-12-01' });
ok('corpus: file rows joined to cards by name', CM.files.rows.length === 3 && CM.files.rows[0].join('|') === 'a.xlsx|جدول|80|B|عينة صغيرة' && CM.files.rows[1][4] === 'نص ممسوح' && CM.files.rows[2].join('|') === 'c.png|صورة|—|—|—');
ok('corpus: findings computed', CM.findings[0] === 'حُلّل 3 ملف: 1 جدول، 1 مستند، 1 صورة.' && CM.findings[1].includes('65 من 100') && CM.findings[1].includes('50') && CM.findings[1].includes('80'));
ok('corpus: summary card and integrity', CM.extra.some(s => s.title === 'البطاقة الإجمالية') && CM.extra.some(s => s.title === 'مؤشرات السلامة والتلاعب'));
const CE = E.corpusModel({ data: null, date: 'x' });
ok('corpus: no data', CE.files.rows.length === 0 && CE.extra.length === 0 && !/undefined|NaN/.test(JSON.stringify(CE)));
const CP = E.corpusPayload(CDATA, INTEG, '2026-12-01T00:00:00Z');
ok('corpus JSON keeps results, drops raw content', CP.kind === 'corpus-report' && CP.items.length === 3 && !('rows' in CP.items[0]) && !('doc' in CP.items[1]) && !('file' in CP.items[2]) && CP.cards[0].overall === 80 && CP.integrity.flags.length === 2 && !JSON.stringify(CP).includes('secret'));
const isZip = buf => buf && buf.length > 2000 && buf[0] === 0x50 && buf[1] === 0x4B && buf[2] === 0x03 && buf[3] === 0x04;
const xmlText = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
(async () => {
  if (!docx || !Pptx || !JSZip) { console.log('SKIPPED builder checks: docx / pptxgenjs / jszip not resolvable (set NODE_PATH)'); return done(); }
  for (const [name, m] of [['survey', M], ['survey with extra sections', MX], ['survey without scales', noScale], ['document', DM], ['corpus', CM], ['empty corpus', CE]]) {
    const buf = await docx.Packer.toBuffer(E.buildDocx(docx, m));
    ok(`docx ${name}: zip bytes`, isZip(buf));
    const zip = await JSZip.loadAsync(buf), xml = await zip.file('word/document.xml').async('string'), txt = xmlText(xml);
    ok(`docx ${name}: parts`, !!zip.file('[Content_Types].xml') && !!zip.file('word/styles.xml'));
    ok(`docx ${name}: right-to-left paragraphs, runs and tables`, xml.includes('<w:bidi/>') && xml.includes('<w:rtl/>') && (m === CE || xml.includes('<w:bidiVisual/>')));
    ok(`docx ${name}: Arabic-capable font on complex script`, new RegExp(`w:cs="${m.font || 'Arial'}"`).test(xml) && xml.includes('w:bidi="ar-SA"'));
    ok(`docx ${name}: title and sections`, txt.includes(m.title) && txt.includes('حدود التحليل') && (m.kind === 'corpus' || txt.includes('الامتثال وحماية البيانات')) && txt.includes(m.limits[0]));
    ok(`docx ${name}: extra sections`, (m.extra || []).every(s => txt.includes(s.title)));
    if (m === MX) ok('docx extras: values', txt.includes('72 من 100') && txt.includes('غير مقيس') && txt.includes('أوقات مستحيلة') && txt.includes('بند ب') && txt.includes('0.162') && txt.includes('تعذّر قراءة: قائمة التدقيق'));
    if (m === CM) ok('docx corpus: files table, markup as text', txt.includes('<img src=x onerror=alert(1)>.pdf') && txt.includes('البطاقة الإجمالية') && !txt.includes('secret'));
    ok(`docx ${name}: every assessment line present`, ['cn', 'st', 'wk', 'df', 'ac'].every(k => m.ins[k].every(x => txt.includes(x.t) && txt.includes(x.e))));
    ok(`docx ${name}: no stray tokens`, !/undefined|NaN|Infinity|\[object/.test(txt.replace(/<[^>]+>/g, ' ')));
    if (m === M) ok('docx survey: tables carry the numbers', txt.includes('H(1) = 9.10, p = .003, ε² = 0.412') && txt.includes('α = 0.641, k = 2, n = 10') && txt.includes('>1.29<') && txt.includes('>67%<') && txt.includes('حُلّلت 12 استجابة.') && txt.includes('المنهجية والإفصاح'));
    if (m === noScale) ok('docx without scales: item section omitted', !txt.includes('نتائج بنود المقياس'));
    if (m === DM) ok('docx document: card, key sentences, counts', txt.includes('بطاقة المستند') && txt.includes('تسري السياسة على الجميع.') && txt.includes('الأرقام والتواريخ المستخرجة') && !txt.includes('sara@example.com'));
  }
  for (const [name, m, slides, charts] of [['survey', M, 9, 2], ['survey with extra sections', MX, 9 + X.length, 2], ['corpus', CM, 4 + CM.extra.length, 0], ['empty corpus', CE, 4, 0], ['survey without scales or NPS', Object.assign({}, noScale, { nps: null }), 7, 0], ['document', DM, 7, 1]]) {
    const buf = Buffer.from(await E.buildPptx(Pptx, m).write({ outputType: 'uint8array' }));
    ok(`pptx ${name}: zip bytes`, isZip(buf));
    const zip = await JSZip.loadAsync(buf), files = Object.keys(zip.files);
    const sl = files.filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f)), ch = files.filter(f => /^ppt\/charts\/chart\d+\.xml$/.test(f));
    ok(`pptx ${name}: ${slides} slides`, sl.length === slides);
    ok(`pptx ${name}: ${charts} native charts`, ch.length === charts);
    const all = (await Promise.all(sl.map(f => zip.file(f).async('string')))).join('\n'), txt = xmlText(all);
    ok(`pptx ${name}: right-to-left text`, all.includes('rtl="1"') && (await zip.file('ppt/presentation.xml').async('string')).includes('rtl="1"'));
    ok(`pptx ${name}: content`, txt.includes(m.title) && txt.includes('حدود التحليل') && (m.kind === 'corpus' || (txt.includes('نقاط القوة') && txt.includes(m.ins.ac[0].t))) && txt.includes(m.limits[0]) && (m.extra || []).every(s => txt.includes(s.title)));
    ok(`pptx ${name}: font and Arabic language`, all.includes(`typeface="${m.font || 'Arial'}"`) && all.includes('lang="ar-SA"'));
    ok(`pptx ${name}: no stray tokens`, !/undefined|NaN|Infinity|\[object/.test(txt.replace(/<[^>]+>/g, ' ')));
    if (m === M) { const cx = (await Promise.all(ch.map(f => zip.file(f).async('string')))).join('\n');
      ok('pptx survey: chart data and table', cx.includes('<c:v>68.75</c:v>') && cx.includes('<c:v>60.71</c:v>') && cx.includes('<c:v>50</c:v>') && txt.includes('H(1) = 9.10, p = .003, ε² = 0.412') && all.includes('<a:tbl>')); }
  }
  /* ---------- report branding (cover page, logo, header, confidentiality; saved in the project file) ---------- */
  {
    const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAA8CAIAAAAiz+n/AAAAoUlEQVR4nO3QQRHAIADAMEDDhCERqVOx8liioNf57DP43rod8BdGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI68Gz4BfAr7fEYAAAAASUVORK5CYII=';
    const BR = { org: 'جهة <img src=x onerror=alert(1)>', title: 'تقرير «الرضا» السنوي', author: 'فريق التحليل', date: '2026-11-30', conf: 'سري', cover: true, logo: { data: LOGO, w: 120, h: 60 } };
    const cb = E.cleanBrand(BR);
    ok('brand: clean keeps valid fields', cb.org === BR.org && cb.conf === 'سري' && cb.date === '2026-11-30' && cb.logo && cb.logo.w === 120);
    ok('brand: rejects svg, script URLs, bad labels and dates', !E.cleanBrand({ logo: { data: 'data:image/svg+xml;base64,PHN2Zz4=', w: 1, h: 1 } }).logo && !E.cleanBrand({ logo: { data: 'javascript:alert(1)', w: 1, h: 1 } }).logo
      && !E.cleanBrand({ logo: { data: 'data:image/png;base64,AAAA" onerror="x', w: 1, h: 1 } }).logo && E.cleanBrand({ conf: 'xyz' }).conf === '' && E.cleanBrand({ date: '2026-1-1' }).date === '');
    const BM = E.applyBrand(JSON.parse(JSON.stringify(M)), BR);
    ok('brand: title and date applied to the model', BM.title === BR.title && BM.sub.includes('2026-11-30') && BM.brand.org === BR.org);
    ok('brand: empty branding leaves the model alone', !E.applyBrand(JSON.parse(JSON.stringify(M)), {}).brand);
    // project file round trip
    const PP = E.parsePayload(JSON.stringify(E.makePayload({ mode: 'table', S, brand: BR }, '2026-12-01T00:00:00Z')));
    ok('brand: saved in and restored from the project file', JSON.stringify(PP.brand) === JSON.stringify(cb));
    ok('brand: hostile brand in a project file is cleaned', !E.parsePayload(JSON.stringify(Object.assign(E.makePayload({ mode: 'table', S }), { brand: { logo: { data: 'data:text/html;base64,PGI+', w: 5, h: 5 }, conf: '<b>' } }))).brand.logo);
    // Word
    const dz = await JSZip.loadAsync(await docx.Packer.toBuffer(E.buildDocx(docx, BM))), dfiles = Object.keys(dz.files);
    const dxml = xmlText(await dz.file('word/document.xml').async('string')), hx = (await Promise.all(dfiles.filter(f => /^word\/header\d+\.xml$/.test(f)).map(f => dz.file(f).async('string')))).join('');
    ok('brand docx: logo embedded', dfiles.some(f => /^word\/media\/.+\.png$/.test(f)) && dxml.includes('<w:drawing>'));
    ok('brand docx: cover lines and page break', dxml.includes(BR.org) && dxml.includes('فريق التحليل') && dxml.includes('2026-11-30') && dxml.includes('سري') && dxml.includes('w:pageBreakBefore') && dxml.includes('<w:titlePg/>'));
    ok('brand docx: header carries organisation and confidentiality', xmlText(hx).includes(BR.org + ' · سري'));
    // PowerPoint
    const pz = await JSZip.loadAsync(Buffer.from(await E.buildPptx(Pptx, BM).write({ outputType: 'uint8array' }))), pfiles = Object.keys(pz.files);
    const s1 = xmlText(await pz.file('ppt/slides/slide1.xml').async('string')), s3 = xmlText(await pz.file('ppt/slides/slide3.xml').async('string'));
    ok('brand pptx: logo image on the cover', pfiles.some(f => /^ppt\/media\/.+\.png$/.test(f)) && s1.includes('<p:pic>'));
    ok('brand pptx: cover text and footer on every slide', s1.includes(BR.title) && s1.includes(BR.org) && s1.includes('فريق التحليل') && s3.includes(BR.org + ' · سري'));
    // HTML
    const html = E.buildHtml(Object.assign({}, BM, { extra: X }));
    ok('brand html: logo inline, cover, RTL, no script', html.includes('<img class="logo" src="' + LOGO + '"') && html.includes('dir="rtl"') && html.includes('class="cover"') && !/<script/i.test(html) && html.includes("default-src 'none'"));
    ok('brand html: file-derived text escaped', !html.includes('<img src=x') && html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    ok('html: same numbers as Word', M.items.table.rows.every(r => r.every(v => html.includes(v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')))) && html.includes(M.sig.table.rows[0][3]));
    ok('html: no stray tokens', !/undefined|NaN|Infinity|\[object/.test(html.replace(/<[^>]+>/g, ' ')));
    const hd = E.buildHtml(DM), hc = E.buildHtml(CM);
    ok('html: document and corpus reports', hd.includes('بطاقة المستند') && hc.includes('الملفات') && !hc.includes('<img src=x'));
    // Product rule: exported text is Arabic; only proper names / standards (and file-derived text) may be Latin.
    const latin = x => (x.replace(/<[^>]+>/g, ' ').replace(/&lt;img src=x onerror=alert\(1\)&gt;|<img src=x onerror=alert\(1\)>/g, ' ').match(/\b[A-Za-z]{3,}\b/g) || []).filter(w => !/^(ISO|GDPR|AAPOR|APA|Arial|Tahoma|ltr|rtl|utf|data|image|png|base|none|self|unsafe|inline|src|img|width|device|initial|scale|default|style|logo|org|conf|cover|band|muted|small|class|dir|charset|viewport|content|http|equiv|Security|Policy|Content|lang|html|head|meta|title|body|table|thead|tbody|tr|th|td|section|alt|var|Rubik|serif|sans)$/i.test(w));
    const allowed = { table: [], doc: ['Word'], corpus: ['xlsx', 'pdf'] };   // doc: fixture compliance text «خصائص Word»; corpus: file names
    for (const [nm, mm] of [['table', BM], ['doc', E.applyBrand(JSON.parse(JSON.stringify(DM)), BR)], ['corpus', CM]]) {
      const w = [...new Set(latin(E.buildHtml(mm).split('<body>')[1]))].filter(x => !allowed[nm].includes(x)); ok('arabic only: html ' + nm, !w.length, w); }
    ok('NPS abbreviation shown in Arabic', !E.buildHtml(E.tableModel({ S, A: Object.assign({}, A, { ins: { cn: [{ t: 'x', e: 'NPS = 5' }] } }), date: 'x' })).includes('NPS'));
    ok('doc kind shown in Arabic', DM.card[0][1].startsWith('وورد'));
  }
  done();
})().catch(e => { console.error(e); process.exit(1); });
