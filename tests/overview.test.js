// Tests for the pure helpers of src/modules/80-overview.js (merge/de-duplication of action plans, top-N, compliance counts).
const { ok, close, done } = require('./helpers');
const O = require('../src/modules/80-overview.js');
ok('norm unifies alef/ta/diacritics', O.norm('إدارةُ الأداء') === O.norm('ادارة الاداء'));
ok('quoted names match', O.similar('ابدأ بتحسين «الرضا الوظيفي»', 'حسّن: «الرضا الوظيفي» بند ضعيف'));
ok('different quoted names differ', !O.similar('ابدأ بتحسين «الرواتب»', 'ابدأ بتحسين «الترقيات»'));
ok('token jaccard merges near-duplicates', O.similar('احذف المعرّفات المباشرة قبل مشاركة الملف', 'احذف المعرفات المباشره قبل المشاركه'));
ok('unrelated lines differ', !O.similar('نظّف البيانات ثم أعد التحليل', 'وثّق طريقة سحب العينة'));
const m = O.mergeActions([
  { t: 'ابدأ بتحسين «الرواتب»', severity: 3, tab: 'ins', src: 'التقييم' },
  { t: 'نظّف البيانات ثم أعد التحليل', severity: 2, tab: 'ins' },
  { t: 'ابدأ بتحسين «الرواتب»', severity: 5, tab: 'weights', src: 'الأوزان' },
  { t: '', severity: 5 }, null,
  { t: 'تحقّق من: صفوف مكررة', severity: 9, tab: 'integrity' },
  { t: 'وثّق طريقة سحب العينة', severity: 3 }]);
ok('merge count', m.length === 4);
ok('highest severity kept and clamped', m[0].severity === 5 && m[1].severity === 5);
const r = m.find(x => x.t.includes('الرواتب'));
ok('tabs and sources unioned', r.tabs.join() === 'ins,weights' && r.srcs.length === 2);
ok('stable order within severity', m[2].t.startsWith('وثّق') && m[3].t.startsWith('نظّف'));
const t = O.topN([{ t: 'a', d: 1 }, { t: 'b', d: 5 }, { t: 'B ', d: 4 }, { t: 'c', d: 3 }], 'd', 2);
ok('topN order and dedupe', t.length === 2 && t[0].t === 'b' && t[1].t === 'c');
const c = O.complianceSummary([{ status: 'pass' }, { status: 'pass' }, { status: 'fail' }, { status: 'warn' }, { status: 'na' }, { status: 'x' }]);
ok('compliance counts', c.pass === 2 && c.fail === 1 && c.warn === 1 && c.na === 1 && c.total === 4);
const g = O.plainGrade({ overall: 73.6, grade: 'B', gradeLabel: 'جيد' });
close('grade score rounded', g.score, 74); ok('grade text', g.g === 'B' && g.text.length > 5);
ok('no grade for null', O.plainGrade({ overall: null }) === null && O.plainGrade(null) === null);
done();
