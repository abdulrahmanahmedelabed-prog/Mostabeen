// Checks the pure parts of the data-collection module. Run: node tests/collect.test.js
// Nothing here is statistical, so there are no SciPy reference values: the references are the core's own
// scale-label table and CSV parser (read from src/app.html), fixed expected strings, and a run of the exported page's script.
const fs = require('fs'), path = require('path'), vm = require('vm');
const { ok, close, done } = require('./helpers');
const C = require('../src/modules/40-collect.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.html'), 'utf8');
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) console.error(`  got ${a}\n  want ${b}`); ok(name, a === b); };

/* ---- label families are exactly the core FAM labels ---- */
const famSrc = src.match(/const FAM=\[[\s\S]*?\n\];/);
ok('core FAM found', !!famSrc);
const FAM = new Function(famSrc[0] + '\nreturn FAM;')();
eq('families equal core FAM', C.K.families.map(f => f.labels), FAM.map(f => f.labels));

/* ---- CSV: cells, and a round trip through the core parser ---- */
const parseSrc = src.match(/function parseCSV\(text\)\{[\s\S]*?return rows; \}/);
ok('core parseCSV found', !!parseSrc);
const parseCSV = new Function(parseSrc[0] + '\nreturn parseCSV;')();
eq('csvCell plain', C.csvCell('محايد'), 'محايد');
eq('csvCell comma', C.csvCell('a,b'), '"a,b"');
eq('csvCell quote', C.csvCell('قال "نعم"'), '"قال ""نعم"""');
eq('csvCell newline', C.csvCell('سطر\nثانٍ'), '"سطر\nثانٍ"');
eq('csvCell formula', C.csvCell('=SUM(A1)'), "'=SUM(A1)");
eq('csvCell at-sign', C.csvCell('@x'), "'@x");
eq('csvCell negative number kept', C.csvCell('-5.5'), '-5.5');
eq('csvCell null', C.csvCell(null), '');
const def = C.exampleDef();
const recs = [
  { t: '2026-01-05T09:10:11', d: 42.5, a: ['نعم', 'راضٍ', 'موافق بشدة', 'الفرع', 'فتح طلب جديد؛ تقديم شكوى', '9', '12.5', 'سريع, لكن "مزدحم"\nوالانتظار طويل'] },
  { t: '2026-01-05T09:12:00', d: 30, a: ['نعم', 'محايد', 'غير موافق', 'التطبيق', '', '0', '', ''] }
];
const table = C.tableRows(def, recs);
eq('table header', table[0], ['وقت الإرسال', 'مدة الإجابة (ثانية)'].concat(def.questions.map(q => q.text)));
eq('table width', table.map(r => r.length), [10, 10, 10]);
const csv = C.toCSV(table);
ok('csv starts with BOM', csv.charCodeAt(0) === 0xFEFF);
eq('csv round trip through core parser', parseCSV(csv), table);
eq('empty question text gets a placeholder header', C.tableRows({ questions: [{ type: 'short', text: ' ' }] }, [])[0][2], 'سؤال 1');
eq('missing answer becomes empty cell', C.tableRows({ questions: [{ type: 'short', text: 'أ' }, { type: 'short', text: 'ب' }] }, [{ t: 't', d: 1, a: ['x'] }])[1], ['t', '1', 'x', '']);

/* ---- answers ---- */
eq('numText arabic-indic', C.numText(' ١٢٫٥ '), '12.5');
eq('numText persian', C.numText('۴۲'), '42');
const Q = (type, extra) => Object.assign({ type, text: 'س', required: false }, extra);
eq('required empty', C.checkAnswer(Q('short', { required: true }), '  '), 'هذا السؤال مطلوب');
eq('required empty multi', C.checkAnswer(Q('multi', { required: true }), []), 'هذا السؤال مطلوب');
eq('consent required', C.checkAnswer(Q('consent', { required: true }), ''), 'لا يمكن المتابعة دون الموافقة');
eq('optional empty', C.checkAnswer(Q('number'), ''), '');
eq('number ok', C.checkAnswer(Q('number'), '٣٫٥'), '');
eq('number negative ok', C.checkAnswer(Q('number'), '-2'), '');
ok('number rejects text', C.checkAnswer(Q('number'), 'خمسة') !== '');
ok('number rejects 1e5', C.checkAnswer(Q('number'), '1e5') !== '');
eq('flat multi', C.flatAnswer(Q('multi'), ['أ', 'ب']), 'أ؛ ب');
eq('flat number', C.flatAnswer(Q('number'), '٧'), '7');
eq('flat trims', C.flatAnswer(Q('short'), '  نص '), 'نص');

/* ---- form state machine: step mode ---- */
let st = C.newState(def, 'step');
eq('starts on intro', [st.step, st.done, st.answers.length, st.answers[4]], [-1, false, 8, []]);
ok('start', C.formStep(def, st, 'start', 1000) === null && st.step === 0 && st.t0 === 1000);
C.formStep(def, st, 'next', 1500);
eq('consent blocks next', [st.step, st.err[0]], [0, 'لا يمكن المتابعة دون الموافقة']);
st.answers[0] = 'نعم'; C.formStep(def, st, 'next', 2000);
eq('next advances and clears error', [st.step, Object.keys(st.err).length], [1, 0]);
C.formStep(def, st, 'prev', 2100); eq('prev', st.step, 0);
C.formStep(def, st, 'prev', 2100); eq('prev stops at first', st.step, 0);
st.step = 7; st.answers[6] = 'abc';
ok('submit with gaps returns nothing', C.formStep(def, st, 'submit', 3000) === null);
eq('submit jumps to first invalid', [st.step, Object.keys(st.err)], [1, ['1']]);
st.answers = ['نعم', 'راضٍ', 'موافق', 'الفرع', ['متابعة طلب', 'استفسار عام'], '10', '١٥', ' جيد '];
st.step = 7;
const rec = C.formStep(def, st, 'submit', 13340);
eq('record answers', rec && rec.a, ['نعم', 'راضٍ', 'موافق', 'الفرع', 'متابعة طلب؛ استفسار عام', '10', '15', 'جيد']);
close('record duration in seconds', rec.d, 12.3, 1e-9);
ok('record timestamp shape', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(rec.t));
ok('done after submit', st.done === true);
ok('no second record', C.formStep(def, st, 'submit', 14000) === null);
C.formStep(def, st, 'again', 15000);
eq('again resets', [st.step, st.done, st.t0, st.answers[0], st.mode], [-1, false, null, '', 'step']);
const d0 = new Date(2026, 2, 7, 4, 5, 6).getTime();
eq('stamp is local ISO without zone', C.stamp(d0), '2026-03-07T04:05:06');

/* ---- page mode ---- */
st = C.newState(def, 'page');
ok('page submit invalid', C.formStep(def, st, 'submit', 500) === null);
eq('page mode marks every required question', Object.keys(st.err), ['0', '1', '2', '3', '5']);
st.answers = ['نعم', 'راضٍ', 'موافق', 'الفرع', [], '0', '', ''];
const rec2 = C.formStep(def, st, 'submit', 900);
eq('page record', rec2 && rec2.a, ['نعم', 'راضٍ', 'موافق', 'الفرع', '', '0', '', '']);
close('duration is 0 when the form was never touched', rec2.d, 0);
eq('empty questionnaire never submits', C.formStep({ questions: [] }, C.newState({ questions: [] }, 'page'), 'submit', 1), null);

/* ---- form HTML ---- */
const evil = { title: '<b>x</b>', intro: '"><script>alert(1)</script>', mode: 'page', questions: [C.makeQ('single', '<img src=x onerror=1>', { options: ['"><i>', 'ب'] })] };
const fh = C.formHTML(evil, C.newState(evil, 'page'));
ok('form escapes title', fh.includes('&lt;b&gt;x&lt;/b&gt;') && !fh.includes('<b>x</b>'));
ok('form escapes question and options', !fh.includes('<img') && !fh.includes('<i>') && !fh.includes('<script'));
const sh = C.formHTML(def, Object.assign(C.newState(def, 'step'), { step: 5 }));
eq('step mode shows one question', (sh.match(/data-collect-q=/g) || []).length, 1);
eq('nps renders 11 radios', (sh.match(/type="radio"/g) || []).length, 11);
ok('progress line', sh.includes('السؤال 6 من 8'));
eq('page mode shows all questions', (C.formHTML(def, C.newState(def, 'page')).match(/data-collect-q=/g) || []).length, 8);
ok('checked state is rendered', C.questionHTML(def.questions[1], 1, 'راضٍ', '').includes('value="راضٍ" checked'));
ok('error is rendered', C.questionHTML(def.questions[1], 1, '', 'هذا السؤال مطلوب').includes('collect-err'));

/* ---- lints ---- */
const msgs = d => C.lint(d).map(x => x.q + ':' + x.level);
eq('example questionnaire is clean', C.lint(def), []);
const has = (d, q, part) => C.lint(d).some(x => x.q === q && x.msg.includes(part));
const mk = (qs, o) => Object.assign({ title: 'ع', intro: 'تمهيد', mode: 'step', questions: [C.makeQ('consent', 'أوافق', { required: true })].concat(qs) }, o);
ok('no questions', has({ title: 'ع', intro: 'ت', questions: [] }, -1, 'لا توجد أسئلة'));
ok('no title', has(mk([], { title: ' ' }), -1, 'بلا عنوان'));
ok('no intro', has(mk([], { intro: '' }), -1, 'نص تمهيدي'));
ok('no consent box', has({ title: 'ع', intro: 'ت', questions: [C.makeQ('short', 'ما رأيك؟')] }, -1, 'خانة موافقة'));
ok('optional consent', has({ title: 'ع', intro: 'ت', questions: [C.makeQ('consent', 'أوافق')] }, -1, 'غير مطلوبة'));
ok('empty text', has(mk([C.makeQ('short', '')]), 1, 'فارغ'));
const w25 = Array.from({ length: 25 }, (_, i) => 'كلمة' + i).join(' ');
ok('25 words is fine', !has(mk([C.makeQ('short', w25)]), 1, 'طويل'));
ok('26 words is long', has(mk([C.makeQ('short', w25 + ' زائدة')]), 1, '26 كلمة'));
ok('leading: ألا توافق', has(mk([C.makeQ('likert', 'ألا توافق على أن الخدمة ممتازة؟')]), 1, 'موحية'));
ok('leading: من الواضح أن', has(mk([C.makeQ('likert', 'من الواضح أن الخدمة تحسنت')]), 1, 'موحية'));
ok('neutral wording passes', !has(mk([C.makeQ('likert', 'الخدمة تحسنت هذا العام')]), 1, 'موحية'));
ok('two questions in one', has(mk([C.makeQ('short', 'ما رأيك في السعر؟ وما رأيك في الجودة؟')]), 1, 'أكثر من سؤال'));
ok('personal data', has(mk([C.makeQ('short', 'ما رقم جوالك؟')]), 1, 'شخصي'));
ok('duplicate ignores diacritics and punctuation', has(mk([C.makeQ('short', 'ما رأيك في الخدمة؟'), C.makeQ('long', 'ما رأيكَ في الخدمة')]), 2, 'يطابق السؤال 2'));
ok('one option', has(mk([C.makeQ('single', 'اختر', { options: ['أ'] })]), 1, 'خيارين'));
ok('semicolon in option', has(mk([C.makeQ('multi', 'اختر', { options: ['أ؛ب', 'ج'] })]), 1, 'فاصلة منقوطة'));
ok('more than 40 questions', has(mk(Array.from({ length: 40 }, (_, i) => C.makeQ('short', 'سؤال رقم ' + i))), -1, '41'));
ok('exactly 40 is fine', !C.lint(mk(Array.from({ length: 39 }, (_, i) => C.makeQ('short', 'سؤال رقم ' + i)))).some(x => x.msg.includes('40 سؤالاً')));
ok('too many long-text questions', has(mk([1, 2, 3, 4].map(i => C.makeQ('long', 'اشرح ' + i))), -1, 'نصية طويلة'));
eq('levels', msgs(mk([C.makeQ('short', ''), C.makeQ('single', 'اختر', { options: [] })])), ['1:bad', '2:bad']);

/* ---- definition export / import ---- */
const ex = C.exportDef(def);
eq('export header', [ex.format, ex.version, ex.questions.length], ['mostabeen-questionnaire', 1, 8]);
ok('export drops internal ids', ex.questions.every(q => !('id' in q)));
const back = C.normalizeDef(JSON.parse(JSON.stringify(ex)));
eq('import round trip', C.exportDef(back), ex);
ok('imported ids are unique', new Set(back.questions.map(q => q.id)).size === 8);
eq('not a questionnaire', [C.normalizeDef(null), C.normalizeDef([]), C.normalizeDef({ title: 'x' }), C.normalizeDef('x')], [null, null, null, null]);
const dirty = C.normalizeDef({ title: 5, intro: null, mode: 'weird', questions: [null, { type: 'bogus', text: 'x' }, { type: 'likert', text: ' س ', family: 9 }, { type: 'single', text: 'خ', options: [' أ ', 'أ', '', 7, null] }, { type: 'multi', text: 'م', options: 'no' }] });
eq('import cleans bad input', C.exportDef(dirty), { format: 'mostabeen-questionnaire', version: 1, title: '5', intro: '', mode: 'step', questions: [
  { type: 'likert', text: 'س', required: false, family: 0 }, { type: 'single', text: 'خ', required: false, options: ['أ', '7'] }, { type: 'multi', text: 'م', required: false, options: [] }] });
ok('storage key depends on the questions', C.storeKey(def) !== C.storeKey(Object.assign({}, def, { questions: def.questions.slice(1) })));
ok('storage key is stable', C.storeKey(def) === C.storeKey(C.normalizeDef(C.exportDef(def))) && /^mostabeen-collect-[0-9a-z]+$/.test(C.storeKey(def)));

/* ---- standalone page: self-contained, safe, and its script runs ---- */
const page = C.standaloneHTML(evil);
ok('page is RTL Arabic', page.includes('<html dir="rtl" lang="ar">'));
ok('page has no external references', !/<[^>]+\s(src|href|action)\s*=|https?:\/\/|@import|fetch\(|XMLHttpRequest|sendBeacon/i.test(C.standaloneHTML(def)) && !/[:\s,]url\(/.test(C.standaloneHTML(def)));
eq('page has exactly one script block', [(page.match(/<script/g) || []).length, (page.match(/<\/script>/g) || []).length], [1, 1]);
ok('page title escaped', page.includes('<title>&lt;b&gt;x&lt;/b&gt;</title>'));
// Run the page script against a minimal fake DOM: it must define the shared functions and draw the form.
function runPage(html, stored){
  const js = html.match(/<script>([\s\S]*)<\/script>/)[1], els = {}, mem = Object.assign({}, stored);
  const el = id => els[id] || (els[id] = { id, innerHTML: '', textContent: '', className: '', h: {}, addEventListener(k, f){ this.h[k] = f; }, querySelectorAll: () => [], querySelector: () => null });
  const ctx = { document: { getElementById: el }, localStorage: { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); } }, Date, JSON, Math, setTimeout };
  vm.runInNewContext(js, ctx);
  return { els, mem, ctx };
}
const run = runPage(C.standaloneHTML(def));
ok('standalone script draws the intro', run.els['collect-form'].innerHTML.includes('استبانة رضا المستفيدين') && run.els['collect-form'].innerHTML.includes('data-collect-act="start"'));
eq('standalone count starts at 0', String(run.els['collect-count'].textContent), '0');
// Drive it: start, then force answers through the click handler by pre-filling state is not possible from outside,
// so use page mode and a fake root that reports no rendered questions; required answers then block the submit.
const pageDef = Object.assign({}, def, { mode: 'page', questions: [C.makeQ('short', 'ملاحظة')] });
const run2 = runPage(C.standaloneHTML(pageDef));
run2.els['collect-form'].h.click({ target: { closest: () => ({ getAttribute: () => 'submit' }) } });
const key = C.storeKey(C.normalizeDef(C.exportDef(pageDef)));
eq('standalone submit stores one record under the questionnaire key', JSON.parse(run2.mem[key]).map(r => r.a), [['']]);
eq('standalone count after submit', String(run2.els['collect-count'].textContent), '1');
ok('standalone shows thanks', run2.els['collect-form'].innerHTML.includes('شكراً لك'));
const run3 = runPage(C.standaloneHTML(pageDef), { [key]: JSON.stringify([{ t: 'a', d: 1, a: ['x'] }, { bad: 1 }, null]) });
eq('standalone reloads stored records and drops malformed ones', String(run3.els['collect-count'].textContent), '1');
const run4 = (() => { const js = C.standaloneHTML(pageDef).match(/<script>([\s\S]*)<\/script>/)[1], els = {};
  const el = id => els[id] || (els[id] = { innerHTML: '', textContent: '', className: '', addEventListener(){}, querySelectorAll: () => [], querySelector: () => null });
  vm.runInNewContext(js, { document: { getElementById: el }, localStorage: { getItem(){ throw new Error('denied'); }, setItem(){ throw new Error('denied'); } }, Date, JSON, Math, setTimeout }); return els; })();
ok('standalone survives blocked storage and says so', run4['collect-store'].className === 'collect-err' && run4['collect-store'].textContent.includes('تعذّر الحفظ الدائم'));

/* ---- importance / severity weights ---- */
eq('weightTag both', C.weightTag({ importance: 4, severity: 5 }), ' [أهمية 4|خطورة 5]');
eq('weightTag one', [C.weightTag({ importance: 2 }), C.weightTag({ severity: 1 }), C.weightTag({})], [' [أهمية 2]', ' [خطورة 1]', '']);
eq('parseHeader both', C.parseHeader('السرعة [أهمية 4|خطورة 5]'), { name: 'السرعة', w: { importance: 4, severity: 5 } });
eq('parseHeader severity only', C.parseHeader('س [خطورة 3]'), { name: 'س', w: { severity: 3 } });
eq('parseHeader none', C.parseHeader('س [ملاحظة]'), { name: 'س [ملاحظة]', w: null });
eq('parseHeader out of range', C.parseHeader('س [أهمية 7]').w, null);
const wdef = { title: 'و', intro: '', mode: 'step', questions: [C.makeQ('likert', 'أ', { importance: 4, severity: 5 }), C.makeQ('short', 'ب', { importance: 9, severity: '2' })] };
eq('makeQ keeps only 1-5', [wdef.questions[0].importance, wdef.questions[1].importance, wdef.questions[1].severity], [4, undefined, 2]);
const wt = C.tableRows(wdef, [{ t: 't', d: 1, a: ['موافق', 'x'] }]);
eq('headers carry weights', wt[0].slice(2), ['أ [أهمية 4|خطورة 5]', 'ب [خطورة 2]']);
eq('stripHeaders', C.stripHeaders(wt[0]), { names: ['وقت الإرسال', 'مدة الإجابة (ثانية)', 'أ', 'ب'], weights: { 'أ': { importance: 4, severity: 5 }, 'ب': { severity: 2 } } });
eq('header round trip through CSV', C.stripHeaders(parseCSV(C.toCSV(wt))[0]).weights, { 'أ': { importance: 4, severity: 5 }, 'ب': { severity: 2 } });
const wex = C.exportDef(wdef);
eq('JSON keeps weights', [wex.questions[0].importance, wex.questions[0].severity, wex.questions[1].severity], [4, 5, 2]);
eq('JSON weights round trip', C.exportDef(C.normalizeDef(JSON.parse(JSON.stringify(wex)))), wex);
ok('standalone page writes weighted headers', C.standaloneHTML(wdef).includes('function weightTag'));

/* ---- SurveyDef contract ---- */
const sv = C.toSurvey(def);
eq('survey family names', sv.questions.filter(q => q.type === 'likert').map(q => q.family), ['satisfy', 'agree']);
ok('survey has ids and no mode', sv.questions.every(q => typeof q.id === 'string') && !('mode' in sv));
const gen = { title: 'مولدة', intro: 'ت', questions: [{ id: 'g1', type: 'likert', family: 'freq', text: 'س', required: true, section: 'أ', importance: 3, severity: 4, source: { file: 'f.docx', excerpt: 'مقتطف' } }] };
const nd = C.normalizeDef(gen);
eq('family name accepted', nd.questions[0].family, 2);
eq('section/source/weights kept', [nd.questions[0].section, nd.questions[0].source, nd.questions[0].importance, nd.questions[0].severity], ['أ', { file: 'f.docx', excerpt: 'مقتطف' }, 3, 4]);
const sv2 = C.toSurvey(nd); delete sv2.questions[0].id; const g2 = JSON.parse(JSON.stringify(gen)); delete g2.questions[0].id;
const srt = o => JSON.parse(JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v));
eq('SurveyDef round trip', srt(sv2), srt(g2));

done();
