// File-preparation rules (src/modules/10-ingest.js): multi-row headers and multi-select questions.
// Run: node tests/ingest.test.js
const { close, ok, done } = require('./helpers');
const I = require('../src/modules/10-ingest.js');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ---------- Qualtrics: three header rows ---------- */
const qx = [
  ['StartDate', 'EndDate', 'ResponseId', 'Q1', 'Q2_1', 'Q2_2', 'Q3', 'Q4'],
  ['Start Date', 'End Date', 'Response ID', 'ما جنسك؟', 'قيّم العبارات - الراتب', 'قيّم العبارات - المدير', '', 'ملاحظات'],
  ['{"ImportId":"startDate","timeZone":"Z"}', '{"ImportId":"endDate"}', '{"ImportId":"_recordId"}', '{"ImportId":"QID1"}', '{"ImportId":"QID2_1"}', '{"ImportId":"QID2_2"}', '{"ImportId":"QID3"}', '{"ImportId":"QID4_TEXT"}'],
  ['2026-01-01 10:00', '2026-01-01 10:05', 'R_1', 'ذكر', '4', '5', 'x', 'جيد'],
  ['2026-01-02 10:00', '2026-01-02 10:05', 'R_2', 'أنثى', '3', '2', 'y', ''],
];
let r = I.fixQualtrics(qx);
ok('qualtrics detected', !!r);
ok('qualtrics header = question text, code when empty', same(r.rows[0], ['Start Date', 'End Date', 'Response ID', 'ما جنسك؟', 'قيّم العبارات - الراتب', 'قيّم العبارات - المدير', 'Q3', 'ملاحظات']));
ok('qualtrics drops exactly two rows', r.rows.length === 3 && r.rows[1][2] === 'R_1' && r.rows[2][2] === 'R_2');
ok('qualtrics step', r.step.kind === 'qualtrics' && r.step.dropped === 2);
ok('qualtrics input untouched', qx.length === 5 && qx[0][0] === 'StartDate');
// repeated question text keeps the code so that names stay unique
const qxDup = [['Q1', 'Q2', 'Q3'], ['التوقيت', 'التوقيت', 'العمر'], ['{"ImportId":"QID1"}', '{"ImportId":"QID2"}', '{"ImportId":"QID3"}'], ['1', '2', '3'], ['4', '5', '6']];
r = I.fixQualtrics(qxDup);
ok('qualtrics duplicate text keeps codes', same(r.rows[0], ['التوقيت [Q1]', 'التوقيت [Q2]', 'العمر']) && new Set(r.rows[0]).size === 3);
// two-row variant without the ImportId row
const qx2 = [['StartDate', 'EndDate', 'Status', 'Finished', 'Q1', 'Q2_1'], ['Start Date', 'End Date', 'Status', 'Finished', 'ما رأيك؟', 'الخدمة - السرعة'], ['2026-01-01', '2026-01-01', '0', '1', 'جيد', '4'], ['2026-01-02', '2026-01-02', '0', '1', 'سيئ', '2'], ['2026-01-03', '2026-01-03', '0', '1', 'جيد', '5']];
r = I.fixQualtrics(qx2);
ok('qualtrics two-row variant', !!r && r.step.dropped === 1 && r.rows.length === 4 && r.rows[0][4] === 'ما رأيك؟' && r.rows[1][4] === 'جيد');
// negatives
const plain = [['id', 'gender', 'score', 'note'], ['1', 'ذكر', '4', 'جيد'], ['2', 'أنثى', '5', ''], ['3', 'ذكر', '2', 'سيئ'], ['4', 'أنثى', '3', 'مقبول']];
ok('plain table: not qualtrics', I.fixQualtrics(plain) === null);
ok('plain table: not two-row', I.fixTwoRow(plain) === null);
const codesOnly = [['Q1', 'Q2', 'Q3', 'Q4'], ['نعم', 'لا', 'نعم', 'ربما'], ['لا', 'لا', 'نعم', 'نعم'], ['نعم', 'نعم', 'لا', 'ربما']];
ok('code headers followed by data: untouched', I.fixQualtrics(codesOnly) === null && I.clean(codesOnly).log.steps.length === 0);
const jsonCol = [['id', 'payload'], ['1', '{"ImportId":"a"}'], ['2', 'x'], ['3', 'y'], ['4', 'z']];
ok('a single JSON-looking cell is not a Qualtrics row', I.fixQualtrics(jsonCol) === null);

/* ---------- SurveyMonkey: two header rows ---------- */
const sm = [
  ['Respondent ID', 'Start Date', 'ما جنسك؟', 'ما القنوات التي تستخدمها؟', '', '', 'ملاحظاتك'],
  ['', '', 'Response', 'البريد', 'الهاتف', 'Other (please specify)', 'Open-Ended Response'],
  ['101', '2026-01-01', 'ذكر', 'البريد', '', '', 'لا شيء'],
  ['102', '2026-01-02', 'أنثى', 'البريد', 'الهاتف', '', ''],
  ['103', '2026-01-03', 'أنثى', '', 'الهاتف', 'فاكس', 'جيد'],
  ['104', '2026-01-04', 'ذكر', '', '', '', ''],
];
r = I.fixTwoRow(sm);
ok('surveymonkey detected', !!r);
ok('surveymonkey combined header', same(r.rows[0], ['Respondent ID', 'Start Date', 'ما جنسك؟', 'ما القنوات التي تستخدمها؟ — البريد', 'ما القنوات التي تستخدمها؟ — الهاتف', 'ما القنوات التي تستخدمها؟ — Other (please specify)', 'ملاحظاتك']));
ok('surveymonkey keeps every data row', r.rows.length === 5 && r.rows[1][0] === '101' && r.rows[4][0] === '104');
ok('surveymonkey step', r.step.kind === 'tworow' && r.step.groups === 1 && r.step.merged === 3);
// matrix question, no "Response" token, every column grouped
const smMatrix = [['قيّم الخدمة', '', '', 'قيّم المكان', ''], ['السرعة', 'الدقة', 'اللطف', 'النظافة', 'الهدوء'], ['جيد', 'ممتاز', 'جيد', 'ضعيف', 'جيد'], ['ممتاز', 'جيد', 'جيد', 'جيد', 'ممتاز'], ['ضعيف', 'جيد', 'ممتاز', 'جيد', 'جيد']];
r = I.fixTwoRow(smMatrix);
ok('matrix two-row header', !!r && r.rows[0][1] === 'قيّم الخدمة — الدقة' && r.rows[0][4] === 'قيّم المكان — الهدوء' && r.rows.length === 4);
// negatives: an unnamed column is not a merged cell when the row below is data
const blankHead = [['id', 'الاسم', '', 'الدرجة'], ['1', 'سارة', 'أ', '90'], ['2', 'علي', 'ب', '80'], ['3', 'منى', 'أ', '70'], ['4', 'زيد', 'ب', '60']];
ok('blank header + numeric data row: untouched', I.fixTwoRow(blankHead) === null);
const blankHeadText = [['القسم', 'المدينة', '', 'الرأي'], ['المبيعات', 'الرياض', 'شمال', 'جيد'], ['التسويق', 'جدة', 'غرب', 'سيئ'], ['المبيعات', 'جدة', 'غرب', 'جيد'], ['التسويق', 'الرياض', 'شمال', 'جيد']];
ok('blank header + text data row: untouched', I.fixTwoRow(blankHeadText) === null);
const allGroupedData = [['أ', '', 'ب', ''], ['جيد', 'سيئ', 'جيد', 'ممتاز'], ['سيئ', 'جيد', 'ممتاز', 'جيد'], ['جيد', 'جيد', 'سيئ', 'سيئ'], ['ممتاز', 'سيئ', 'جيد', 'جيد']];
ok('first data row repeats column values: untouched', I.fixTwoRow(allGroupedData) === null);
const blankBelow = [['س١', '', 'س٢'], ['أ', '', 'ج'], ['x', 'y', 'z'], ['x', 'y', 'z'], ['x', 'y', 'z']];
ok('merged column without option text: untouched', I.fixTwoRow(blankBelow) === null);

/* ---------- already-split multi-select ---------- */
const afterHead = I.fixTwoRow(sm).rows;
r = I.fixSplit(afterHead);
ok('split form detected', !!r && r.step.questions.length === 1 && r.step.questions[0].options === 2);
ok('split header renamed', r.rows[0][3] === 'ما القنوات التي تستخدمها؟: البريد' && r.rows[0][4] === 'ما القنوات التي تستخدمها؟: الهاتف');
ok('split values', same(r.rows.slice(1).map(x => [x[3], x[4]]), [['نعم', 'لا'], ['نعم', 'نعم'], ['لا', 'نعم'], ['', '']]));
ok('split: "other" text kept, row with only "other" counts as answered', r.rows[3][5] === 'فاكس' && r.step.questions[0].answered === 3);
ok('split input untouched', afterHead[1][3] === 'البريد');
// negatives
const oneValued = [['البلد: الاسم', 'البلد: الرمز', 'x'], ['السعودية', 'SA', '1'], ['السعودية', 'SA', '2'], ['السعودية', 'SA', '3']];
ok('constant columns whose value is not the option label: untouched', I.fixSplit(oneValued) === null);
const single = [['س: أ', 'ملاحظة'], ['أ', 'x'], ['', 'y'], ['أ', 'z']];
ok('a lone option column is not a group', I.fixSplit(single) === null);
const likert = [['الرضا — الراتب', 'الرضا — المدير'], ['موافق', 'محايد'], ['محايد', 'موافق'], ['موافق', 'موافق']];
ok('matrix columns with real answers: untouched', I.fixSplit(likert) === null);

/* ---------- multi-select packed in one cell (reference counts: pandas Series.str.get_dummies) ---------- */
const MS = ["", "الهاتف", "البريد الإلكتروني", "", "", "", "البريد الإلكتروني", "البريد الإلكتروني; الاجتماعات; لوحة الإعلانات", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; الهاتف", "", "لوحة الإعلانات; الهاتف", "الاجتماعات; لوحة الإعلانات; الهاتف", "", "الهاتف", "", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة", "لوحة الإعلانات", "", "", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; الهاتف", "الاجتماعات; الهاتف", "البريد الإلكتروني; تطبيق المحادثة", "البريد الإلكتروني; الاجتماعات", "البريد الإلكتروني; لوحة الإعلانات", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "الاجتماعات; لوحة الإعلانات; الهاتف", "", "", "البريد الإلكتروني", "الهاتف", "تطبيق المحادثة; لوحة الإعلانات", "البريد الإلكتروني; الاجتماعات", "", "الاجتماعات", "الاجتماعات; لوحة الإعلانات", "البريد الإلكتروني; لوحة الإعلانات", "لوحة الإعلانات", "البريد الإلكتروني; الاجتماعات; لوحة الإعلانات; الهاتف", "تطبيق المحادثة", "الاجتماعات; الهاتف", "", "", "البريد الإلكتروني", "تطبيق المحادثة; الهاتف", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; لوحة الإعلانات", "", "الاجتماعات; تطبيق المحادثة", "البريد الإلكتروني; الاجتماعات", "البريد الإلكتروني; تطبيق المحادثة; الهاتف", "الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "", "البريد الإلكتروني; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "البريد الإلكتروني; الاجتماعات; لوحة الإعلانات", "البريد الإلكتروني; الاجتماعات; تطبيق المحادثة; لوحة الإعلانات; الهاتف", "الاجتماعات; تطبيق المحادثة; لوحة الإعلانات", "تطبيق المحادثة; لوحة الإعلانات"];
const REF = { counts: { 'الاجتماعات': 24, 'البريد الإلكتروني': 23, 'الهاتف': 20, 'تطبيق المحادثة': 19, 'لوحة الإعلانات': 22 }, answered: 43 };
const table = d => [['id', 'القنوات', 'العمر']].concat(MS.map((c, i) => [String(i + 1), c.split('; ').join(d), String(20 + i % 30)]));
for (const [label, d] of [['semicolon', '; '], ['comma', ', '], ['pipe', '|'], ['arabic comma', '، '], ['newline', '\n']]) {
  r = I.expandMulti(table(d));
  ok(`multi ${label}: detected`, !!r && r.step.questions.length === 1);
  if (!r) continue;
  const head = r.rows[0];
  ok(`multi ${label}: original dropped, 5 option columns`, head.length === 7 && head[0] === 'id' && head[6] === 'العمر' && !head.includes('القنوات'));
  for (const o in REF.counts) { const j = head.indexOf('القنوات: ' + o); close(`multi ${label}: count ${o}`, j < 0 ? NaN : r.rows.slice(1).filter(x => x[j] === 'نعم').length, REF.counts[o], 0); }
  const j0 = head.indexOf('القنوات: الهاتف');
  close(`multi ${label}: answered`, r.rows.slice(1).filter(x => x[j0] !== '').length, REF.answered, 0);
  close(`multi ${label}: logged answered`, r.step.questions[0].answered, REF.answered, 0);
  ok(`multi ${label}: blank stays blank, other columns intact`, r.rows[1][j0] === '' && r.rows[2][j0] === 'نعم' && r.rows[3][j0] === 'لا' && r.rows[2][0] === '2' && r.rows[2][6] === '21');
}
// negatives
const col = vs => [['id', 'x']].concat(vs.map((v, i) => [String(i + 1), v]));
const rep = (vs, k) => Array.from({ length: k * vs.length }, (_, i) => vs[i % vs.length]);
const neg = (name, vs) => ok('no misfire: ' + name, I.detectMulti(vs) === null && I.expandMulti(col(vs)) === null);
neg('free text', ['الخدمة جيدة، لكن الانتظار طويل', 'أقترح زيادة الموظفين، وتمديد الدوام', 'لا ملاحظات', 'المكان نظيف، والتعامل راقٍ', 'السعر مرتفع، والجودة متوسطة', 'شكراً لكم', 'أتمنى تطبيقاً للجوال، وموقعاً أسرع', 'كل شيء ممتاز', 'التأخير متكرر، ولا أحد يرد', 'جيد']);
neg('city, country addresses', rep(['الرياض, السعودية', 'جدة, السعودية', 'الدمام, السعودية', 'دبي, الإمارات', 'أبوظبي, الإمارات', 'القاهرة, مصر'], 4));
neg('street addresses', ['12 King Rd, Riyadh', '7 Olaya St, Riyadh', '3 Palm Ave, Jeddah', '44 Sea Rd, Jeddah', '9 Hill St, Abha', '21 Park Ln, Dammam', '5 Gate Rd, Mecca', '18 Oak St, Taif']);
neg('names "last, first"', ['العتيبي, سارة', 'القحطاني, علي', 'الحربي, منى', 'الشهري, زيد', 'العتيبي, نورة', 'الدوسري, فهد', 'المطيري, ريم', 'الغامدي, سعد']);
neg('thousands separators', ['1,200', '3,450', '12,000', '1,200', '950', '7,125', '3,450', '22,300', '1,000,000', '640']);
neg('decimal commas', ['3,5', '4,25', '2,5', '3,5', '4', '1,75', '3,5', '2,5']);
neg('single choice with a comma inside the label', rep(['نعم، دائماً', 'لا، أبداً', 'أحياناً', 'نعم، دائماً'], 5));
neg('plain categorical', rep(['ذكر', 'أنثى'], 10));
neg('dates and times', rep(['2026-01-01 10:00', '2026-01-02 11:30', '01/02/2026, 10:00'], 4));
neg('too few rows', ['أ; ب', 'أ', 'ب', 'أ; ب']);
neg('emails separated by semicolons', ['a@x.com; b@x.com', 'c@x.com', 'd@x.com; e@x.com; f@x.com', 'g@x.com', 'h@x.com; i@x.com', 'j@x.com', 'k@x.com', 'l@x.com; m@x.com']);
// thousands separators inside a real comma list are not split points
r = I.detectMulti(rep(['أقل من 5,000, من 5,000 إلى 10,000', 'أقل من 5,000', 'من 5,000 إلى 10,000', 'أكثر من 10,000, أقل من 5,000', 'أكثر من 10,000'], 3));
ok('comma list keeps 5,000 intact', !!r && r.options.length === 3 && r.options.includes('أقل من 5,000'));

/* ---------- whole pipeline ---------- */
r = I.clean(sm);
ok('pipeline SM: header then split', same(r.log.steps.map(s => s.kind), ['tworow', 'split']) && r.rows.length === 5 && r.log.before.rows === 6 && r.log.after.rows === 5 && r.log.before.cols === 7 && r.log.after.cols === 7);
const qxMulti = [['ResponseId', 'Q1', 'Q2'], ['Response ID', 'القنوات', 'العمر'], ['{"ImportId":"_recordId"}', '{"ImportId":"QID1"}', '{"ImportId":"QID2"}']].concat(MS.map((c, i) => ['R_' + i, c.split('; ').join(','), String(20 + i % 30)]));
r = I.clean(qxMulti);
ok('pipeline Qualtrics + multi-select', same(r.log.steps.map(s => s.kind), ['qualtrics', 'expand']) && r.rows.length === 61 && r.log.after.cols === 7 && r.rows[0].includes('القنوات: الهاتف'));
r = I.clean(plain);
ok('pipeline: nothing to do returns the same rows', r.rows === plain && r.log.steps.length === 0);
ok('pipeline: tiny input is returned as is', I.clean([['a'], ['1']]).log.steps.length === 0);
/* ---------- reviewer regressions ---------- */
// an unnamed column over free text (names) is not a merged header: the first data row must survive
const namesTbl = [['name', '', 'comment'], ['Ali', 'Hassan', ''], ['Sara', 'Omar', 'good'], ['Mona', 'Zaid', 'bad'], ['Reem', 'Saad', 'ok']];
ok('unnamed column over names: first data row kept', I.fixTwoRow(namesTbl) === null && I.clean(namesTbl).rows === namesTbl);
// "title, department": every word keeps its position, so it is not a multi-select
neg('job title, department', rep(['Manager, Sales', 'Manager, HR', 'Director, Sales', 'Director, HR', 'Analyst, IT', 'Analyst, Sales', 'Analyst', 'Manager'], 3));
neg('links separated by semicolons', rep(['https://a.sa; https://b.sa', 'https://a.sa', 'https://b.sa', 'https://b.sa; https://c.sa', 'https://c.sa'], 3));
// letter case does not create a second option; the first spelling is the label
r = I.expandMulti(col(rep(['Email;Phone', 'email ; phone', 'Email', 'Phone', 'Email; SMS', 'SMS'], 3)));
ok('options are case-insensitive', !!r && same(r.rows[0], ['id', 'x: Email', 'x: Phone', 'x: SMS']) && same(r.rows[2], ['2', 'نعم', 'نعم', 'لا']));
close('case-insensitive count Email', r.rows.slice(1).filter(x => x[1] === 'نعم').length, 12, 0);
// Qualtrics two-row export whose question codes were renamed by the author
const qxRen = [['StartDate', 'EndDate', 'Finished', 'RecordedDate', 'Age', 'Sat_1'], ['Start Date', 'End Date', 'Finished', 'Recorded Date', 'How old are you?', 'Satisfaction - Pay'], ['2026-01-01', '2026-01-01', 'True', '2026-01-01', '33', '4'], ['2026-01-02', '2026-01-02', 'True', '2026-01-02', '41', '2']];
r = I.fixQualtrics(qxRen);
ok('qualtrics two-row with renamed codes', !!r && r.step.dropped === 1 && r.rows.length === 3 && r.rows[0][4] === 'How old are you?' && r.rows[1][4] === '33');
// a data row is never taken for a header: metadata names followed directly by data
const qxData = [['StartDate', 'EndDate', 'Finished', 'RecordedDate', 'Age'], ['2026-01-01', '2026-01-01', 'True', '2026-01-01', '33'], ['2026-01-02', '2026-01-02', 'True', '2026-01-02', '41'], ['2026-01-03', '2026-01-03', 'False', '2026-01-03', '29']];
ok('qualtrics names + data: untouched', I.fixQualtrics(qxData) === null && I.clean(qxData).rows === qxData);
// second pass over prepared rows changes nothing
const once = I.clean(table('; ')), twice = I.clean(once.rows);
ok('idempotent', twice.log.steps.length === 0 && twice.rows === once.rows);
// sparse / odd rows do not throw
const holes = [['a', 'b']]; holes[3] = ['1', 'x']; holes[5] = ['2', 'y'];
let threw = false; try { I.clean(holes); I.clean([[1, null], [2, 3], [4, undefined], [5, 6]]); } catch (e) { threw = true; }
ok('sparse and numeric rows do not throw', !threw);
done();
