// Theme coding and lexicon sentiment (src/modules/23-text.js). Run: node tests/text.test.js
// The labelled sentences below were written for this test and labelled by hand (p positive, n negative, u neutral, m mixed).
// Odd positions form a development half; even positions are held out: the lexicons were never adjusted on them,
// and their accuracy is the figure the app prints. Chi-square reference values come from scipy.stats.chi2_contingency.
const { close, ok, done } = require('./helpers');
const T = require('../src/modules/23-text.js');

/* ---------- normalisation and theme matching ---------- */
ok('norm', T.norm('الإِدَارَةُ') === 'الاداره' && T.norm('مُستشفى') === 'مستشفي');
ok('tokens n\'t', T.tokens("Don't stop").join(' ') === 'do not stop');
ok('cands proclitics', ['بالراتب', 'والراتب', 'للراتب', 'وبراتب', 'فالراتب'].every(w => T.cands(T.norm(w)).includes('راتب')));
const comp = T.compile(T.DEFAULT_CODEBOOK), names = s => T.codeText(s, comp).map(h => T.DEFAULT_CODEBOOK[h.theme].name);
ok('pay ar', names('وبراتبي الحالي لا أستطيع').includes('الرواتب والمزايا'));
ok('several themes', (x => x.includes('الرواتب والمزايا') && x.includes('ضغط العمل'))(names('الرواتب لا تواكب ضغط العمل')));
ok('phrase', names('التغذية الراجعة قليلة').includes('التواصل'));
ok('ta marbuta construct', names('خدمتهم سيئة').includes('خدمة العملاء'));
ok('english stem', names('The trainings were great').includes('التدريب والتطوير'));
ok('ta marbuta does not over-reach', !names('التواصل بين الإدارات').includes('الأدوات والتقنية') && names('أدواتنا قديمة').includes('الأدوات والتقنية') && names('خدمات ممتازة').includes('خدمة العملاء'));
ok('uncoded', names('لا تعليق').length === 0 && names('').length === 0);
const cb2 = [{ name: 'A', kw: ['train', '=pay', 'سعر', 'customer service'] }], c2 = T.compile(cb2), hit = s => T.codeText(s, c2).length;
ok('not substring: strain', hit('a strain on us') === 0);
ok('not substring: مسعر', hit('هذا مسعر') === 0);
ok('prefix limit', hit('trainspotting') === 0 && hit('training') === 1);
ok('exact marker', hit('payroll') === 0 && hit('the pay is low') === 1);
ok('arabic suffix', hit('سعرها مرتفع') === 1 && hit('بسعر جيد') === 1);
ok('phrase needs both words', hit('customer said') === 0 && hit('Customer services team') === 1);

/* ---------- codebook import / export ---------- */
const rt = T.parseCodebook(T.codebookJSON(T.DEFAULT_CODEBOOK));
ok('round trip', rt.themes && rt.themes.length === T.DEFAULT_CODEBOOK.length && rt.themes.every((t, i) => t.name === T.DEFAULT_CODEBOOK[i].name && t.kw.join('|') === T.DEFAULT_CODEBOOK[i].kw.join('|')));
ok('starter codebook size', T.DEFAULT_CODEBOOK.length === 12 && T.DEFAULT_CODEBOOK.every(t => t.kw.some(k => /[a-z]/.test(k)) && t.kw.some(k => /[؀-ۿ]/.test(k))));
ok('bad json', !!T.parseCodebook('{oops').error && !!T.parseCodebook('{"a":1}').error && !!T.parseCodebook('[{"kw":["x"]}]').error);
ok('string keywords', T.parseCodebook('[{"name":"س","keywords":"a, b، c"}]').themes[0].kw.length === 3);
ok('ignores junk', T.parseCodebook('{"themes":[{"name":"س","keywords":["a",5,null]},7]}').themes[0].kw.join() === 'a');

/* ---------- sentiment rules ---------- */
const lab = s => T.sentiment(s).label, sc = s => T.sentiment(s).score;
ok('lexicon size', (() => { let ar = 0, en = 0; for (const k of T.LEX.keys()) /[a-z]/.test(k) ? en++ : ar++; console.log(`lexicon entries: Arabic ${ar}, English ${en}`); return ar >= 150 && en >= 150; })());
ok('pos / neg', lab('ممتاز') === 'pos' && lab('سيئ') === 'neg' && lab('excellent') === 'pos' && lab('terrible') === 'neg');
ok('neutral', lab('الاجتماع يوم الاثنين') === 'neu' && lab('') === 'neu' && sc('') === 0);
ok('negation ar', lab('غير واضح') === 'neg' && lab('ليس جيداً') === 'neg' && lab('مش كويس') === 'neg' && lab('مو زين') === 'neg' && lab('ما عجبني') === 'neg' && lab('لم يكن مريحاً') === 'neg');
ok('negation en', lab('not good') === 'neg' && lab("isn't helpful") === 'neg' && lab('never satisfied') === 'neg');
ok('negated negative', lab('لا توجد مشاكل') === 'pos' && lab('no problems') === 'pos');
ok('negation window', lab('not one of the many things here is good') === 'pos');
ok('negation stops at clause', lab('لا، الخدمة ممتازة') === 'pos');
ok('exclamation ما', lab('ما أجمل المكان') === 'pos');
ok('intensifier', sc('جيد جداً') > sc('جيد') && sc('very bad') < sc('bad') && sc('slightly slow') > sc('slow'));
ok('mixed', lab('المنتج جيد لكن السعر غالي') === 'mix' && lab('good but slow') === 'mix');
ok('needs', lab('يحتاج إلى تحسين') === 'neg' && lab('needs improvement') === 'neg');
ok('wish is not praise', lab('أتمنى وضوح الأولويات أكثر') === 'neu');
ok('score range', [sc('ممتاز رائع مذهل'), sc('سيئ فظيع كارثي')].every(x => x > -1 && x < 1) && sc('ممتاز') === 2 / 3);
ok('hits explain', T.sentiment('غير واضح').hits[0].w === 'غير واضح' && T.sentiment('غير واضح').hits[0].v === -1);

/* ---------- tabulation ---------- */
const A = T.analyzeTexts(['الرواتب ضعيفة', '', 'الرواتب لا تواكب ضغط العمل', '  ', 'بيئة العمل ممتازة', 'لا تعليق'], T.DEFAULT_CODEBOOK);
const ix = n => T.DEFAULT_CODEBOOK.findIndex(t => t.name === n), pay = ix('الرواتب والمزايا'), load = ix('ضغط العمل');
ok('n non-empty', A.n === 4 && A.uncoded === 1);
ok('counts', A.count[pay] === 2 && A.count[load] === 1 && A.co[pay][load] === 1 && A.co[load][pay] === 1 && A.co[pay][pay] === 2);
ok('dist', A.dist.neg === 2 && A.dist.pos === 1 && A.dist.neu === 1 && A.by[pay].neg === 2);
close('mean score', A.mean, (-0.5 - 2 / 3 + 2 / 3 + 0) / 4, 1e-12);
// 75 units in 3 groups; table [[12,5,8],[4,14,7],[9,6,10]] (pos, neg, neu), no "mixed" column.
const cells = [[12, 5, 8], [4, 14, 7], [9, 6, 10]], units = [], groups = [];
cells.forEach((r, g) => r.forEach((k, c) => { for (let j = 0; j < k; j++) { units.push({ i: units.length, sent: { label: ['pos', 'neg', 'neu'][c] } }); groups.push('g' + g); } }));
groups.push(''); units.push({ i: 75, sent: { label: 'mix' } });   // a unit without a group is left out
const st = T.sentimentTable(units, groups), x2 = ST.chi2(st.tab);
ok('table shape', st.rows.length === 3 && st.cols.join() === 'pos,neg,neu' && JSON.stringify(st.tab) === JSON.stringify(cells));
close('chi2', x2.x, 10.32); close('chi2 p', x2.p, 0.03536887006362988); close('chi2 V', x2.v, 0.26229754097208); ok('chi2 df', x2.df === 4);

/* ---------- accuracy on a labelled set ---------- */
const AR = [
  ['الخدمة ممتازة والموظفون متعاونون جداً', 'p'], ['التطبيق بطيء جداً ويتعطل كثيراً', 'n'], ['أقترح إضافة فرع في حي الروضة', 'u'], ['المنتج جيد لكن السعر غالي', 'm'],
  ['شكراً لكم على سرعة الاستجابة', 'p'], ['تجربة سيئة ولن أكررها', 'n'], ['لم يتم الرد على شكواي منذ أسبوعين', 'n'], ['ساعات العمل من الثامنة إلى الرابعة', 'u'],
  ['بيئة العمل مريحة والمدير متفهم', 'p'], ['الرواتب ضعيفة مقارنة بالسوق', 'n'], ['لا توجد أي مشاكل في النظام الجديد', 'p'], ['الموظف كان وقحاً ورفض مساعدتي', 'n'],
  ['التوصيل سريع لكن التغليف سيئ', 'm'], ['أتمنى زيادة عدد الدورات التدريبية', 'u'], ['الدعم الفني غير متعاون', 'n'], ['أفضل شركة تعاملت معها', 'p'],
  ['الأسعار مناسبة والجودة عالية', 'p'], ['انتظرت ساعة كاملة ولم يخدمني أحد', 'n'], ['المكان نظيف ومرتب', 'p'], ['ضغط العمل كبير والتقدير قليل', 'n'],
  ['مش كويس خالص', 'n'], ['الأكل حلو بس الخدمة بطيئة', 'm'], ['مو زين أبداً', 'n'], ['والله الخدمة تجنن', 'p'],
  ['ما عجبني التعامل', 'n'], ['الموقع سهل الاستخدام وواضح', 'p'], ['التحديث الأخير خرّب كل شيء', 'n'], ['تم استلام الطلب يوم الأحد', 'u'],
  ['لا أنصح أحداً بالتعامل معهم', 'n'], ['الإدارة لا تستمع للموظفين', 'n'], ['راضٍ تماماً عن الخدمة', 'p'], ['يحتاج التطبيق إلى تحسين', 'n'],
  ['فريق العمل محترف وودود', 'p'], ['الواجهة معقدة وغير واضحة', 'n'], ['عدم وضوح المسار الوظيفي', 'n'], ['السعر معقول والخدمة سريعة', 'p'],
  ['للأسف الجودة تراجعت كثيراً', 'n'], ['عندي سؤال عن طريقة الدفع', 'u'], ['ما شاء الله تنظيم رائع', 'p'], ['المدير متسلط ولا يحترم أحداً', 'n'],
  ['ممتاز', 'p'], ['سيئ جداً', 'n'], ['لا تعليق', 'u'], ['تجربة رائعة وسأعود مرة أخرى', 'p'],
  ['المنتج وصل مكسوراً', 'n'], ['خدمة العملاء ممتازة لكن التطبيق كثير الأعطال', 'm'], ['أشكر الإدارة على مرونة ساعات العمل', 'p'], ['الرواتب لا تواكب ضغط العمل', 'n'],
  ['المسار الوظيفي غير واضح', 'n'], ['نحتاج إلى أدوات تقنية أحدث', 'n'], ['يا سلام على الخدمة، ساعتين انتظار!', 'n'], ['برافو عليكم، أسوأ خدمة شفتها', 'n'],
  ['كل شيء تمام', 'p'], ['الموظفة كانت لطيفة وصبورة', 'p'], ['التكييف لا يعمل في المكتب', 'n'], ['الزحمة فظيعة والمواقف قليلة', 'n'],
  ['أرجو التواصل معي بخصوص الفاتورة', 'u'], ['البرنامج التدريبي مفيد جداً', 'p'], ['لا يوجد تقدير للمجهود', 'n'], ['الطعام لذيذ والأجواء جميلة', 'p'],
  ['التعامل راقي والأسعار نار', 'm'], ['غالي على الفاضي', 'n'], ['مرة حلو', 'p'], ['الخدمة عادية', 'u'],
  ['سأنتقل إلى شركة أخرى', 'n'], ['استفدت كثيراً من الدورة', 'p'], ['محبط من قلة فرص الترقية', 'n'], ['الفرع يفتح الساعة التاسعة', 'u'],
  ['لم أواجه أي مشكلة في التسجيل', 'p'], ['الخدمة كانت جيدة في البداية ثم أصبحت سيئة', 'n'], ['شكراً', 'p'], ['تأخير متكرر في صرف الرواتب', 'n'],
  ['الزملاء متعاونون والجو مريح', 'p'], ['مافي أي اهتمام بالعميل', 'n'], ['كويس جداً وأنصح به', 'p'], ['طلبت استرجاع المبلغ قبل شهر', 'u'],
  ['القوائم واضحة والدفع سهل', 'p'], ['التغذية الراجعة من المدير قليلة', 'n'], ['ما أجمل هذا المكان', 'p'], ['موظف الاستقبال تجاهلني تماماً', 'n']];
const EN = [
  ['The service was excellent and the staff were friendly', 'p'], ['Very slow response and nobody helped', 'n'], ['I would like to know the opening hours', 'u'], ['Great product but too expensive', 'm'],
  ['Not good at all', 'n'], ['The app keeps crashing after the update', 'n'], ['Thanks for the quick support', 'p'], ['My manager never listens', 'n'],
  ['I started in March', 'u'], ['Love the new design, very intuitive', 'p'], ['The training was useful but the room was noisy', 'm'], ['Worst customer service ever', 'n'],
  ['No problems so far', 'p'], ['Salary is not competitive', 'n'], ['Easy to use and reliable', 'p'], ['The workload is overwhelming', 'n'],
  ['It needs improvement', 'n'], ['I had no issues with delivery', 'p'], ['The meeting is on Monday', 'u'], ['Oh great, another outage', 'n'],
  ['Helpful and polite staff', 'p'], ['Confusing interface, hard to navigate', 'n'], ['Could be better', 'n'], ['I am happy with my team', 'p'],
  ['They did not solve my problem', 'n'], ['Fast delivery, good price', 'p'], ['The office is too crowded', 'n'], ['Please call me back', 'u'],
  ['Absolutely fantastic experience', 'p'], ['Management is unfair and communication is poor', 'n'], ['Good pay but stressful environment', 'm'], ['I waited two hours', 'n'],
  ['Nothing special', 'u'], ['The staff were rude', 'n'], ['Really appreciate the flexibility', 'p'], ['Website is okay', 'u'],
  ["I can't recommend this company", 'n'], ['Clean rooms and comfortable beds', 'p'], ['The price went up again', 'n'], ['Smooth process from start to finish', 'p']];
ok('evaluation set size', AR.length >= 60 && EN.length >= 30);
const KEY = { p: 'pos', n: 'neg', u: 'neu', m: 'mix' };
const score = set => { const r = { n: 0, hit: 0, miss: [] }; set.forEach(([s, y]) => { const g = T.sentiment(s).label; r.n++; if (g === KEY[y]) r.hit++; else r.miss.push(`${s}  [${KEY[y]} -> ${g}]`); }); r.acc = r.hit / r.n; return r; };
const half = (set, k) => set.filter((_, i) => i % 2 === k);
const dev = score(half(AR, 0).concat(half(EN, 0))), held = score(half(AR, 1).concat(half(EN, 1))), ar = score(AR), en = score(EN);
const pct = r => `${r.hit}/${r.n} = ${(100 * r.acc).toFixed(1)}%`;
console.log(`sentiment accuracy (4 classes, exact label): held-out ${pct(held)} | development ${pct(dev)} | Arabic ${pct(ar)} | English ${pct(en)}`);
if (process.argv.includes('--misses')) console.log(['held-out misses:'].concat(held.miss, 'development misses:', dev.miss).join('\n  '));
ok('accuracy floor', held.acc >= 0.6 && dev.acc >= 0.6);
ok('UI figure equals measured held-out accuracy', T.EVAL.n === held.n && Math.abs(T.EVAL.acc - held.acc) < 1e-9 && T.EVAL.devN === dev.n && Math.abs(T.EVAL.devAcc - dev.acc) < 1e-9);
// Dialect set: 60 Gulf, Levantine, Egyptian and MSA feedback sentences written and labelled AFTER the November 2026 lexicon
// expansion and never used to change it. Its accuracy is printed in the app next to the held-out figure.
const DIAL = [
  ['الخدمة رهيبة والموظفين حبوبين', 'p'], ['التطبيق يهنج كل شوي', 'n'], ['الدوام طويل مرة وما فيه تقدير', 'n'], ['الشغل حلو بس الراتب ما يكفي', 'm'],
  ['والله ما قصرتوا', 'p'], ['الموظف كان معصب ومطول', 'n'], ['الطلب وصل اليوم الظهر', 'u'], ['حبيت المكان كثير', 'p'],
  ['طفشت من كثر الانتظار', 'n'], ['المدير متفهم ويسمع لنا', 'p'], ['الأسعار غالية بزاف', 'n'], ['يعطيكم العافية على التنظيم', 'p'],
  ['ودي أعرف متى يفتح الفرع', 'u'], ['النظام خربان من أمس', 'n'], ['المنتج مضروب ورجعته', 'n'], ['تجربة تهبل', 'p'],
  ['الخدمة كتير منيحة', 'p'], ['بدنا حدا يرد علينا', 'n'], ['الموظفة كتير ظريفة بس المكان زحمة', 'm'], ['ما في حدا بيرد عالتلفون', 'n'],
  ['الأكل طيب والسعر معقول', 'p'], ['صراحة شي بيقرف', 'n'], ['الدفع كان بالبطاقة', 'u'], ['تسلم إيدكن', 'p'],
  ['الشغل مبهدل والإدارة ما بتسمع', 'n'], ['المحاضرة كانت مفيدة كتير', 'p'], ['كل شي منيح بس التوصيل تأخر', 'm'], ['الموقع بيعلق كتير', 'n'],
  ['الخدمة جامدة جداً', 'p'], ['الموظفين مش فاهمين حاجة', 'n'], ['المكان نضيف والناس ذوق', 'p'], ['الطلب اتأخر أسبوع ومفيش رد', 'n'],
  ['عايز أعرف رقم الفاتورة', 'u'], ['حلو أوي ومريح', 'p'], ['السعر نار والجودة وحشة', 'n'], ['بصراحة الدكتور شاطر', 'p'],
  ['مفيش تنظيم خالص', 'n'], ['الكورس كان كويس بس طويل', 'm'], ['مش عاجبني التعامل', 'n'], ['تحفة بجد', 'p'],
  ['الرواتب متأخرة للشهر الثاني', 'n'], ['بيئة العمل محفزة والزملاء متعاونون', 'p'], ['لا يوجد تواصل بين الأقسام', 'n'], ['الاجتماع القادم يوم الخميس', 'u'],
  ['أشكر فريق الدعم على سرعة حل المشكلة', 'p'], ['الإجراءات معقدة وتأخذ وقتاً طويلاً', 'n'], ['التدريب ممتاز لكن الوقت غير مناسب', 'm'], ['المكاتب ضيقة والتكييف ضعيف', 'n'],
  ['حلووو مررره', 'p'], ['زباااالة', 'n'], ['اوكي', 'p'], ['عادي', 'u'],
  ['ماني راضي عن التقييم', 'n'], ['الخدمة دون المستوى', 'n'], ['أفضل تجربة مرت علي', 'p'], ['ليش ما في مواقف', 'n'],
  ['الموظف خدوم ومحترم', 'p'], ['ما عندهم أي اهتمام', 'n'], ['أبي أغير موعدي', 'u'], ['شغل فوق الممتاز', 'p']];
ok('dialect set size', DIAL.length === 60);
const dial = score(DIAL);
console.log(`dialect set (written after the lexicon change): ${pct(dial)}`);
if (process.argv.includes('--misses')) console.log(['dialect misses:'].concat(dial.miss).join('\n  '));
ok('UI dialect figure equals measured', T.EVAL.dialN === dial.n && Math.abs(T.EVAL.dialAcc - dial.acc) < 1e-9);
/* ---------- independent reviewer set (tests/text-review.tsv): 100 Arabic sentences, label<TAB>theme<TAB>text ---------- */
{
  const REV = require('fs').readFileSync(require('path').join(__dirname, 'text-review.tsv'), 'utf8').trim().split('\n').map(l => l.split('\t'));
  ok('review set size', REV.length === 100);
  const comp = T.compile(T.DEFAULT_CODEBOOK); let hit = 0, tn = 0, th = 0;
  for (const [lab, theme, s] of REV) { if (T.sentiment(s).label === lab) hit++;
    if (theme !== '-') { tn++; if (T.codeText(s, comp).some(x => T.DEFAULT_CODEBOOK[x.theme].name === theme)) th++; } }
  console.log(`independent review set: sentiment ${hit}/100, theme recall ${th}/${tn}`);
  ok('UI review figure equals measured', T.EVAL.revN === 100 && Math.abs(T.EVAL.revAcc - hit / 100) < 1e-9 && Math.abs(T.EVAL.revThemeRecall - th / tn) < 1e-9);
  // Regression: every fitting suffix is tried (feminine «غالية» reaches «غالي»).
  ok('suffix: غالية is negative', T.lexVal(T.norm('غالية')) < 0);
}
done();
