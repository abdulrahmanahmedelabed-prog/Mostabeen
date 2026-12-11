// Pure helpers of the simple shell (src/modules/02-shell.js): plain-language rewrite, traffic lights, estimates, tab choice.
const { ok, done } = require('./helpers');
const sh = require('../src/modules/02-shell.js');
// glossary rewrite
ok('fروق دالة', sh.simplify('توجد فروق دالة إحصائياً بين الأقسام') === 'توجد فروق حقيقية وليست صدفة بين الأقسام');
ok('not significant', sh.simplify('الفرق غير دال إحصائياً') === 'الفرق قد يكون صدفة');
ok('alpha', sh.simplify('ألفا كرونباخ مرتفعة') === 'مقياس اتساق الأسئلة مرتفعة');
ok('longest first', sh.simplify('معامل ألفا كرونباخ') === 'مقياس اتساق الأسئلة');
ok('expert untouched', sh.simplify('فروق دالة إحصائياً (p < .001)', true) === 'فروق دالة إحصائياً (p < .001)');
ok('strip parenthesised p', sh.simplify('فروق دالة إحصائياً (p < .001) بين الفئات') === 'فروق حقيقية وليست صدفة بين الفئات');
ok('strip inline r', sh.stripStats('علاقة قوية r = 0.62 بين البندين') === 'علاقة قوية بين البندين');
ok('strip alpha inline', sh.stripStats('اتساق جيد α = .82.') === 'اتساق جيد.');
ok('strip bracket multi', sh.stripStats('الفرق كبير (d = 0.8، p = .01)') === 'الفرق كبير');
ok('keep plain numbers', sh.stripStats('أجاب 242 شخصاً من 300') === 'أجاب 242 شخصاً من 300');
ok('keep words with d', sh.stripStats('قسم d الإداري') === 'قسم d الإداري');
ok('null safe', sh.simplify(null) === '' && sh.stripStats(undefined) === '');
ok('glossary phrases unique', new Set(sh.GLOSSARY.map(x => x[0])).size === sh.GLOSSARY.length);
// order: a phrase is never shadowed by a shorter one listed before it
sh.GLOSSARY.forEach(([a], i) => sh.GLOSSARY.slice(0, i).forEach(([b]) => ok('order ' + a + ' / ' + b, !(a.includes(b) && a !== b))));
// traffic light: icon + word always present
['A', 'B', 'C', 'D', 'E', 1, 2, 3, 4, 5].forEach(x => { const l = sh.light(x); ok('light ' + x, l.c && l.w && l.i); });
ok('A good', sh.light('A').c === 'good' && sh.light('b').c === 'good');
ok('C warn', sh.light('C').c === 'warn'); ok('E bad', sh.light('E').c === 'bad' && sh.light('D').c === 'bad');
ok('sev', sh.light(5).c === 'bad' && sh.light(4).c === 'bad' && sh.light(3).c === 'warn' && sh.light(1).c === 'low');
// estimate
ok('estimate min', sh.estimate([]) === 2);
ok('estimate grows', sh.estimate([{ name: 'a.pdf', size: 50e6 }]) > sh.estimate([{ name: 'a.csv', size: 50e6 }]));
ok('estimate value', sh.estimate([{ name: 'a.csv', size: 10e6 }, { name: 'b.PDF', size: 5e6 }]) === Math.round(1.5 + .3 + 8 + .3 + 6));
ok('time text', sh.timeText(5) === 'بضع ثوانٍ' && sh.timeText(40) === 'أقل من دقيقة' && sh.timeText(120) === 'حوالي دقيقتين' && sh.timeText(300) === 'حوالي 5 دقائق' && sh.timeText(1200) === 'حوالي 20 دقيقة');
// steps
ok('step read', sh.stepOf('جارٍ قراءة الملف…') === 0);
ok('step analyse', sh.stepOf('جارٍ تحليل 242 صف… (تحديد أنواع الأعمدة)') === 1);
ok('step gather', sh.stepOf('جارٍ تجميع النتائج والملخص…') === 2);
ok('step unknown', sh.stepOf('') === -1);
// tab choice
ok('ai table', sh.pickTab('ai', 'table', ['sum', 'ai']) === 'ai');
ok('ai missing', sh.pickTab('ai', 'doc', ['dsum', 'ai']) === '');
ok('dup corpus', sh.pickTab('dup', 'corpus', ['cover', 'cdup']) === 'cdup');
ok('check doc', sh.pickTab('check', 'doc', ['audit']) === 'audit');
ok('unknown purpose', sh.pickTab('zzz', 'table', ['a']) === '');
done();
