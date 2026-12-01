const { ok, close, done } = require('./helpers');
const Q = require('../src/modules/41-qgen.js');
const h = (text, level = 1) => ({ t: 'h', level, text }), p = text => ({ t: 'p', text });
const ar = { name: 'سياسة', blocks: [h('سياسة العمل عن بُعد'),
  p('تهدف هذه السياسة إلى تنظيم العمل عن بُعد في الشركة. تسري السياسة على جميع الموظفين بدوام كامل.'),
  h('النطاق والأهلية', 2), p('يحق للموظف العمل عن بُعد يومين في الأسبوع بعد موافقة المدير المباشر.'),
  h('التجهيزات', 2), p('يلتزم الموظف باستخدام الحاسوب المحمول المصروف له من إدارة تقنية المعلومات فقط.'),
  h('أمن المعلومات', 2), p('يُمنع حفظ ملفات العمل على أجهزة شخصية. يجب على الموظف أن يبلغ عن الحوادث الأمنية خلال 24 ساعة. يمكن للعميل استخدام بوابة الخدمات الإلكترونية لتقديم الطلبات.')] };
const en = { name: 'Policy', blocks: [h('Security policy'), p('Employees must report security incidents within 24 hours.'),
  p('Staff must not share passwords with colleagues.'), p('The IT department is responsible for maintaining the access register.'), p('This policy aims to protect company information assets.')] };

// classification
let c = Q.classify('يلتزم الموظف باستخدام الحاسوب المحمول المصروف له فقط.');
ok('oblige-b', c && c.kind === 'oblige' && c.np.startsWith('استخدام'));
c = Q.classify('يُمنع حفظ ملفات العمل على أجهزة شخصية.'); ok('prohibit', c && c.kind === 'prohibit' && c.np.startsWith('حفظ'));
c = Q.classify('يحق للموظف العمل عن بُعد يومين في الأسبوع.'); ok('right', c && c.kind === 'right' && c.np.startsWith('العمل'));
c = Q.classify('تهدف هذه السياسة إلى تنظيم العمل عن بُعد.'); ok('goal', c && c.kind === 'goal' && c.np.startsWith('تنظيم'));
c = Q.classify('Staff must not share passwords with colleagues.'); ok('en prohibit', c && c.kind === 'prohibit');
c = Q.classify('Employees must report security incidents within 24 hours.'); ok('en oblige', c && c.kind === 'oblige' && c.np.startsWith('report'));
ok('en resp', Q.classify('The IT department is responsible for maintaining the register.').kind === 'resp');
ok('first person', Q.firstPerson('أن يبلغ الموظف عن الحوادث') === 'أن أبلغ عن الحوادث');

// transformation
const ob = Q.classify('يلتزم الموظف باستخدام الحاسوب المحمول.');
ok('emp oblige', Q.phrase(ob, 'emp').text === 'ألتزم باستخدام الحاسوب المحمول.' && Q.phrase(ob, 'emp').family === 'freq');
ok('exp oblige', /في الإدارة/.test(Q.phrase(ob, 'exp').text));
ok('cus none', Q.phrase(ob, 'cus') === null);
ok('emp prohibit no negation', Q.phrase(Q.classify('يُمنع حفظ ملفات العمل على أجهزة شخصية.'), 'emp').text === 'أتجنّب حفظ ملفات العمل على أجهزة شخصية.');
ok('en emp', Q.phrase(Q.classify('Employees must report security incidents within 24 hours.'), 'emp').text === 'I report security incidents within 24 hours.');

// extraction + weights
const ex = Q.extract(ar);
ok('sections', ex.sections.length === 4 && ex.sections[3].title === 'أمن المعلومات');
ok('services', ex.constructs.some(x => x.kind === 'service' && /بوابة/.test(x.np)));
const pr = ex.constructs.find(x => x.kind === 'prohibit'), w = Q.weights(pr, ex.sections[pr.sec]);
ok('prohibit severity 4', w.severity === 4);
const sec = ex.constructs.find(x => x.kind === 'oblige' && /الحوادث/.test(x.excerpt));
ok('risk word raises severity', Q.weights(sec, ex.sections[sec.sec]).severity === 4);
ok('importance range', ex.sections.every(s => s.imp >= 1 && s.imp <= 5) && Math.max(...ex.sections.map(s => s.imp)) === 5);
// centrality: 0.6*share+0.4*kwShare, max -> 5
const s0 = ex.sections[0]; close('cent', s0.cent, 0.6 * s0.share + 0.4 * Math.min(1, s0.kwShare));

// dedupe and jaccard
close('jaccard', Q.jaccard('استخدام الحاسوب المحمول', 'استخدام الحاسوب الشخصي'), 2 / 4);
ok('dedupe', Q.dedupe([{ text: 'ألتزم باستخدام الحاسوب المحمول فقط' }, { text: 'ألتزم باستخدام الحاسوب المحمول' }, { text: 'أتجنّب حفظ الملفات' }], 0.6).length === 2);

// lints
ok('long fix', Q.fixLong(Array(30).fill('كلمة').join(' ')).split(' ').length <= 25);
ok('neg lint', Q.lintItem({ text: 'لا أستخدم أجهزة غير معتمدة.' }).some(l => l.id === 'neg2'));

// SurveyDef validity and multiple questionnaires
const gs = Q.generate([ar], { audiences: ['emp', 'exp', 'cus'], length: 'short', split: 'audience' });
ok('three questionnaires', gs.length === 3);
gs.forEach((g, i) => { const d = Q.toSurveyDef(g.def); ok('valid ' + i, Q.validDef(d).length === 0);
  ok('demographic ' + i, d.questions.some(q => q.type === 'single'));
  ok('two open ' + i, d.questions.filter(q => q.type === 'long').length === 2);
  ok('length<=10 ' + i, d.questions.filter(q => q.type === 'likert' && q.source).length <= 10);
  ok('sources ' + i, d.questions.filter(q => q.source).every(q => q.source.file && q.source.excerpt)); });
ok('cus has nps', Q.toSurveyDef(gs[2].def).questions.some(q => q.type === 'nps'));
const ge = Q.generate([en], { audiences: ['emp'], length: 'standard' });
ok('en valid', Q.validDef(Q.toSurveyDef(ge[0].def)).length === 0 && ge[0].lang === 'en');
const gd = Q.generate([ar, en], { audiences: ['emp'], split: 'doc' }); ok('per doc', gd.length === 2);
const gsec = Q.generate([ar], { audiences: ['emp'], split: 'section' }); ok('per section cluster', gsec.length >= 1);
ok('no dup items', (() => { const it = gs[0].def.questions.filter(q => q.type === 'likert'); return it.every((a, i) => it.slice(0, i).every(b => Q.jaccard(a.text, b.text) < 0.6)); })());
ok('html escapes', !/<img/.test(Q.printHTML({ title: '<img src=x>', intro: '', questions: [] })));
// rev2 regressions: Arabic grammar of templates
{ const d = { name: 'سياسة', blocks: [{ t: 'h', level: 1, text: 'الحقوق' }, { t: 'p', text: 'يحق لصاحب البيانات الاطلاع على بياناته وطلب تصحيحها.' }, { t: 'p', text: 'تسعى الإدارة إلى تقديم خدمة متميزة للمراجعين في جميع القنوات.' }, { t: 'p', text: 'تتاح خدمة الحجز الإلكتروني عبر بوابة الخدمات الموحدة وتطبيق الجوال.' }] };
  const g = Q.generate([d], { audiences: ['emp'] })[0], tx = g.def.questions.map(q => q.text);
  ok('rev2 genitive title', /^استبانة الموظفين /.test(g.def.title));
  ok('rev2 third-party right not first person', tx.includes('أعرف أنه يحق لصاحب البيانات الاطلاع على بياناته وطلب تصحيحها.'));
  ok('rev2 feminine goal subject', tx.includes('تسهم الإدارة في تقديم خدمة متميزة للمراجعين في جميع القنوات.'));
  ok('rev2 no adjective as service', !tx.some(t => /تيسّر خدمة متميزة/.test(t)));
  ok('rev2 service cut at preposition/conjunction', tx.includes('تيسّر خدمة الحجز الإلكتروني أداء عملي.') && tx.includes('تيسّر بوابة الخدمات الموحدة أداء عملي.')); }
ok('rev2 services overlap', JSON.stringify(Q.services('استخدم منصة أبشر و خدمة الدفع السريع')) === JSON.stringify(['منصة أبشر', 'خدمة الدفع السريع']));
done();
