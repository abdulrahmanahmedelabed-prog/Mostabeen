// Tests for src/modules/42-audit.js. Reference rates computed independently in python3:
// items (status, severity) = c5 p4 n3 na5 u2 c1 n5 -> rate 0.5, weighted 0.4444444444444444, coverage 6/7 (N/A counts as inspected).
const { close, ok, done } = require('./helpers');
const A = require('../src/modules/42-audit.js');

// requirement extraction, Arabic and English, with references
const doc = { name: 't', blocks: [
  { t: 'h', level: 1, text: 'المادة 12: المشتريات' },
  { t: 'p', text: 'يجب الحصول على ثلاثة عروض أسعار قبل الشراء. هذه جملة وصفية عادية بلا إلزام.', page: 3 },
  { t: 'p', text: '3.2 لا يجوز صرف أي مبلغ دون موافقة المدير المالي.', page: 4 },
  { t: 'p', text: 'على الموظف أن يبلّغ عن الحوادث الأمنية خلال 24 ساعة وفق البند 7.1.' },
  { t: 'h', level: 2, text: 'Security' },
  { t: 'p', text: 'Users shall change passwords every 90 days. The office is open daily. Staff may not share accounts (Section 4.3).' }] };
const r = A.extractRequirements(doc);
ok('extract count', r.length === 5);
ok('ar ref from heading', r[0].ref === 'المادة 12' && r[0].cat === 'المشتريات' && r[0].page === 3);
ok('para numbered ref', r[1].ref === 'البند 3.2');
ok('prohibition financial severity higher', r[1].sev > r[0].sev && r[1].sev >= 4);
ok('evidence approval', /موافقة/.test(r[1].evidence));
ok('ala-an pattern + inline ref', r[2].ref === 'البند 7.1' && r[2].method === 'عيّنة' && /24 ساعة/.test(r[2].crit));
ok('english shall', /shall change/.test(r[3].req) && r[3].cat === 'Security');
ok('english may not + section', r[4].ref === 'Section 4.3' && r[4].sev >= 3);
ok('non requirement', !A.isRequirement('The office is open daily.') && !A.isRequirement('يحق للموظف العمل عن بعد'));

// status parsing
const S = (v, sc) => A.parseStatus(v, sc);
ok('st ar', S('مطابق') === 'c' && S('غير مطابق') === 'n' && S('مطابق جزئياً') === 'p' && S('جزئي') === 'p' && S('لا ينطبق') === 'na');
ok('st yes/no', S('نعم') === 'c' && S('لا') === 'n' && S('Yes') === 'c' && S('No') === 'n');
ok('st symbols', S('✓') === 'c' && S('✗') === 'n' && S('N/A') === 'na');
ok('st en', S('Compliant') === 'c' && S('Non-compliant') === 'n' && S('Partially compliant') === 'p');
ok('st 012', S('2') === 'c' && S('1') === 'p' && S('0') === 'n' && S('٢') === 'c');
ok('st 01', S('1', '01') === 'c' && S('0', '01') === 'n');
ok('st pct', S('100%') === 'c' && S('50%') === 'p' && S('0%') === 'n' && S('0.6', 'pct') === 'p');
ok('st empty/unknown', S('') === 'u' && S('لم يُفحص') === 'u' && S('موافق بشدة') === null && S('7') === null);

// weighted rate math
const mk = (st, sev) => ({ status: st, sev });
const items = [mk('c', 5), mk('p', 4), mk('n', 3), mk('na', 5), mk('u', 2), mk('c', 1), mk('n', 5)];
const R = A.rates(items);
close('rate', R.rate, 0.5); close('weighted', R.weightedRate, 0.4444444444444444); close('coverage (N/A counts as inspected)', R.coverage, 6 / 7);
items[0].risk = 1; close('risk override', A.rates(items).weightedRate, (1 + 2 + 1) / (1 + 4 + 3 + 1 + 5)); delete items[0].risk;

// grades
ok('grades', A.gradeOf(.95) === 'A' && A.gradeOf(.85) === 'A' && A.gradeOf(.84) === 'B' && A.gradeOf(.7) === 'B' && A.gradeOf(.6) === 'C' && A.gradeOf(.45) === 'D' && A.gradeOf(.39) === 'E' && A.gradeOf(null) === null);

// analysis
const cl = { name: 'x', items: [
  { req: 'a', cat: 'X', sev: 5, status: 'n', due: '2026-11-01' }, { req: 'b', cat: 'X', sev: 4, status: 'n' }, { req: 'c', cat: 'Y', sev: 2, status: 'p' },
  { req: 'd', cat: 'Y', sev: 5, status: 'u' }, { req: 'e', cat: 'Y', sev: 3, status: 'c', critMet: 'n', crit: 'k' }] };
const an = A.analyse(cl, '2026-12-01');
ok('findings sorted', an.findings[0].req === 'a' && an.findings[0].priority === 10 && an.findings[0].overdue === 30 && an.findings[2].req === 'c');
ok('systemic', an.systemic.length === 1 && an.systemic[0].cat === 'X');
ok('capa blanks', an.capa.length === 3 && an.capa[0].rootCause === '' && an.capa[1].owner === '');
ok('checks', an.checks.some(c => /عالي الخطورة/.test(c.t)) && an.checks.some(c => /بلا ملاحظة دليل/.test(c.t)) && an.checks.some(c => /معيار القبول/.test(c.t)));
ok('crit fails', an.critFails.length === 1);
const same = A.analyse({ items: Array.from({ length: 6 }, () => ({ sev: 3, status: 'c', note: 'x' })) });
ok('identical statuses', same.checks.some(c => /الحالة نفسها/.test(c.t)) && same.grade === 'A');
const na = A.analyse({ items: [{ status: 'na' }, { status: 'na' }, { status: 'c', note: 'x' }, { status: 'c', note: 'y' }] });
ok('na >20%', na.checks.some(c => /لا ينطبق/.test(c.t)));

// import detection: positive
const pos = [['القسم', 'البند', 'الحالة', 'الخطورة', 'ملاحظات'], ['مالية', 'تسويات بنكية شهرية', 'مطابق', 'عالي', ''], ['مالية', 'مطابقة ثلاثية', 'غير مطابق', '5', 'x'], ['إدارية', 'ملفات الموظفين', 'جزئي', '3', ''], ['إدارية', 'محاضر', 'لا ينطبق', '2', '']];
const m = A.detectImport(pos); ok('detect pos', m && m.text === 1 && m.status === 2 && m.sev === 3 && m.cat === 0 && m.notes === 4);
const imp = A.importRows(pos, m, 'f'); ok('import rows', imp.items.length === 4 && imp.items[1].status === 'n' && imp.items[0].sev === 4 && imp.items[3].status === 'na');
const en = [['Requirement', 'Result'], ['Backups tested', 'Yes'], ['MFA on admin', 'No'], ['Patch SLA met', 'N/A'], ['Logs reviewed', '✓']];
ok('detect en', !!A.detectImport(en));
const num = [['Control description text', 'Score'], ['Backups are tested quarterly', '2'], ['MFA enabled for admins', '0'], ['Patching within SLA', '1'], ['x logs', '2']];
ok('detect numeric w/ header', A.detectImport(num) && A.detectImport(num).status === 1);
// negative: a Likert survey and a numeric table
const neg = [['id', 'القسم', 'رضاي عن العمل', 'NPS'], ['1', 'مالية', 'موافق بشدة', '9'], ['2', 'إدارية', 'محايد', '7'], ['3', 'مالية', 'موافق', '10'], ['4', 'تقنية', 'غير موافق', '3']];
ok('detect neg survey', A.detectImport(neg) === null);
ok('detect neg numeric', A.detectImport([['a', 'b'], ['1', '2'], ['3', '4'], ['5', '6'], ['7', '8']]) === null);

// templates
for (const k of Object.keys(A.TPL)){ const t = A.template(k); ok('tpl size ' + k, t.items.length >= 25 && t.items.length <= 60 && t.items.every(i => i.sev >= 1 && i.sev <= 5 && i.evidence && i.req)); }
for (const k of Object.keys(A.TECH)){ const t = A.template(k); ok('tech tpl ' + k, t.items.length >= 30 && t.items.every(i => i.crit) && t.domain); }
// reviewer regression: rates vs an independent Python computation on random statuses/severities
{ const st = ["c", "c", "n", "u", "n", "u", "na", "p", "n", "n", "n", "n", "n", "p", "c", "c", "p", "u", "c", "u", "p", "u", "u", "c", "u", "u", "n", "na", "u", "c", "na", "c", "c", "p", "na", "na", "c", "n", "p", "u", "na", "p", "c", "na", "u", "c", "u", "u", "p", "c"], sv = [4, 4, 1, 5, 1, 4, 2, 5, 3, 3, 4, 3, 4, 1, 4, 4, 4, 1, 3, 4, 5, 4, 2, 4, 1, 4, 1, 1, 1, 2, 3, 5, 2, 5, 5, 1, 2, 4, 1, 3, 4, 1, 1, 2, 1, 1, 5, 3, 3, 3], r = A.rates(st.map((s, i) => ({ status: s, sev: sv[i] })));
  close('py rate', r.rate, 0.5666666666666667, 1e-12); close('py weighted rate', r.weightedRate, 0.5852272727272727, 1e-12); close('py coverage', r.coverage, 0.74, 1e-12); }
done();
