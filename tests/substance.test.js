// Substance review of documents (src/app.html: substance()) and planned-vs-actual tables (64-scorecard planActual).
const { ok, done } = require('./helpers');
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.html'), 'utf8');
const i = src.indexOf('// مراجعة المضمون'), j = src.indexOf('function docInsights(){');
ok('substance code found', i > 0 && j > i);
const AR_NORM = s => String(s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim().toLowerCase();
const substance = new Function('AR_NORM', src.slice(i, j) + '\nreturn substance;')(AR_NORM);
const sents = t => t.split('\n').filter(Boolean).map((x, k) => ({ text: x, w: x.split(/\s+/), b: { i: k + 1 } }));
const policy = sents('يحق لمدير الإدارة اعتماد أي مشتريات دون حد أعلى.\nيجب الحصول على ثلاثة عروض أسعار لكل شراء تزيد قيمته عن 5000 ريال.\nيجوز الشراء المباشر من مورد واحد في جميع الحالات عند الحاجة.\nتتم المراجعة الداخلية عند الحاجة.\nيتم تحديث هذه السياسة بشكل دوري.\nيُفضّل أن يفصح الموظف عن أي علاقة مع الموردين.');
const r = substance(policy, [{ text: 'سياسة المشتريات والعقود' }], 'سياسة-المشتريات.docx');
ok('unlimited authority found', r.nu >= 2 && r.unlim.some(x => x.v === 'دون حد أعلى'));
ok('vague terms counted', r.nv >= 3);
ok('weak duty found', r.nw >= 1);
ok('contradiction found', r.conf.length >= 1 && r.conf[0].on.some(w => /شراء|الشراء/.test(w)));
ok('policy detected', r.policy === true);
ok('missing elements listed', r.missing.includes('التعريفات') && r.missing.includes('المخالفات والجزاءات') && r.missing.includes('دورية المراجعة المحددة'));
ok('score low', r.score < 30);
const clean = substance(sents('يجب على كل إدارة رفع تقرير ربع سنوي إلى لجنة المراجعة خلال 15 يوماً من نهاية الربع.\nيتولى مدير المالية متابعة التنفيذ.'), [], 'تقرير.docx');
ok('clean text: no conflict', clean.conf.length === 0 && clean.nu === 0 && clean.nv === 0);
ok('clean text scores high', clean.score >= 90);
const minutes = substance(sents('تم الاتفاق على تحديث دليل الإجراءات خلال ثلاثة أشهر.\nلم يتم تحديد مسؤول عن المتابعة.\nتأخر تقرير المراجعة الداخلية للربع الثاني.'), [], 'محضر.txt');
ok('stated gaps found', minutes.gaps.length === 2);
const hr = substance(sents('المادة 1: لا يجوز أن تتجاوز ساعات العمل الإضافي ساعتين يومياً.\nالمادة 2: يجوز للمدير تكليف الموظف بعمل إضافي اثنتي عشرة ساعة يومياً دون موافقة الموظف.\nالمادة 3: للمدير صلاحية تقديرية كاملة في احتساب البدل.\nالمادة 4: تُصرف المكافآت حسب ما تقتضيه المصلحة.\nالمادة 5: يمكن الاستثناء من أحكام هذه اللائحة بقرار من الرئيس.'), [{ text: 'لائحة الدوام' }], 'hr.docx');
ok('discretion and open exception found', hr.unlim.some(x => x.v === 'صلاحية تقديرية كاملة') && hr.unlim.some(x => x.v === 'يمكن الاستثناء'));
ok('«as the interest requires» is vague', hr.vague.some(x => /المصلحة/.test(x.v)));
ok('article word alone is no conflict', hr.conf.every(c => c.on.some(w => w !== 'ماده')));
const plan = substance(sents('خطة التحول الرقمي 2027\nالهدف: رقمنة الخدمات خلال سنة واحدة.\nالميزانية: غير محددة.\nالمسؤول: لم يتم تحديده بعد.'), [], 'plan.pptx');
ok('plan detected', plan.plan && !plan.policy); ok('plan gaps stated', plan.gaps.length === 2); ok('plan misses KPIs', plan.missing.includes('مؤشرات قياس الإنجاز'));
// planned vs actual
const SC = require('../src/modules/64-scorecard.js');
const pa = SC.planActual || (SC.SCORE && SC.SCORE.planActual);
ok('planActual exported', typeof pa === 'function');
if (pa){
  const cols = [{ name: 'البند', raw: ['رواتب', 'تدريب', 'صيانة', 'سفر'], num: [null, null, null, null] },
    { name: 'المبلغ المعتمد', num: [500000, 60000, 80000, 30000] }, { name: 'المبلغ المصروف', num: [498000, 12000, 131000, 58000] }];
  const v = pa(cols, 4);
  ok('plan/actual columns', v && v.plan === 'المبلغ المعتمد' && v.actual === 'المبلغ المصروف');
  ok('budget kind', v.kind === 'budget'); ok('3 rows off plan, worst first', v.rows.length === 3 && v.rows[0].label === 'سفر' && v.rows[0].bad);
  const kp = pa([{ name: 'المؤشر', raw: ['المستفيدون', 'الدورات', 'زمن الإنجاز'], num: [null, null, null] }, { name: 'المستهدف', num: [1000, 20, 5] }, { name: 'المحقق', num: [1450, 9, 9] }], 3);
  ok('target kind', kp.kind === 'target'); ok('beating a target is good', kp.good.length === 1 && kp.good[0].label === 'المستفيدون');
  ok('short of target and slower time are bad', kp.rows.length === 2 && kp.rows.every(r => r.bad));
  ok('within 10% ignored', !v.rows.some(x => x.label === 'رواتب'));
  ok('no pair → null', pa([{ name: 'العمر', num: [30, 40] }], 2) === null);
}
done();
