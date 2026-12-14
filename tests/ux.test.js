// Regression tests for the UX review fixes: concrete actions (1), duplicate groups (2), checklist selector (13), Arabic counts and names (14).
const { ok, done } = require('./helpers');
const fs = require('fs'), path = require('path');
const core = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.html'), 'utf8');
const grab = name => { const m = core.match(new RegExp('function ' + name + '\\([^)]*\\)\\{[\\s\\S]*?\\n?[^\\n]*\\}\\s*\\n')); if (!m) throw new Error(name + ' not found in src/app.html'); return new Function(m[0] + '\nreturn ' + name + ';')(); };
const arN = grab('arN'), baseName = grab('baseName');
global.arN = arN;
const O = require('../src/modules/80-overview.js');
const sh = require('../src/modules/02-shell.js');
const au = require('../src/modules/42-audit.js');

/* 14: Arabic counted nouns (reference forms written out by hand) */
const ROW = ['صف', 'صفّان', 'صفوف', 'صفاً'];
const want = { 0: '0 صفوف', 1: '1 صف', 2: 'صفّان', 3: '3 صفوف', 6: '6 صفوف', 10: '10 صفوف', 11: '11 صفاً', 99: '99 صفاً', 100: '100 صف', 101: '101 صف', 102: '102 صف', 103: '103 صفوف', 111: '111 صفاً', 242: '242 صفاً', 1000: '1,000 صف' };
for (const [n, w] of Object.entries(want)) ok(`arN ${n} → ${w} (got ${arN(+n, ROW)})`, arN(+n, ROW) === w);
for (const n of [0, 1, 2, 5, 13, 100, 242]) ok('shell countAr uses the core rule ' + n, sh.countAr(n, ROW) === arN(n, ROW));
ok('baseName strips a known extension', baseName('t.xlsx') === 't');
ok('baseName keeps a name without extension', baseName('تقرير 2.5') === 'تقرير 2.5' && baseName('بيانات') === 'بيانات');
ok('baseName keeps «x.xlsx · ورقة1»', baseName('x.xlsx · ورقة1') === 'x.xlsx · ورقة1');
ok('simple mode: «القوة الإحصائية» → «حجم العينة كافٍ؟»', sh.simplify('القوة الإحصائية: 0 من 100') === 'حجم العينة كافٍ؟: 0 من 100');
ok('simple mode: «الإفصاح المنهجي» plain', sh.simplify('الإفصاح المنهجي: 0 من 100') === 'هل وُصفت طريقة جمع البيانات؟: 0 من 100');
ok('expert mode keeps the exact term', sh.simplify('القوة الإحصائية: 0 من 100', true) === 'القوة الإحصائية: 0 من 100');

/* 1: concrete actions with the user's numbers, not the problem repeated */
const pw = O.actionFor({ t: 'القوة الإحصائية: 0 من 100', dim: 'power', severity: 5 }, { mode: 'table', n: 6 });
ok('power action sentence', pw && pw.t === 'اجمع 30 إجابة على الأقل قبل استخلاص النتائج (لديك 6)');
ok('power action opens the data-collection tool', pw.tab[0] === 'collect' && pw.btn === 'اجمع إجابات');
const big = O.actionFor({ t: 'القوة الإحصائية: 40 من 100', dim: 'power' }, { mode: 'table', n: 120 });
ok('power with n ≥ 30 gives a different, numbered action', /لديك 120/.test(big.t) && !/30 إجابة على الأقل/.test(big.t));
const dis = O.actionFor({ t: 'الإفصاح المنهجي: 0 من 100', dim: 'disclosure' }, { mode: 'table', n: 6 });
ok('disclosure action is an instruction', /اكتب كيف اختيرت العينة/.test(dis.t) && dis.tab.includes('comp'));
ok('completeness action carries the score', /الاكتمال 72 من 100/.test(O.actionFor({ t: 'الاكتمال: 72 من 100', dim: 'completeness' }, {}).t));
let allOk = true; for (const id of Object.keys(O.DIM_ACT)) for (const mode of ['table', 'doc', 'corpus']){ const r = O.actionFor({ t: 'x: 10 من 100', dim: id }, { mode, n: 5, dupFiles: 3 });
  if (!r || !r.t || /حسّن:|undefined|NaN/.test(r.t) || !Array.isArray(r.tab) || !r.tab.length || !r.btn) allOk = false; }
ok('every dimension has an action sentence, a tab and a button label', allOk);
ok('duplication flag → action', /^احذف المكرر ثم أعد التحليل: /.test(O.actionFor({ t: '5 استجابات مكررة', category: 'duplication' }, {}).t));
ok('unknown weakness → null (caller falls back)', O.actionFor({ t: 'شيء ما' }, {}) === null);
const merged = O.mergeActions([{ t: pw.t, btn: pw.btn, tab: 'collect', severity: 5 }, { t: pw.t, severity: 3 }]);
ok('merge keeps the button label', merged.length === 1 && merged[0].btn === 'اجمع إجابات');

/* 2: duplicate groups instead of a pair count */
const item = p => ({ path: p });
const G = O.dupGroups({ exact: [Array.from({ length: 20 }, (_, i) => item('d/rep' + i + '.pdf')), Array.from({ length: 20 }, (_, i) => item('d/doc' + i + '.docx'))], near: [] });
ok('two exact groups', G.length === 2 && G.every(g => g.exact && g.files.length === 20));
ok('dup sentence for 2 groups / 40 of 50', sh.dupSummary(G, 50) === 'وجدنا مجموعتين من النسخ المتطابقة تضمّان 40 ملفاً من 50؛ يمكن حذف 38 ملفاً والاحتفاظ بنسخة واحدة من كل مجموعة');
ok('redundant copies = files − groups', O.dupFileCount({ exact: [[item('a'), item('b')], [item('c'), item('d'), item('e')]] }) === 3);
const G2 = O.dupGroups({ exact: [[item('a'), item('b')]], near: [{ a: 'b', b: 'c', j: .9 }, { a: 'x', b: 'y', j: .85 }] });
ok('near pairs join groups (union-find)', G2.length === 2 && G2[0].files.join() === 'a,b,c' && !G2[0].exact);
ok('mixed groups say «المتطابقة أو المتقاربة»', /المتطابقة أو المتقاربة جداً/.test(sh.dupSummary(G2, 10)));
ok('one group wording', sh.dupSummary([{ files: ['a', 'b'], exact: true }], 5) === 'وجدنا مجموعة واحدة من النسخ المتطابقة تضمّ ملفين من 5؛ يمكن حذف ملف واحد والاحتفاظ بنسخة واحدة من كل مجموعة');
ok('no groups', sh.dupSummary([], 5) === 'لم نجد نسخاً مكررة.');
ok('Jaccard/MinHash explained under «ماذا يعني هذا؟»', /جاكارد/.test(sh.TIPS.dup) && /MinHash/.test(sh.TIPS.dup));
const comp = sh.composition([{ type: 'table', card: {} }, { type: 'table', card: {} }, ...Array.from({ length: 40 }, () => ({ type: 'doc', card: {} })), { type: 'skipped' }]);
ok('15: grade composition', comp.parts.map(p => p.label).join('، ') === 'جدولين أو استبانتين، 40 مستنداً' && comp.skipped === 1);

/* 13: checklist selector shows each list once, with distinct labels and a creation date */
const L = au.listLabels([{ name: 'الرقابة المالية', items: new Array(34), created: '2026-12-14T10:05' }, { name: 'الرقابة المالية', items: new Array(34), created: '2026-12-14T10:05' }, { name: 'أخرى', items: [1, 2] }]);
ok('labels distinct', new Set(L).size === 3);
ok('label has count and date', L[0].startsWith('الرقابة المالية · 34 بنداً · 2026-12-14 10:05'));
ok('dual count', L[2] === 'أخرى · بندان');
// the core stops offering a click once a module returns true; the async handler used to return a Promise, so all three
// checklist tabs (doc/table/corpus) handled «ابدأ من القالب» and created the list three times
ok('click is claimed synchronously for audit ids', au.click({ id: 'audit-unknown', dataset: {} }) === true);
ok('other ids are left to other modules', au.click({ id: 'shell-x', dataset: {} }) === false);
const it = { crit: 'x', critMet: '', status: 'u' };
ok('status مطابق ⇒ criterion met', au.setStatus(it, 'c').critMet === 'y');
ok('status غير مطابق ⇒ criterion not met', au.setStatus(it, 'n').critMet === 'n');
ok('no criterion ⇒ nothing derived', au.setStatus({ crit: '', critMet: '' }, 'c').critMet === '');
done();
