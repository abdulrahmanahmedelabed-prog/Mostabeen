// التصدير والحفظ: Word (.docx) and PowerPoint (.pptx) reports built from the analysis objects (never from the DOM),
// a project file (.json) that carries the raw data and every manual choice, and an optional local autosave in IndexedDB.
// Pure parts (payload, report model, docx/pptx builders) are exported for tests/export.test.js.
(function(){
  const VERSION = 1, DB = 'mostabeen-export', MAX_SIG = 15, MAX_SLIDE_ROWS = 8;
  // Libraries come only from vendor/ through MB.lib (offline); these are the globals they define.
  const LIBS = { docx: 'docx', pptx: 'PptxGenJS' };
  // Fonts installed with Windows and macOS that carry Arabic glyphs.
  const FONTS = ['Arial', 'Tahoma'];
  const TYPE_IDS = ['scale', 'numeric', 'nps', 'categorical', 'text', 'pii', 'id', 'ignore'];
  const STATUS = { ok: 'مستوفى', warn: 'يحتاج مراجعة', bad: 'غير مستوفى', na: 'لا ينطبق' };

  /* ---------- small formatters (kept local so the builders run under Node) ---------- */
  // A left-to-right mark and a real minus keep the sign in front of the digits inside right-to-left text.
  const num = (x, d = 2) => { if (x == null || !isFinite(x)) return '—'; const t = Math.abs(x).toFixed(d); return x < 0 && +t !== 0 ? '\u200E\u2212' + t : t; };
  const pct = (x, d = 0) => x == null || !isFinite(x) ? '—' : (100 * x).toFixed(d) + '%';
  const pval = p => p == null || !isFinite(p) ? '—' : p < .001 ? '< .001' : p.toFixed(3).replace(/^0/, '');
  const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
  const plain = html => String(html).replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const sd = a => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const moe = (n, N) => { let m = 1.96 * Math.sqrt(.25 / n); if (N && N >= n && N > 1) m *= Math.sqrt((N - n) / (N - 1)); return m; };
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const str = (x, max = 1e6) => (x == null ? '' : String(x)).slice(0, max);

  /* ---------- project payload ---------- */
  // ctx: { mode, S, D }. The table is stored as loaded (headers + one array per row), plus every manual choice.
  function makePayload(ctx, now){
    const base = { app: 'mostabeen', kind: 'project', version: VERSION, savedAt: now || new Date().toISOString(), mode: ctx.mode === 'doc' ? 'doc' : 'table' };
    if (ctx.brand && brandUsed(cleanBrand(ctx.brand))) base.brand = cleanBrand(ctx.brand);
    if (base.mode === 'doc') {
      const D = ctx.D, doc = JSON.parse(JSON.stringify(D)), checks = doc.checks || {};
      delete doc.checks;
      return Object.assign(base, { doc, checks });
    }
    const S = ctx.S;
    return Object.assign(base, {
      table: {
        name: S.name || '', sample: !!S.sample,
        headers: S.cols.map(c => c.name),
        rows: Array.from({ length: S.n }, (_, i) => S.cols.map(c => c.raw[i] == null ? '' : c.raw[i])),
        cols: S.cols.map(c => c.compKey ? { type: c.type, compKey: c.compKey } : { type: c.type }),
      },
      settings: { title: S.title || '', pop: S.pop || null, rel: S.rel ? [...S.rel] : null, qi: S.qi ? [...S.qi] : null, checks: Object.assign({}, S.checks) },
    });
  }
  const ticks = o => { const out = {}; if (isObj(o)) for (const k of Object.keys(o)) if (/^[\w-]{1,40}$/.test(k) && k !== '__proto__') out[k] = !!o[k]; return out; };
  const names = a => Array.isArray(a) ? a.filter(x => typeof x === 'string') : null;
  // Accepts the text of a project file or an already parsed object; returns a cleaned payload or throws an Error with an Arabic message.
  function parsePayload(input){
    let p = input;
    if (typeof input === 'string') { try { p = JSON.parse(input.replace(/^\uFEFF/, '')); } catch (e) { throw new Error('الملف ليس ملف بيانات سليماً'); } }
    if (!isObj(p) || p.app !== 'mostabeen' || p.kind !== 'project') throw new Error('هذا ليس ملف مشروع من مستبين');
    if (!(p.version >= 1) || p.version > VERSION) throw new Error('ملف المشروع من إصدار أحدث لا يقرؤه هذا الإصدار');
    const out = { app: 'mostabeen', kind: 'project', version: VERSION, savedAt: str(p.savedAt, 40), mode: p.mode === 'doc' ? 'doc' : 'table' };
    if (isObj(p.brand)) out.brand = cleanBrand(p.brand);
    if (out.mode === 'doc') {
      const d = p.doc;
      if (!isObj(d) || !Array.isArray(d.blocks)) throw new Error('ملف المشروع لا يحتوي مستنداً');
      const blocks = d.blocks.filter(b => isObj(b) && typeof b.text === 'string').map(b => {
        const o = { t: b.t === 'h' ? 'h' : 'p', text: b.text };
        if (o.t === 'h') o.level = Math.min(6, Math.max(1, Math.round(+b.level) || 1));
        if (Number.isFinite(+b.page) && b.page != null) o.page = Math.round(+b.page);
        if (b.li) o.li = true;
        return o;
      });
      const tables = (Array.isArray(d.tables) ? d.tables : []).filter(t => isObj(t) && Array.isArray(t.rows))
        .map(t => ({ rows: t.rows.filter(Array.isArray).map(r => r.map(c => str(c))), at: Math.max(0, Math.round(+t.at) || 0) })).filter(t => t.rows.length);
      const images = (Array.isArray(d.images) ? d.images : []).filter(isObj).map(im => ({ alt: str(im.alt, 2000), src: /^data:image\//.test(im.src || '') ? im.src : '' }));
      let meta = null;
      if (isObj(d.meta)) { meta = {}; for (const k of Object.keys(d.meta)) if (/^[\w .:-]{1,60}$/.test(k) && k !== '__proto__' && ['string', 'number', 'boolean'].includes(typeof d.meta[k])) meta[k] = d.meta[k]; }
      const pages = Number.isFinite(+d.pages) && +d.pages > 0 ? Math.round(+d.pages) : null;
      // `kind` is shown as-is by the core, so nothing that could be markup may pass.
      out.doc = { name: str(d.name, 300) || 'مستند', kind: str(d.kind, 24).replace(/[<>&"'`]/g, '') || 'نص', sample: !!d.sample, pages, meta, blocks, tables, images };
      out.checks = ticks(p.checks);
      return out;
    }
    const t = p.table;
    if (!isObj(t) || !Array.isArray(t.headers) || !Array.isArray(t.rows)) throw new Error('ملف المشروع لا يحتوي جدولاً');
    const w = t.headers.length;
    if (!w || t.rows.length < 2) throw new Error('جدول المشروع أصغر من أن يُحلَّل: نحتاج صف عناوين وصفّي بيانات على الأقل');
    const headers = t.headers.map(h => str(h, 500));
    const rows = t.rows.filter(Array.isArray).map(r => Array.from({ length: w }, (_, j) => str(r[j])));
    const cols = Array.from({ length: w }, (_, j) => { const c = Array.isArray(t.cols) && isObj(t.cols[j]) ? t.cols[j] : {}, o = { type: TYPE_IDS.includes(c.type) ? c.type : null }; if (typeof c.compKey === 'string') o.compKey = c.compKey; return o; });
    const s = isObj(p.settings) ? p.settings : {}, pop = +s.pop;
    out.table = { name: str(t.name, 300) || 'مشروع', sample: !!t.sample, headers, rows, cols };
    out.settings = { title: str(s.title, 300), pop: Number.isFinite(pop) && pop > 0 ? pop : null, rel: names(s.rel), qi: names(s.qi), checks: ticks(s.checks) };
    return out;
  }
  const tableRows = p => [p.table.headers.slice()].concat(p.table.rows.map(r => r.slice()));

  /* ---------- report model: plain text and numbers taken from the analysis objects ---------- */
  // The core writes «NPS» in some lines; reports show the Arabic name.
  const arNps = x => String(x == null ? '' : x).replace(/\bNPS\b/g, 'صافي نقاط الترويج');
  const insL = a => (a || []).map(x => Object.assign({}, x, { t: arNps(x.t), e: arNps(x.e) }));
  const insOf = I => ({ cn: insL(I && I.cn), st: insL(I && I.st), wk: insL(I && I.wk), df: insL(I && I.df), ac: insL(I && I.ac) });
  // ctx: { S, A, MANUAL, findings: [plain strings], date }
  function tableModel(ctx){
    const { S, A } = ctx, MAN = ctx.MANUAL || [], q = A.q, prob = !!(S.checks && S.checks.prob), m = moe(S.n, S.pop);
    const items = A.scales.map(c => { const xs = c.num.filter(x => x != null); return xs.length ? { name: c.name, n: xs.length, mean: mean(xs), sd: sd(xs), hi: c.hi, lo: c.lo, top: xs.filter(x => x >= c.hi - 1).length / xs.length } : null; }).filter(Boolean);
    const same = items.every(it => it.hi === items[0].hi && it.lo === items[0].lo);
    const sorted = [...items].sort((a, b) => (b.mean - b.lo) / ((b.hi - b.lo) || 1) - (a.mean - a.lo) / ((a.hi - a.lo) || 1));
    const shown = sorted.length > 12 ? sorted.slice(0, 6).concat(sorted.slice(-6)) : sorted;
    const sigAll = A.scan.filter(r => r.padj < .05), sig = sigAll.slice(0, MAX_SIG);
    const lim = [];
    if (!prob) lim.push('لم يُؤكَّد أن العينة احتمالية، فلا تُعمَّم النسب على المجتمع وهامش الخطأ استرشادي.');
    if (q.missRate >= .05) lim.push(`نسبة المفقود ${pct(q.missRate, 1)} وقد تؤثر في التقديرات.`);
    if (q.dup) lim.push(`${q.dup} صفوف مكررة لم تُحذف.`);
    if (q.straight && A.scales.length >= 5) lim.push(`${q.straight} استجابة نمطية لم تُستبعد.`);
    if (A.rel && A.rel.alpha < .7) lim.push('ثبات المقياس دون 0.70.');
    lim.push('هذا التقرير يعرض النتائج غير المرجّحة. النتائج تصف المجيبين كما هم.');
    lim.push('الاختبارات ثنائية المتغير ولا تضبط أثر متغيرات أخرى.');
    lim.push('التقييم يُشتق بقواعد ثابتة من الأرقام المحسوبة، وليس بديلاً عن حكم مختص.');
    return {
      kind: 'table', title: S.title || 'تقرير الاستبانة',
      sub: `تقرير تحليل استبانة · ${ctx.date}${S.sample ? ' · بيانات تجريبية مولّدة' : ''}`,
      findings: ctx.findings || [], ins: insOf(A.ins), dfTitle: 'الخلل في البيانات والمنهج',
      method: [
        ['عدد الاستجابات', String(S.n)], ['حجم المجتمع', S.pop ? String(S.pop) : 'غير محدد'],
        ['نوع العينة', prob ? 'احتمالية (بتأكيد معدّ التقرير)' : 'غير مؤكد أنها احتمالية'],
        ['هامش الخطأ عند 95%', `±${num(100 * m, 1)}% لنسبة 50%${prob ? '' : ' (استرشادي)'}`],
        ['المفقود', `${pct(q.missRate, 1)} من خلايا الأسئلة المغلقة`], ['الترجيح', 'لا يوجد في هذا التقرير'],
        ['الأساليب الإحصائية', 'تكرارات ونسب، متوسطات، ألفا كرونباخ، مربع كاي، كروسكال–واليس، اختبار ت لويلش، تحليل التباين الأحادي، ارتباط سبيرمان. مستوى الدلالة 5% بعد تصحيح بنجاميني–هوكبرغ.'],
      ],
      items: items.length ? {
        raw: items,
        table: { head: ['البند', 'n', 'المتوسط', 'الانحراف المعياري', 'أعلى المقياس', 'أعلى خيارين'], ltr: [1, 2, 3, 4, 5], w: [40, 10, 12, 14, 12, 12],
          rows: items.map(it => [it.name, String(it.n), num(it.mean), num(it.sd), String(it.hi), pct(it.top)]) },
        chart: { title: same ? `متوسط البنود (من ${items[0].hi})` : 'متوسط البنود على مقياس موحّد من 0 إلى 100', max: same ? items[0].hi : 100, partial: sorted.length > 12,
          labels: shown.map(it => clip(it.name, 42)), values: shown.map(it => +(same ? it.mean : 100 * (it.mean - it.lo) / ((it.hi - it.lo) || 1)).toFixed(2)) },
      } : null,
      nps: A.nps ? { name: A.nps.name, n: A.nps.n, score: A.nps.score, lo: A.nps.lo, hi: A.nps.hi, p: A.nps.p, pa: A.nps.pa, d: A.nps.d } : null,
      rel: A.rel ? { line: `α = ${num(A.rel.alpha, 3)}, k = ${A.rel.k}, n = ${A.rel.n}`,
        table: { head: ['البند', 'المتوسط', 'الانحراف', 'ارتباط البند بالمجموع', 'ألفا عند الحذف'], ltr: [1, 2, 3, 4], w: [44, 12, 12, 17, 15],
          rows: A.rel.rows.map(r => [r.name, num(r.mean), num(r.sd), num(r.rit, 3), num(r.del, 3)]) } } : null,
      sig: { total: A.scan.length, count: sigAll.length,
        table: { head: ['المتغير', 'بحسب', 'الاختبار', 'النتيجة', 'p المعدّلة', 'حجم الأثر'], ltr: [3, 4], w: [22, 15, 15, 26, 10, 12],
          rows: sig.map(r => [r.b, r.a, r.test, r.line, pval(r.padj), r.esL]) } },
      comp: { pass: A.comp.pass, total: A.comp.total, auto: A.comp.auto.map(x => [STATUS[x.s] || '', x.t, x.d]),
        manual: MAN.map(mn => [S.checks && S.checks[mn.id] ? 'مؤكَّد' : 'غير مؤكَّد', mn.t, mn.r]) },
      limits: lim,
    };
  }
  // ctx: { D, DA, DOC_MANUAL, date }
  function docModel(ctx){
    const { D, DA: a } = ctx, MAN = ctx.DOC_MANUAL || [], tot = r => r.reduce((x, y) => x + y.n, 0);
    const facts = Object.keys(a.facts || {}).map(k => [k, String(a.facts[k].length), String(tot(a.facts[k]))]);
    const pii = Object.keys(a.pii || {}).map(k => [k + ' (بيانات شخصية)', String(a.pii[k].length), String(tot(a.pii[k]))]);
    const lim = ['التقييم يقيس بنية النص وخصائصه القابلة للعدّ، ولا يحكم على صحة المحتوى.', 'الجمل المفتاحية مستخرجة آلياً وليست تلخيصاً.', 'رصد البيانات الشخصية بالأنماط، وأسماء الأشخاص لا تُرصد.'];
    if (D.kind === 'PDF') lim.push('عناوين PDF تُستنتج من حجم الخط، وجداوله لا تُستخرج.');
    lim.push('هذا التقرير يذكر أعداد الأرقام والمعرّفات المرصودة دون قيمها.');
    const kw = (a.kw || []).slice(0, 10);
    return {
      kind: 'doc', title: String(D.name || 'مستند').replace(/\.[^.]+$/, ''),
      sub: `تقرير تحليل مستند · ${ctx.date}${D.sample ? ' · مستند تجريبي' : ''}`,
      findings: [], ins: insOf(a.ins), dfTitle: 'الخلل في المستند',
      card: [
        ['النوع', ({ Word: 'وورد', PowerPoint: 'باوربوينت', Text: 'نص', HTML: 'صفحة ويب', Excel: 'إكسل' }[D.kind] || D.kind) + (D.pages ? ' · ' + D.pages + ' صفحة' : '')],
        ['الحجم', `${a.words} كلمة · ${a.sents.length} جملة · ${a.paras.length} فقرة`],
        ['البنية', `${a.heads.length} عنوان · ${(D.tables || []).length} جدول`],
        ['وسيط طول الجملة', `${num(a.medS, 0)} كلمة`],
        ['أبرز المفردات', kw.map(k => k[0]).join('، ') || '—'],
      ],
      keyS: (a.keyS || []).map(s => s.text),
      facts: { table: { head: ['النوع', 'قيم مختلفة', 'مجموع التكرارات'], ltr: [1, 2], w: [50, 25, 25], rows: facts.concat(pii) } },
      kw: kw.length ? { title: 'أكثر المفردات تكراراً', labels: kw.map(k => clip(k[0], 30)), values: kw.map(k => k[1]) } : null,
      comp: { pass: a.pass, total: a.total, auto: a.auto.map(x => [STATUS[x.s] || '', x.t, x.d]),
        manual: MAN.map(mn => [D.checks && D.checks[mn.id] ? 'مؤكَّد' : 'غير مؤكَّد', mn.t, mn.r]) },
      limits: lim,
    };
  }
  const compTable = c => ({ head: ['الحالة', 'البند', 'التفصيل أو المرجع'], ltr: [], w: [16, 38, 46], rows: c.auto.concat(c.manual) });
  const NOTE = 'أُنشئ هذا الملف آلياً بأداة مستبين من الأرقام المحسوبة. قائمة الامتثال استرشادية وليست شهادة امتثال أو رأياً قانونياً.';

  /* ---------- sections supplied by other modules (scorecard, integrity, weights, audit, relative weights) ---------- */
  // Every input here comes from a module written separately, so each value is checked and turned into plain text;
  // anything unexpected is dropped, never printed as "undefined" or "[object Object]".
  const SEV = ['', 'طفيف', 'بسيط', 'متوسط', 'كبير', 'حرج'], DEG = ['', 'ضعيف جداً', 'ضعيف', 'متوسط', 'قوي', 'قوي جداً'];
  const ST2 = Object.assign({ pass: 'مستوفى', fail: 'غير مستوفى' }, STATUS);
  const CAT = { fabrication: 'اختلاق', tampering: 'تلاعب', duplication: 'تكرار', 'hidden-content': 'محتوى مخفي', inconsistency: 'عدم اتساق', security: 'أمن' };
  const LABEL = { name: 'البند', item: 'البند', t: 'البند', title: 'العنوان', label: 'البند', weight: 'الوزن', w: 'الوزن', risk: 'الخطر', severity: 'الشدة', degree: 'الدرجة',
    status: 'الحالة', s: 'الحالة', e: 'التفصيل', d: 'التفصيل', evidence: 'الدليل', score: 'الدرجة', share: 'الحصة', rel: 'الوزن النسبي', relative: 'الوزن النسبي',
    raw: 'الوزن الخام', importance: 'الأهمية', category: 'الفئة', standard: 'المعيار', clause: 'البند المرجعي', n: 'n', mean: 'المتوسط', p: 'p', r2: 'R²',
    note: 'ملاحظة', level: 'المستوى', method: 'الأسلوب', type: 'النوع', overall: 'الدرجة الكلية', grade: 'التقدير', pass: 'المستوفى', total: 'المجموع',
    items: 'البنود', rows: 'البنود', checks: 'الفحوص', results: 'النتائج', weights: 'الأوزان', flags: 'المؤشرات', summary: 'الملخص', notes: 'ملاحظات', model: 'النموذج', outcome: 'المتغير التابع', target: 'المتغير التابع',
    pool: 'الجمل المرشحة', docs: 'المستندات', doc: 'المستند', sentences: 'الجمل', sentence: 'الجملة', text: 'النص', path: 'المسار', file: 'الملف', files: 'الملفات',
    keywords: 'الكلمات المفتاحية', keyword: 'الكلمة', themes: 'المواضيع', theme: 'الموضوع', timeline: 'الخط الزمني', dates: 'التواريخ', date: 'التاريخ', terms: 'المصطلحات',
    term: 'المصطلح', folders: 'المجلدات', folder: 'المجلد', count: 'العدد', freq: 'التكرار', words: 'الكلمات', pages: 'الصفحات', page: 'الصفحة', size: 'الحجم',
    bytes: 'الحجم بالبايت', kind: 'النوع', value: 'القيمة', values: 'القيم', source: 'المصدر', excerpt: 'المقتطف', id: 'المعرّف', lang: 'اللغة', confidence: 'الثقة',
    min: 'الأدنى', max: 'الأعلى', sd: 'الانحراف المعياري', median: 'الوسيط', lo: 'الحد الأدنى', hi: 'الحد الأعلى', index: 'المؤشر', band: 'النطاق', rank: 'الترتيب',
    performance: 'الأداء', quadrant: 'الربع', reason: 'السبب', issue: 'الملاحظة', issues: 'الملاحظات', strengths: 'نقاط القوة', weaknesses: 'نقاط الضعف', gaps: 'الفجوات',
    action: 'الإجراء', actions: 'الإجراءات', owner: 'المسؤول', due: 'الموعد', finding: 'الملاحظة', findings: 'الملاحظات', rate: 'النسبة', weightedRate: 'النسبة الموزونة',
    coverage: 'التغطية', domain: 'المجال', requirement: 'المتطلب', reference: 'المرجع', ref: 'المرجع', criterion: 'معيار القبول', critFails: 'معايير غير متحققة',
    similarity: 'التشابه', jaccard: 'نسبة التشابه', pairs: 'الأزواج', a: 'الأول', b: 'الثاني', hash: 'البصمة', duplicates: 'النسخ المكررة', passages: 'المقاطع',
    sha256: 'البصمة', width: 'العرض', height: 'الارتفاع', ocr: 'النص الضوئي', exif: 'البيانات الوصفية', gps: 'الموقع', sharpness: 'الحدة', brightness: 'الإضاءة',
    contrast: 'التباين', noise: 'الضوضاء', alpha: 'ألفا', k: 'عدد البنود', dims: 'الأبعاد', dim: 'البعد', formula: 'الصيغة', caps: 'السقوف', uncapped: 'قبل السقف',
    url: 'الرابط', links: 'الروابط', images: 'الصور', trackers: 'أدوات التتبع', tables: 'الجداول', rowsCount: 'عدد الصفوف', cols: 'الأعمدة', columns: 'الأعمدة' };
  const KEY_ORDER = ['name', 'item', 't', 'label', 'title', 'status', 's', 'severity', 'degree', 'weight', 'w', 'rel', 'relative', 'raw', 'share', 'score', 'risk', 'importance', 'mean', 'n', 'p', 'category', 'standard', 'clause', 'e', 'd', 'evidence', 'note'];
  const scalar = v => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && isFinite(v));
  const cellish = v => scalar(v) || (Array.isArray(v) && v.length > 0 && v.every(scalar));
  // Other modules may send light formatting markup; only those tags are removed, so text such as "<img …>" from a file name stays visible.
  const unfmt = h => String(h).replace(/<\/?(b|i|u|em|strong|small|span|code|sup|sub|mark|br|a)(\s[^<>]*)?\/?>/gi, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
  const txt = (x, n = 400) => clip(unfmt(Array.isArray(x) ? x.filter(scalar).join('؛ ') : scalar(x) ? String(x) : '').replace(/\s+/g, ' ').trim(), n);
  // Unknown keys are shown in Arabic when possible: camelCase/snake_case parts are looked up one by one.
  const lab = k => LABEL[k] || (() => { const parts = String(k).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[\s_-]+/).filter(Boolean); const ar = parts.map(x => LABEL[x]); return ar.length && ar.every(Boolean) ? ar.join(' ') : clip(String(k), 24); })();
  function cellOf(k, v){
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
    if (typeof v === 'number') {
      if (!isFinite(v)) return '—';
      if (k === 'severity' && v >= 1 && v <= 5) return SEV[Math.round(v)];
      if (k === 'degree' && v >= 1 && v <= 5) return DEG[Math.round(v)];
      return Number.isInteger(v) ? (v < 0 ? num(v, 0) : String(v)) : num(v, Math.abs(v) < 1 ? 3 : 2);
    }
    if ((k === 'status' || k === 's') && ST2[v]) return ST2[v];
    if (k === 'category' && CAT[v]) return CAT[v];
    return txt(v, 300) || '—';
  }
  // An array of objects -> a table of at most 6 columns of plain values.
  function objTable(arr, max = 200){
    const objs = (Array.isArray(arr) ? arr : []).filter(isObj).slice(0, max);
    if (!objs.length) return null;
    let keys = [];
    for (const o of objs.slice(0, 30)) for (const k of Object.keys(o)) if (!keys.includes(k) && k !== 'id' && k !== '__proto__' && cellish(o[k])) keys.push(k);
    if (!keys.length) return null;
    keys.sort((a, b) => (KEY_ORDER.indexOf(a) + 1 || 99) - (KEY_ORDER.indexOf(b) + 1 || 99));
    keys = keys.slice(0, 6);
    const numeric = keys.map(k => objs.every(o => o[k] == null || typeof o[k] === 'number') && !['severity', 'degree'].includes(k));
    const wt = numeric.map(x => x ? 1 : 3), sum = wt.reduce((a, b) => a + b, 0);
    return { head: keys.map(lab), ltr: numeric.map((x, j) => x ? j : -1).filter(j => j >= 0), w: wt.map(x => Math.round(100 * x / sum)), rows: objs.map(o => keys.map(k => cellOf(k, o[k]))) };
  }
  const hasBody = s => s && (s.pairs.length || s.tables.length || s.bullets.length);
  const section = (title, intro) => ({ title, intro: intro || '', pairs: [], tables: [], bullets: [] });
  // Any value of unknown shape -> one section of pairs, tables and bullet lines.
  function genericSection(title, data, intro){
    if (data == null) return null;
    const s = section(title, intro);
    if (Array.isArray(data)) {
      if (data.every(scalar)) s.bullets = data.map(x => txt(x)).filter(Boolean).slice(0, 30);
      else { const t = objTable(data); if (t) s.tables.push({ caption: '', table: t }); }
    } else if (isObj(data)) {
      for (const k of Object.keys(data)) {
        const v = data[k];
        if (k === '__proto__' || k === 'id' || k === 'version' || typeof v === 'function') continue;
        if (Array.isArray(v)) {
          if (!v.length) continue;
          if (v.every(scalar)) { if (s.bullets.length < 30) s.bullets.push(...v.map(x => txt(x)).filter(Boolean).slice(0, 30 - s.bullets.length)); }
          else { const t = objTable(v); if (t && s.tables.length < 4) s.tables.push({ caption: lab(k), table: t }); }
        } else if (isObj(v)) {
          const ents = Object.entries(v).filter(([a, x]) => a !== '__proto__' && scalar(x));
          if (ents.length && ents.length === Object.keys(v).length && s.tables.length < 4)
            s.tables.push({ caption: lab(k), table: { head: ['البند', 'القيمة'], ltr: [1], w: [70, 30], rows: ents.slice(0, 200).map(([a, x]) => [txt(a, 200) || '—', cellOf(k, x)]) } });
        } else if (scalar(v) && s.pairs.length < 12) {
          const c = cellOf(k, v); if (c !== '—' && c !== '') s.pairs.push([lab(k), c]);
        }
      }
    } else if (scalar(data)) s.bullets.push(txt(data));
    return hasBody(s) ? s : null;
  }
  // A scorecard that follows the shared Card contract -> up to three sections.
  function cardSections(card, label){
    if (!isObj(card)) return [];
    const head = section(label || 'بطاقة التقييم', 'درجات تُحسب بقواعد ثابتة من مؤشرات قابلة للقياس، وليست حكماً من مختص.');
    if (typeof card.overall === 'number' && isFinite(card.overall)) head.pairs.push(['الدرجة الكلية', `${num(card.overall, 0)} من 100`]);
    if (card.grade) head.pairs.push(['التقدير', txt(card.grade, 4) + (card.gradeLabel ? ' · ' + txt(card.gradeLabel, 60) : '')]);
    const dims = (Array.isArray(card.dims) ? card.dims : []).filter(isObj);
    if (dims.length) head.tables.push({ caption: 'الأبعاد', table: { head: ['البعد', 'الدرجة', 'الوزن', 'المعيار المرجعي', 'الدليل'], ltr: [1, 2], w: [22, 10, 10, 22, 36],
      rows: dims.map(d => [txt(d.name, 120) || '—', typeof d.score === 'number' && isFinite(d.score) ? num(d.score, 0) : 'غير مقيس', cellOf('w', d.weight), txt(d.standard, 120) || '—', txt(d.evidence, 300) || '—']) } });
    if (Array.isArray(card.summary)) head.bullets = card.summary.map(x => txt(x)).filter(Boolean).slice(0, 12);
    const out = [];
    if (hasBody(head)) out.push(head);
    const fx = section((label || 'بطاقة التقييم') + ': القوة والضعف والفجوات');
    const rowsFx = [];
    const add = (arr, kind, k) => (Array.isArray(arr) ? arr : []).filter(isObj).forEach(x => rowsFx.push([kind, txt(x.t, 200) || '—', cellOf(k, x[k]), txt(x.e, 300) || '—']));
    add(card.strengths, 'قوة', 'degree'); add(card.weaknesses, 'ضعف', 'severity'); add(card.gaps, 'فجوة', 'severity'); add(card.manipulation, 'مؤشر تلاعب', 'severity');
    if (rowsFx.length) { fx.tables.push({ caption: '', table: { head: ['النوع', 'البند', 'الدرجة أو الشدة', 'الدليل'], ltr: [], w: [13, 33, 14, 40], rows: rowsFx } }); out.push(fx); }
    const comp = (Array.isArray(card.compliance) ? card.compliance : []).filter(isObj);
    if (comp.length) { const cs = section((label || 'بطاقة التقييم') + ': مطابقة المعايير', 'مقارنة استرشادية بمتطلبات منشورة، وليست شهادة مطابقة أو رأياً قانونياً.');
      cs.tables.push({ caption: '', table: { head: ['الحالة', 'المعيار', 'البند المرجعي', 'المتطلب', 'الدليل'], ltr: [], w: [12, 16, 14, 26, 32],
        rows: comp.map(c => [cellOf('status', c.status), txt(c.standard, 80) || '—', txt(c.clause, 60) || '—', txt(c.t, 200) || '—', txt(c.e, 300) || '—']) } });
      out.push(cs); }
    return out;
  }
  function integritySection(r){
    if (!isObj(r)) return null;
    const s = section('مؤشرات السلامة والتلاعب', 'مؤشرات تستدعي التحقق وليست إثباتاً لتلاعب أو اختلاق.');
    const flags = (Array.isArray(r.flags) ? r.flags : []).filter(isObj).sort((a, b) => (+b.severity || 0) - (+a.severity || 0));
    const checks = (Array.isArray(r.checks) ? r.checks : []).filter(isObj);
    if (flags.length) s.tables.push({ caption: 'المؤشرات المرصودة', table: { head: ['الشدة', 'الفئة', 'المؤشر', 'الدليل', 'المرجع'], ltr: [], w: [10, 13, 27, 36, 14],
      rows: flags.map(x => [cellOf('severity', x.severity), cellOf('category', x.category), txt(x.t, 200) || '—', txt(x.e, 300) || '—', txt(x.standard, 80) || '—']) } });
    else if (checks.length) s.bullets.push('لم يُرصد أي مؤشر في الفحوص المنفّذة.');
    if (checks.length) s.tables.push({ caption: 'الفحوص المنفّذة', table: { head: ['الحالة', 'الفحص', 'التفصيل'], ltr: [], w: [16, 34, 50], rows: checks.map(c => [cellOf('status', c.status), txt(c.t, 200) || '—', txt(c.e, 300) || '—']) } });
    return hasBody(s) ? s : null;
  }
  // raw: { card, integrity, weights, audit, models, failed: [names] } as returned by the other modules.
  function extrasModel(raw){
    raw = isObj(raw) ? raw : {};
    const out = [];
    out.push(...cardSections(raw.card));
    const ig = integritySection(raw.integrity); if (ig) out.push(ig);
    const w = genericSection('أوزان البنود ودرجة الخطر', raw.weights, 'أوزان مُدخلة أو مشتقة في تبويب الأوزان، كما ضُبطت عند التصدير.'); if (w) out.push(w);
    const au = genericSection('نتائج قائمة التدقيق', raw.audit, 'ما أُكّد أو رُصد في قائمة التدقيق. قائمة استرشادية وليست شهادة.'); if (au) out.push(au);
    const mo = genericSection('الأوزان النسبية للمتغيرات', raw.models, 'حصة كل متغير مستقل من التباين المفسَّر في النموذج، كما حُسبت في تبويب النماذج.'); if (mo) out.push(mo);
    const failed = (Array.isArray(raw.failed) ? raw.failed : []).filter(x => typeof x === 'string');
    if (failed.length) { const f = section('أقسام لم تُضمَّن'); f.bullets.push(`تعذّر قراءة: ${failed.join('، ')}. لم تُضمَّن في هذا الملف.`); out.push(f); }
    return out;
  }

  /* ---------- multi-file (corpus) report ---------- */
  const TYPE_AR = { table: 'جدول', doc: 'مستند', image: 'صورة', web: 'صفحة ويب', html: 'صفحة ويب', zip: 'أرشيف', other: 'غير مدعوم' };
  // ctx: { data: {items, cards, summary} from MB.api.corpus.current(), integrity, date }
  function corpusModel(ctx){
    const d = isObj(ctx.data) ? ctx.data : {}, items = (Array.isArray(d.items) ? d.items : []).filter(isObj), cards = (Array.isArray(d.cards) ? d.cards : []).filter(isObj);
    const byName = new Map(cards.filter(c => typeof c.name === 'string').map(c => [c.name, c]));
    const cardFor = (it, i) => byName.get(it.name) || (cards.length === items.length && !cards[i].name ? cards[i] : null);
    const list = items.length ? items : cards.map(c => ({ name: c.name, type: c.kind }));
    const ov = c => c && typeof c.overall === 'number' && isFinite(c.overall) ? c.overall : null;
    const rows = list.map((it, i) => { const c = items.length ? cardFor(it, i) : cards[i], w = c && Array.isArray(c.weaknesses) ? c.weaknesses.filter(isObj).sort((a, b) => (+b.severity || 0) - (+a.severity || 0))[0] : null;
      const nm = [it.name, it.path, it.relPath].find(x => typeof x === 'string' && x); return [nm ? clip(nm.replace(/\s+/g, ' '), 160) : '—', TYPE_AR[it.type] || txt(it.type, 30) || '—', ov(c) == null ? '—' : num(ov(c), 0), c && c.grade ? txt(c.grade, 4) : '—', w ? txt(w.t, 160) : '—']; });
    const scores = list.map((it, i) => ov(items.length ? cardFor(it, i) : cards[i])).filter(x => x != null);
    const counts = {}; list.forEach(it => { const k = TYPE_AR[it.type] || 'أخرى'; counts[k] = (counts[k] || 0) + 1; });
    const findings = [`حُلّل ${list.length} ملف: ${Object.keys(counts).map(k => `${counts[k]} ${k}`).join('، ') || '—'}.`];
    if (scores.length) findings.push(`متوسط الدرجة الكلية للملفات المقيّمة (${scores.length}): ${num(mean(scores), 0)} من 100، وأدناها ${num(Math.min(...scores), 0)} وأعلاها ${num(Math.max(...scores), 0)}.`);
    const extra = [];
    const sm = d.summary;
    if (isObj(sm) && ('overall' in sm || 'dims' in sm)) extra.push(...cardSections(sm, 'البطاقة الإجمالية'));
    else { const g = genericSection('ملخص الملفات', sm); if (g) extra.push(g); }
    const ig = integritySection(ctx.integrity); if (ig) extra.push(ig);
    const failed = (Array.isArray(ctx.failed) ? ctx.failed : []).filter(x => typeof x === 'string');
    if (failed.length) { const f = section('أقسام لم تُضمَّن'); f.bullets.push(`تعذّر قراءة: ${failed.join('، ')}.`); extra.push(f); }
    return { kind: 'corpus', title: txt(ctx.title, 120) || 'تقرير الملفات المتعددة', sub: `تقرير تحليل ملفات متعددة · ${ctx.date}${d.sample ? ' · ملفات تجريبية' : ''}`,
      findings, ins: insOf(null), dfTitle: '', comp: null, extra,
      files: { head: ['الملف', 'النوع', 'الدرجة', 'التقدير', 'أشد نقطة ضعف'], ltr: [2], w: [30, 11, 9, 9, 41], rows },
      limits: ['كل ملف يُحلَّل منفرداً بالقواعد نفسها، والمقارنة بين أنواع مختلفة من الملفات تقريبية.', 'الدرجات تُشتق بقواعد ثابتة من مؤشرات قابلة للعدّ، ولا تحكم على صحة المحتوى.', 'مؤشرات السلامة تستدعي التحقق ولا تثبت تلاعباً.', 'هذا التقرير يعرض أسماء الملفات ودرجاتها دون محتواها الخام.'] };
  }
  // A JSON copy of the multi-file report: results only, never the raw rows, document text, image bytes or file handles.
  const DROP = new Set(['file', 'rows', 'doc', 'bytes', 'pdf', 'blob', 'raw', 'blocks', 'tables', 'src', 'html', 'text', 'data']);
  function cleanJSON(x, depth = 0){
    if (depth > 8) return null;
    if (scalar(x) || x === null) return typeof x === 'number' && !isFinite(x) ? null : x;
    if (Array.isArray(x)) return x.slice(0, 5000).map(v => cleanJSON(v, depth + 1));
    if (!isObj(x) || (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null)) return null;
    const o = {}; for (const k of Object.keys(x)) if (k !== '__proto__' && !DROP.has(k) && typeof x[k] !== 'function') { const v = cleanJSON(x[k], depth + 1); if (v !== undefined) o[k] = v; }
    return o;
  }
  function corpusPayload(data, integrity, now){
    const d = isObj(data) ? data : {};
    return { app: 'mostabeen', kind: 'corpus-report', version: VERSION, savedAt: now || new Date().toISOString(),
      items: cleanJSON(Array.isArray(d.items) ? d.items : []), cards: cleanJSON(Array.isArray(d.cards) ? d.cards : []), summary: cleanJSON(d.summary === undefined ? null : d.summary), integrity: cleanJSON(integrity || null) };
  }

  /* ---------- report branding: organisation, logo, title, author, date, confidentiality, cover page ---------- */
  // Saved in the project file and applied to Word, PowerPoint and HTML. The logo is a PNG or JPEG data URL (≤ 1.5 MB).
  const CONF = ['', 'عام', 'للاستخدام الداخلي', 'سري', 'سري للغاية'];
  const LOGO_MAX = 2100000;   // characters of the data URL, about 1.5 MB of image
  if (typeof window !== 'undefined') setTimeout(() => { try { rasterDefaultLogo(); } catch (e) {} }, 0);
  const emptyBrand = () => ({ cover: true, org: '', title: '', author: '', date: '', conf: '', logo: null });
  function cleanBrand(o){
    const b = emptyBrand(); if (!isObj(o)) return b;
    const one = (x, n) => str(x, n).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    b.cover = o.cover !== false; b.org = one(o.org, 160); b.title = one(o.title, 200); b.author = one(o.author, 160);
    b.date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : '';
    b.conf = CONF.includes(o.conf) ? o.conf : '';
    const L = o.logo;
    if (isObj(L) && typeof L.data === 'string' && L.data.length <= LOGO_MAX && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(L.data)) {
      const w = +L.w, h = +L.h;
      if (w > 0 && h > 0 && w < 20000 && h < 20000) b.logo = { data: L.data, w: Math.round(w), h: Math.round(h) };
    }
    return b;
  }
  const brandUsed = b => !!(b && (b.org || b.title || b.author || b.date || b.conf || b.logo));
  // Puts the branding on a report model: the title, the date line and a `brand` block the builders read.
  // Mostabeen's own logo is used on the report cover when the user has not added their organisation's logo.
  const DEFAULT_LOGO_SVG = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 533.7 120\" role=\"img\" aria-label=\"مُستبين\"><title>مُستبين</title><path transform=\"translate(0 90.3) scale(0.09844134536505332)\" fill=\"#10282b\" d=\"M1356 0L1356 -202Q1364 -202 1370 -174.5Q1376 -147 1376 -102Q1376 -56 1370 -28Q1364 0 1356 0ZM1321 0Q1237 0 1177 -34Q1117 -68 1085 -132.5Q1053 -197 1053 -286L1053 -525L1227 -525L1227 -286Q1227 -253 1234.5 -235Q1242 -217 1262.5 -209.5Q1283 -202 1321 -202L1356 -202L1356 0ZM929 -223Q856 -223 786.5 -233.5Q717 -244 651 -263L651 -473Q709 -449 781 -437Q853 -425 929 -425Q1007 -425 1077 -437.5Q1147 -450 1207 -474L1207 -263Q1142 -244 1072.5 -233.5Q1003 -223 929 -223ZM424 285Q327 285 255 251.5Q183 218 135.5 158Q88 98 64 18.5Q40 -61 40 -153Q40 -189 44 -225.5Q48 -262 56 -297L224 -266Q218 -237 216 -209Q214 -181 214 -153Q214 -77 235.5 -24Q257 29 303.5 56Q350 83 424 83Q498 83 548.5 56Q599 29 625 -24Q651 -77 651 -156L651 -525L825 -525L825 -156Q825 -62 799 18Q773 98 721.5 158Q670 218 595.5 251.5Q521 285 424 285ZM433 -527Q391 -527 364 -554Q337 -581 337 -623Q337 -665 364 -692Q391 -719 433 -719Q475 -719 502 -692Q529 -665 529 -623Q529 -581 502 -554Q475 -527 433 -527ZM1227 241Q1194 241 1172.5 219.5Q1151 198 1151 165Q1151 132 1172.5 110.5Q1194 89 1227 89Q1260 89 1281.5 110.5Q1303 132 1303 165Q1303 198 1281.5 219.5Q1260 241 1227 241ZM1053 241Q1020 241 998.5 219.5Q977 198 977 165Q977 132 998.5 110.5Q1020 89 1053 89Q1086 89 1108 110.5Q1130 132 1130 165Q1130 198 1108 219.5Q1086 241 1053 241ZM1356 0L1356 -202L1413 -202Q1451 -202 1471 -209.5Q1491 -217 1499 -235Q1507 -253 1507 -286L1507 -525L1681 -525L1681 -286Q1681 -197 1648.5 -133Q1616 -69 1556.5 -35Q1497 -1 1413 0ZM1775 0Q1691 0 1631 -34Q1571 -68 1539 -132.5Q1507 -197 1507 -286L1681 -286Q1681 -253 1688.5 -235Q1696 -217 1716.5 -209.5Q1737 -202 1775 -202L1809 -202L1809 0ZM1809 0L1809 -202Q1818 -202 1823.5 -174.5Q1829 -147 1829 -102Q1829 -56 1823.5 -28Q1818 0 1809 0ZM1356 0Q1347 0 1341.5 -28Q1336 -56 1336 -102Q1336 -147 1341.5 -174.5Q1347 -202 1356 -202ZM1581 302Q1539 302 1512 275Q1485 248 1485 206Q1485 164 1512 137Q1539 110 1581 110Q1624 110 1650.5 137Q1677 164 1677 206Q1677 248 1650.5 275Q1624 302 1581 302ZM1809 0L1809 -202L1866 -202Q1904 -202 1924 -209.5Q1944 -217 1952 -235Q1960 -253 1960 -286L1960 -525L2134 -525L2134 -286Q2134 -197 2101.5 -133Q2069 -69 2009.5 -35Q1950 -1 1866 0ZM2228 0Q2144 0 2084 -34Q2024 -68 1992 -132.5Q1960 -197 1960 -286L2134 -286Q2134 -253 2141.5 -235Q2149 -217 2169.5 -209.5Q2190 -202 2228 -202L2262 -202L2262 0ZM2262 0L2262 -202Q2271 -202 2276.5 -174.5Q2282 -147 2282 -102Q2282 -56 2276.5 -28Q2271 0 2262 0ZM1809 0Q1800 0 1794.5 -28Q1789 -56 1789 -102Q1789 -147 1794.5 -174.5Q1800 -202 1809 -202ZM2122 -615Q2089 -615 2067.5 -636Q2046 -657 2046 -690Q2046 -724 2067.5 -745.5Q2089 -767 2122 -767Q2156 -767 2177 -745.5Q2198 -724 2198 -690Q2198 -657 2177 -636Q2156 -615 2122 -615ZM1948 -615Q1915 -615 1893.5 -636Q1872 -657 1872 -690Q1872 -724 1893.5 -745.5Q1915 -767 1948 -767Q1982 -767 2003.5 -745.5Q2025 -724 2025 -690Q2025 -657 2003.5 -636Q1982 -615 1948 -615ZM3347 0Q3263 0 3203 -34Q3143 -68 3111 -132.5Q3079 -197 3079 -286L3253 -286Q3253 -253 3261 -235Q3269 -217 3289 -209.5Q3309 -202 3347 -202L3382 -202L3382 0ZM2262 0Q2253 0 2247.5 -28Q2242 -56 2242 -102Q2242 -147 2247.5 -174.5Q2253 -202 2262 -202ZM3033 0Q2980 0 2931.5 -24.5Q2883 -49 2851 -101Q2819 -153 2816 -233L2913 -279Q2914 -238 2940 -216.5Q2966 -195 2996 -195Q3028 -195 3053.5 -217.5Q3079 -240 3079 -286L3079 -525L3253 -525L3253 -250Q3253 -164 3221 -108.5Q3189 -53 3139 -26.5Q3089 0 3033 0ZM2262 0L2262 -202L2318 -202Q2357 -202 2377 -209.5Q2397 -217 2405 -235Q2413 -253 2413 -286L2413 -427L2586 -427L2586 -286Q2586 -197 2554 -132.5Q2522 -68 2462.5 -34Q2403 0 2318 0ZM2701 0Q2648 0 2599.5 -24.5Q2551 -49 2518.5 -101Q2486 -153 2483 -233L2580 -279Q2582 -238 2608 -216.5Q2634 -195 2664 -195Q2696 -195 2721.5 -217.5Q2747 -240 2747 -286L2747 -476L2921 -476L2921 -250Q2921 -164 2889 -108.5Q2857 -53 2807 -26.5Q2757 0 2701 0ZM3382 0L3382 -202Q3391 -202 3396.5 -174.5Q3402 -147 3402 -102Q3402 -56 3396.5 -28Q3391 0 3382 0ZM3830 -637Q3802 -637 3763.5 -643.5Q3725 -650 3687 -662L3715 -743Q3742 -734 3773 -728.5Q3804 -723 3829 -723Q3838 -723 3846 -724Q3854 -725 3862 -726Q3848 -745 3840 -765Q3832 -785 3832 -807Q3832 -837 3846.5 -862Q3861 -887 3886 -902Q3911 -917 3941 -917Q3986 -917 4016 -886Q4046 -855 4046 -806Q4046 -758 4015 -719Q3984 -680 3935 -658.5Q3886 -637 3830 -637ZM3943 -767Q3951 -776 3955 -786.5Q3959 -797 3959 -808Q3959 -819 3954.5 -824.5Q3950 -830 3942 -830Q3933 -830 3925.5 -824Q3918 -818 3918 -807Q3918 -797 3924.5 -787.5Q3931 -778 3943 -767ZM3382 0L3382 -202Q3422 -202 3450.5 -213Q3479 -224 3504 -249.5Q3529 -275 3557 -316Q3583 -352 3613 -389Q3643 -426 3680 -457.5Q3717 -489 3762.5 -508Q3808 -527 3866 -527Q3923 -527 3968 -503Q4013 -479 4044.5 -436.5Q4076 -394 4092.5 -336Q4109 -278 4109 -209Q4109 -151 4095 -86.5Q4081 -22 4056 32L3888 -35Q3911 -75 3923 -119.5Q3935 -164 3935 -209Q3935 -271 3916 -299.5Q3897 -328 3863 -328Q3840 -328 3813.5 -313.5Q3787 -299 3758 -270Q3729 -241 3697 -196Q3649 -127 3602.5 -84Q3556 -41 3503.5 -20.5Q3451 0 3382 0ZM4046 -170L4056 32Q3953 38 3877.5 30.5Q3802 23 3745.5 4Q3689 -15 3645 -45Q3601 -75 3563 -115L3676 -234Q3709 -200 3758.5 -184.5Q3808 -169 3879 -167Q3950 -165 4046 -170ZM3382 0Q3373 0 3367.5 -28Q3362 -56 3362 -102Q3362 -147 3367.5 -174.5Q3373 -202 3382 -202Z\"/><g transform=\"translate(408 -27.6) scale(0.3207)\"><circle cx=\"282\" cy=\"196\" r=\"81\" fill=\"none\" stroke=\"#0a6b6b\" stroke-width=\"58\"/><path d=\"M226 254C206 290 200 330 200 376q0 48-48 48h-36\" fill=\"none\" stroke=\"#0a6b6b\" stroke-width=\"58\" stroke-linecap=\"round\"/><circle cx=\"282\" cy=\"196\" r=\"30\" fill=\"#f3d27a\"/></g></svg>";
  let defaultLogo = null;
  function rasterDefaultLogo(){
    if (defaultLogo || typeof document === 'undefined' || typeof Image === 'undefined') return;
    try {
      const im = new Image(), W = 1067, Hh = 240;
      im.onload = () => { try { const c = document.createElement('canvas'); c.width = W; c.height = Hh; const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, Hh); g.drawImage(im, 0, 0, W, Hh); defaultLogo = { data: c.toDataURL('image/png'), w: W, h: Hh }; } catch (e) {} };
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(DEFAULT_LOGO_SVG);
    } catch (e) {}
  }
  function applyBrand(m, raw){
    rasterDefaultLogo();
    const b = cleanBrand(raw);
    if (!b.logo && defaultLogo) b.logo = defaultLogo;
    if (!brandUsed(b)) return m;
    if (b.title) m.title = b.title;
    if (b.date) m.sub = m.sub.replace(/\d{4}-\d{2}-\d{2}/, b.date);
    m.brand = b; return m;
  }
  const b64bytes = d => { const s64 = d.slice(d.indexOf(',') + 1);
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s64, 'base64'));
    const bin = atob(s64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  // Logo box that keeps the aspect ratio inside maxW × maxH (any unit).
  const fitBox = (L, maxW, maxH) => { const r = Math.min(maxW / L.w, maxH / L.h); return { w: L.w * r, h: L.h * r }; };
  const coverLines = (m, b) => [b.author ? ['إعداد', b.author] : null, ['التاريخ', b.date || (m.sub.match(/\d{4}-\d{2}-\d{2}/) || [''])[0]], b.conf ? ['التصنيف', b.conf] : null].filter(x => x && x[1]);

  /* ---------- Word ---------- */
  // X is the `docx` library object. Returns a docx.Document; the caller packs it (Packer.toBlob / toBuffer).
  function buildDocx(X, m){
    const fn = FONTS.includes(m.font) ? m.font : 'Arial', FONT = { ascii: fn, hAnsi: fn, cs: fn, eastAsia: fn };
    const run = (text, o = {}) => new X.TextRun({ text: String(text), rightToLeft: !o.ltr, font: FONT, language: { value: o.ltr ? 'en-US' : 'ar-SA', bidirectional: 'ar-SA' }, size: o.size || 22, sizeComplexScript: o.size || 22, bold: !!o.bold, boldComplexScript: !!o.bold, color: o.color });
    const para = (kids, o = {}) => new X.Paragraph(Object.assign({ bidirectional: true, spacing: { before: 0, after: 120, line: 320 }, children: [].concat(kids) }, o));
    const H = { 1: X.HeadingLevel.HEADING_1, 2: X.HeadingLevel.HEADING_2 };
    const head = (t, lv = 2) => para(run(t, { bold: true, size: lv === 1 ? 40 : 28, color: '1F3A5F' }), { heading: H[lv], keepNext: true, spacing: { before: lv === 1 ? 0 : 320, after: 140 } });
    const bullet = (kids, mark = '•') => para([run(mark + ' ', { bold: true })].concat(kids), { indent: { start: 360, hanging: 260 } });
    const item = (x, mark) => [bullet(run(x.t, { bold: true }), mark), para(run(x.e, { size: 19, color: '5B6770' }), { indent: { start: 360 }, spacing: { before: 0, after: 160, line: 300 } })];
    const edge = { style: X.BorderStyle.SINGLE, size: 4, color: 'C5CCD3' }, borders = { top: edge, bottom: edge, left: edge, right: edge };
    const cell = (t, o = {}) => new X.TableCell({ borders, width: o.w ? { size: o.w, type: X.WidthType.PERCENTAGE } : undefined, shading: o.head ? { fill: 'E8EEF4', type: X.ShadingType.CLEAR, color: 'auto' } : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 }, children: [para(run(t, { ltr: o.ltr, bold: o.head || o.bold, size: 20 }), { spacing: { before: 0, after: 0, line: 280 } })] });
    const table = t => new X.Table({ visuallyRightToLeft: true, width: { size: 100, type: X.WidthType.PERCENTAGE },
      rows: [new X.TableRow({ tableHeader: true, children: t.head.map((h, j) => cell(h, { head: true, w: t.w && t.w[j] })) })]
        .concat(t.rows.map(r => new X.TableRow({ cantSplit: true, children: r.map((v, j) => cell(v, { ltr: t.ltr.includes(j), w: t.w && t.w[j] })) }))) });
    const pairs = rows => new X.Table({ visuallyRightToLeft: true, width: { size: 100, type: X.WidthType.PERCENTAGE },
      rows: rows.map(([k, v]) => new X.TableRow({ cantSplit: true, children: [cell(k, { bold: true, w: 28 }), cell(v, { w: 72 })] })) });
    const gap = () => para([], { spacing: { before: 0, after: 80 } });
    const out = [], B = m.brand;
    if (B && B.cover) {
      if (B.logo) { const bx = fitBox(B.logo, 220, 110);
        out.push(para(new X.ImageRun({ data: b64bytes(B.logo.data), transformation: { width: Math.round(bx.w), height: Math.round(bx.h) } }), { alignment: X.AlignmentType.CENTER, spacing: { before: 1200, after: 400 } })); }
      if (B.org) out.push(para(run(B.org, { bold: true, size: 30, color: '1F3A5F' }), { alignment: X.AlignmentType.CENTER, spacing: { before: B.logo ? 0 : 1800, after: 600 } }));
      out.push(para(run(m.title, { bold: true, size: 48, color: '1F3A5F' }), { alignment: X.AlignmentType.CENTER, spacing: { before: 600, after: 300 } }));
      out.push(para(run(m.sub.replace(/ · \d{4}-\d{2}-\d{2}/, ''), { size: 22, color: '5B6770' }), { alignment: X.AlignmentType.CENTER, spacing: { before: 0, after: 1200 } }));
      coverLines(m, B).forEach(([k, v]) => out.push(para([run(k + ': ', { bold: true, size: 24 }), run(v, { size: 24, ltr: /^[\d-]+$/.test(v) })], { alignment: X.AlignmentType.CENTER, spacing: { before: 0, after: 160 } })));
      out.push(para([], { pageBreakBefore: true, spacing: { before: 0, after: 0 } }));
    }
    out.push(para(run(m.sub, { size: 19, color: '5B6770' })), head(m.title, 1));
    const list = (title, arr, numbered) => { if (arr.length) { out.push(head(title)); arr.forEach((x, i) => out.push(...item(x, numbered ? (i + 1) + '.' : '•'))); } };
    const extra = s => {
      out.push(head(s.title));
      if (s.intro) out.push(para(run(s.intro, { size: 19, color: '5B6770' })));
      if (s.pairs.length) out.push(pairs(s.pairs), gap());
      s.tables.forEach(t => { if (t.caption) out.push(para(run(t.caption, { bold: true }), { keepNext: true })); out.push(table(t.table), gap()); });
      s.bullets.forEach(t => out.push(bullet(run(t))));
    };
    if (m.kind === 'doc') out.push(head('بطاقة المستند'), pairs(m.card), gap());
    if (m.findings.length) { out.push(head('الملخص التنفيذي')); m.findings.forEach(t => out.push(bullet(run(t)))); }
    if (m.kind === 'corpus') {
      out.push(head('الملفات'));
      if (m.files.rows.length) out.push(table(m.files), gap()); else out.push(para(run('لا توجد ملفات محلّلة.')));
    }
    list('الاستنتاجات', m.ins.cn); list('نقاط القوة', m.ins.st); list('نقاط الضعف', m.ins.wk); list(m.dfTitle, m.ins.df); list('التطوير المطلوب، مرتباً بالأولوية', m.ins.ac, true);
    if (m.kind === 'table') {
      out.push(head('المنهجية والإفصاح'), pairs(m.method), gap());
      if (m.items) out.push(head('نتائج بنود المقياس'), table(m.items.table), para(run('أعلى خيارين: نسبة من اختاروا أعلى نقطتين في المقياس من المجيبين عن البند.', { size: 19, color: '5B6770' }), { spacing: { before: 100, after: 120 } }));
      if (m.nps) out.push(head('صافي نقاط الترويج'), pairs([['السؤال', m.nps.name], ['صافي نقاط الترويج', `${num(m.nps.score, 0)} (فترة الثقة 95%: ${num(m.nps.lo, 0)} إلى ${num(m.nps.hi, 0)})`], ['المروّجون (9–10)', pct(m.nps.p)], ['المحايدون (7–8)', pct(m.nps.pa)], ['المنتقدون (0–6)', pct(m.nps.d)], ['عدد المجيبين', String(m.nps.n)]]), gap());
      if (m.rel) out.push(head('ثبات المقياس'), para([run('ألفا كرونباخ: '), run(m.rel.line, { ltr: true })]), table(m.rel.table), gap());
      out.push(head('الفروق الدالة'));
      if (m.sig.count) { out.push(para(run(`بقيت ${m.sig.count} من ${m.sig.total} مقارنة دالة بعد تصحيح المقارنات المتعددة${m.sig.count > m.sig.table.rows.length ? `، ويعرض الجدول أقوى ${m.sig.table.rows.length}` : ''}.`)), table(m.sig.table), gap()); }
      else out.push(para(run(`لم تبقَ أي مقارنة دالة بعد التصحيح (${m.sig.total} مقارنة).`)));
    } else if (m.kind === 'doc') {
      if (m.keyS.length) { out.push(head('جمل مفتاحية')); m.keyS.forEach(t => out.push(bullet(run(t)))); }
      out.push(head('الأرقام والتواريخ المستخرجة'));
      if (m.facts.table.rows.length) out.push(table(m.facts.table), gap()); else out.push(para(run('لم يُرصد شيء.')));
    }
    (m.extra || []).forEach(extra);
    if (m.comp) out.push(head('الامتثال وحماية البيانات'), para(run(`الجاهزية ${m.comp.pass} من ${m.comp.total}`, { bold: true })), table(compTable(m.comp)), gap());
    out.push(head('حدود التحليل')); m.limits.forEach(t => out.push(bullet(run(t))));
    out.push(para(run(NOTE, { size: 18, color: '5B6770' }), { spacing: { before: 360, after: 0 } }));
    return new X.Document({ creator: B && B.author ? B.author : 'مستبين', title: m.title, description: m.sub,
      styles: { default: { document: { run: { font: FONT, size: 22, sizeComplexScript: 22 } } } },
      sections: [{ properties: { page: { margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } }, titlePage: !!(B && B.cover) },
        headers: B && (B.org || B.conf) ? { default: new X.Header({ children: [para(run([B.org, B.conf].filter(Boolean).join(' · '), { size: 17, color: '5B6770' }), { spacing: { before: 0, after: 0 } })] }), first: new X.Header({ children: [para([])] }) } : undefined,
        children: out }] });
  }

  /* ---------- PowerPoint ---------- */
  // Pptx is the PptxGenJS constructor. Returns the presentation; the caller writes it.
  function buildPptx(Pptx, m){
    const pres = new Pptx(), B = m.brand; pres.layout = 'LAYOUT_WIDE'; pres.rtlMode = true; pres.title = m.title; pres.author = B && B.author ? B.author : 'مستبين'; if (B && B.org) pres.company = B.org;
    const W = 13.33, X0 = .6, CW = W - 2 * X0, INK = '1B2733', SOFT = '5B6770', ACC = '1F5FA8';
    const FF = FONTS.includes(m.font) ? m.font : 'Arial', T = { fontFace: FF, rtlMode: true, align: 'right', lang: 'ar-SA', color: INK };
    let count = 0;
    const slide = title => { const s = pres.addSlide(); count++; s.background = { color: 'FFFFFF' };
      s.addShape(pres.ShapeType.rect, { x: W - .18, y: 0, w: .18, h: 7.5, fill: { color: ACC }, line: { color: ACC } });
      s.addText(clip(title, 80), Object.assign({}, T, { x: X0, y: .35, w: CW, h: .8, fontSize: 28, bold: true, valign: 'middle' }));
      s.addText(String(count), Object.assign({}, T, { x: X0, y: 6.95, w: 1, h: .35, fontSize: 10, color: SOFT, align: 'left', rtlMode: false }));
      if (B && (B.org || B.conf)) s.addText([B.org, B.conf].filter(Boolean).join(' · '), Object.assign({}, T, { x: X0 + 1.2, y: 6.95, w: CW - 1.2, h: .35, fontSize: 10, color: SOFT }));
      return s; };
    const itemRuns = (arr, numbered) => arr.flatMap((x, i) => [
      { text: (numbered ? (i + 1) + '. ' : '') + clip(x.t, 105), options: Object.assign({}, T, { bold: true, fontSize: 15, bullet: numbered ? false : { code: '25A0' }, paraSpaceBefore: 6 }) },
      { text: clip(x.e, 150), options: Object.assign({}, T, { fontSize: 11, color: SOFT, softBreakBefore: true, breakLine: true }) }]);
    const box = (s, runs, o) => s.addText(runs, Object.assign({}, T, { valign: 'top', fit: 'shrink', margin: 4 }, o));
    const none = (s, text, o) => s.addText(text, Object.assign({}, T, { fontSize: 14, color: SOFT, valign: 'top' }, o));
    const bullets = (s, arr, o) => box(s, arr.map(t => ({ text: clip(t, 230), options: Object.assign({}, T, { fontSize: o.fontSize || 16, bullet: { code: '25A0' }, breakLine: true, paraSpaceBefore: 8 }) })), o);
    // PowerPoint tables have no right-to-left flag in this library, so columns are laid out reversed by hand.
    const table = (s, t, o) => { const cw = t.w.map(p => p / 100 * (o.w || CW)).reverse();
      const row = (r, head) => r.map((v, j) => ({ text: clip(v, o.clip || 60), options: { fontFace: FF, fontSize: o.fontSize || 11, bold: head, color: INK, valign: 'middle', align: t.ltr.includes(j) && !head ? 'left' : 'right', rtlMode: !(t.ltr.includes(j) && !head), fill: { color: head ? 'E8EEF4' : 'FFFFFF' } } })).reverse();
      s.addTable([row(t.head, true)].concat(t.rows.map(r => row(r, false))), Object.assign({ x: X0, y: 1.4, w: CW, colW: cw, border: { type: 'solid', pt: .5, color: 'C5CCD3' }, margin: [3, 6, 3, 6], autoPage: false }, o.pos)); };

    const s0 = pres.addSlide(); count++; s0.background = { color: '14304F' };
    if (B && B.cover) {
      // Branded cover: white background so any logo stays legible.
      s0.background = { color: 'FFFFFF' }; s0.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: W, h: .25, fill: { color: '14304F' }, line: { color: '14304F' } });
      if (B.logo) { const bx = fitBox(B.logo, 3, 1.4); s0.addImage({ data: B.logo.data.replace(/^data:/, ''), x: (W - bx.w) / 2, y: .6, w: bx.w, h: bx.h }); }
      if (B.org) s0.addText(clip(B.org, 120), Object.assign({}, T, { x: .8, y: 2.1, w: W - 1.6, h: .6, fontSize: 22, bold: true, color: '14304F', align: 'center' }));
      s0.addText(clip(m.title, 120), Object.assign({}, T, { x: .8, y: 2.8, w: W - 1.6, h: 1.5, fontSize: 38, bold: true, color: INK, align: 'center', valign: 'middle', fit: 'shrink' }));
      s0.addText(m.sub.replace(/ · \d{4}-\d{2}-\d{2}/, ''), Object.assign({}, T, { x: .8, y: 4.35, w: W - 1.6, h: .5, fontSize: 16, color: SOFT, align: 'center' }));
      s0.addText(coverLines(m, B).map(([k, v]) => k + ': ' + v).join('   ·   '), Object.assign({}, T, { x: .8, y: 5.2, w: W - 1.6, h: .5, fontSize: 15, color: INK, align: 'center' }));
      if (B.conf) s0.addText(B.conf, Object.assign({}, T, { x: .8, y: 6.5, w: W - 1.6, h: .45, fontSize: 14, bold: true, color: 'B3402A', align: 'center' }));
    } else {
      s0.addText(clip(m.title, 120), Object.assign({}, T, { x: .8, y: 2.3, w: W - 1.6, h: 1.8, fontSize: 40, bold: true, color: 'FFFFFF', valign: 'middle', fit: 'shrink' }));
      s0.addText(m.sub, Object.assign({}, T, { x: .8, y: 4.2, w: W - 1.6, h: .6, fontSize: 18, color: 'C9D6E4' }));
      s0.addText(B && B.org ? B.org : 'أُنشئ آلياً بأداة مستبين', Object.assign({}, T, { x: .8, y: 6.5, w: W - 1.6, h: .4, fontSize: 12, color: 'C9D6E4' }));
    }

    if (m.kind === 'doc') {
      const s = slide('بطاقة المستند'), half = m.kw ? CW * .46 : CW;
      table(s, { head: ['الخاصية', 'القيمة'], ltr: [], w: [30, 70], rows: m.card }, { w: half, clip: 110, fontSize: 12, pos: { x: X0 + CW - half, w: half } });
      if (m.kw) s.addChart(pres.ChartType.bar, [{ name: 'التكرار', labels: m.kw.labels, values: m.kw.values }], { x: X0, y: 1.3, w: CW * .5, h: 5.4, barDir: 'bar', catAxisOrientation: 'maxMin', chartColors: [ACC], showLegend: false, showValue: true, showTitle: true, title: m.kw.title, titleFontFace: FF, titleFontSize: 13, catAxisLabelFontFace: FF, catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valAxisMinVal: 0, dataLabelFontSize: 10 });
    }
    const extraSlide = sec => { const s = slide(sec.title); let y = 1.3;
      if (sec.pairs.length) { none(s, sec.pairs.slice(0, 6).map(([k, v]) => k + ': ' + v).join(' · '), { x: X0, y, w: CW, h: .5, fontSize: 14, color: INK }); y += .6; }
      const t = sec.tables[0];
      if (t) { const rows = t.table.rows.slice(0, MAX_SLIDE_ROWS); table(s, Object.assign({}, t.table, { rows }), { clip: 70, fontSize: 10.5, pos: { y } });
        const more = t.table.rows.length > rows.length ? `يعرض الجدول ${rows.length} من ${t.table.rows.length} صفاً؛ التفاصيل كاملة في تقرير وورد.` : sec.intro;
        if (more) none(s, more, { x: X0, y: 6.45, w: CW, h: .4, fontSize: 11 }); }
      else if (sec.bullets.length) bullets(s, sec.bullets.slice(0, 7), { x: X0, y, w: CW, h: 6.6 - y, fontSize: 15 });
      else if (sec.intro) none(s, sec.intro, { x: X0, y, w: CW, h: .5 }); };
    if (m.kind === 'corpus') {
      const k = slide('أبرز النتائج'); bullets(k, m.findings.slice(0, 6), { x: X0, y: 1.35, w: CW, h: 5.4, fontSize: 16 });
      const f = slide('الملفات'), rows = m.files.rows.slice(0, MAX_SLIDE_ROWS);
      if (rows.length) { table(f, Object.assign({}, m.files, { rows }), { clip: 60, fontSize: 11 });
        if (m.files.rows.length > rows.length) none(f, `يعرض الجدول ${rows.length} من ${m.files.rows.length} ملفاً؛ القائمة كاملة في تقرير وورد.`, { x: X0, y: 6.45, w: CW, h: .4, fontSize: 12 }); }
      else none(f, 'لا توجد ملفات محلّلة.', { x: X0, y: 1.4, w: CW, h: .6 });
      (m.extra || []).forEach(extraSlide);
      bullets(slide('حدود التحليل'), m.limits.slice(0, 8), { x: X0, y: 1.35, w: CW, h: 5.2, fontSize: 15 });
      return pres;
    }
    const key = slide(m.kind === 'doc' ? 'الاستنتاجات' : 'أبرز النتائج');
    if (m.kind === 'table' && m.findings.length) bullets(key, m.findings.slice(0, 6), { x: X0, y: 1.35, w: CW, h: 5.4, fontSize: 16 });
    else if (m.ins.cn.length) box(key, itemRuns(m.ins.cn.slice(0, 6)), { x: X0, y: 1.35, w: CW, h: 5.4 });
    else none(key, 'لا توجد بيانات كافية لاستنتاج.', { x: X0, y: 1.4, w: CW, h: .6 });

    const sw = slide('نقاط القوة ونقاط الضعف'), half = (CW - .4) / 2;
    [['نقاط القوة', m.ins.st, X0 + half + .4, '1E7B4F', 'لم يُرصد ما يبلغ عتبة القوة.'], ['نقاط الضعف', m.ins.wk, X0, 'B3402A', 'لم يُرصد ما يبلغ عتبة الضعف.']].forEach(([t, arr, x, col, empty]) => {
      sw.addText(t + (arr.length > 5 ? ` (أهم 5 من ${arr.length})` : ''), Object.assign({}, T, { x, y: 1.3, w: half, h: .45, fontSize: 18, bold: true, color: col }));
      if (arr.length) box(sw, itemRuns(arr.slice(0, 5)), { x, y: 1.8, w: half, h: 4.95 }); else none(sw, empty, { x, y: 1.85, w: half, h: .6 }); });

    const act = slide('التطوير المطلوب' + (m.ins.ac.length > 6 ? ` (أهم 6 من ${m.ins.ac.length})` : ''));
    if (m.ins.ac.length) box(act, itemRuns(m.ins.ac.slice(0, 6), true), { x: X0, y: 1.35, w: CW, h: 5.4 }); else none(act, 'لا توصيات آلية.', { x: X0, y: 1.4, w: CW, h: .6 });

    if (m.kind === 'table') {
      if (m.items) { const c = m.items.chart, s = slide(c.title + (c.partial ? ' · أعلى ستة وأدنى ستة' : ''));
        s.addChart(pres.ChartType.bar, [{ name: 'المتوسط', labels: c.labels, values: c.values }], { x: X0, y: 1.3, w: CW, h: 5.5, barDir: 'bar', catAxisOrientation: 'maxMin', chartColors: [ACC], showLegend: false, showValue: true, dataLabelFormatCode: '0.00', dataLabelFontSize: 10, catAxisLabelFontFace: FF, catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valAxisMinVal: 0, valAxisMaxVal: c.max }); }
      if (m.nps) { const n = m.nps, s = slide('صافي نقاط الترويج');
        s.addChart(pres.ChartType.doughnut, [{ name: 'صافي نقاط الترويج', labels: ['المروّجون (9–10)', 'المحايدون (7–8)', 'المنتقدون (0–6)'], values: [n.p, n.pa, n.d].map(v => +(100 * v).toFixed(1)) }], { x: X0, y: 1.3, w: CW * .55, h: 5.5, holeSize: 55, chartColors: ['1E7B4F', 'A9B4BF', 'B3402A'], showLegend: true, legendPos: 'b', legendFontFace: FF, legendFontSize: 12, showPercent: true, showValue: false, dataLabelColor: 'FFFFFF', dataLabelFontSize: 12 });
        s.addText(num(n.score, 0), Object.assign({}, T, { x: X0 + CW * .58, y: 2.2, w: CW * .42, h: 1.3, fontSize: 66, bold: true, color: ACC, align: 'center', rtlMode: false }));
        s.addText(`فترة الثقة 95%: من ${num(n.lo, 0)} إلى ${num(n.hi, 0)} · n = ${n.n}`, Object.assign({}, T, { x: X0 + CW * .58, y: 3.6, w: CW * .42, h: .5, fontSize: 14, color: SOFT, align: 'center' }));
        s.addText(clip(n.name, 120), Object.assign({}, T, { x: X0 + CW * .58, y: 4.2, w: CW * .42, h: 1, fontSize: 13, color: SOFT, align: 'center', valign: 'top' })); }
      const sg = slide('الفروق الدالة بعد تصحيح المقارنات المتعددة'), rows = m.sig.table.rows.slice(0, MAX_SLIDE_ROWS);
      if (rows.length) { table(sg, Object.assign({}, m.sig.table, { rows }), { clip: 46, fontSize: 11 });
        none(sg, `${m.sig.count} من ${m.sig.total} مقارنة دالة عند 5% بعد تصحيح بنجاميني–هوكبرغ${m.sig.count > rows.length ? `، والجدول يعرض أقوى ${rows.length}` : ''}.`, { x: X0, y: 6.45, w: CW, h: .4, fontSize: 12 }); }
      else none(sg, `لم تبقَ أي مقارنة دالة بعد التصحيح (${m.sig.total} مقارنة).`, { x: X0, y: 1.4, w: CW, h: .6 });
    }
    (m.extra || []).forEach(extraSlide);
    const cp = slide(`الامتثال وحماية البيانات · الجاهزية ${m.comp.pass} من ${m.comp.total}`), done = m.comp.manual.filter(r => r[0] === 'مؤكَّد').length;
    table(cp, { head: ['الحالة', 'الفحص الآلي', 'التفصيل'], ltr: [], w: [14, 30, 56], rows: m.comp.auto.slice(0, 9) }, { clip: 105, fontSize: 10.5 });
    none(cp, `البنود اليدوية المؤكَّدة: ${done} من ${m.comp.manual.length}. قائمة استرشادية وليست شهادة امتثال أو رأياً قانونياً.`, { x: X0, y: 6.45, w: CW, h: .4, fontSize: 12 });

    const lm = slide('حدود التحليل');
    bullets(lm, m.limits.slice(0, 8), { x: X0, y: 1.35, w: CW, h: 5.2, fontSize: 15 });
    return pres;
  }

  /* ---------- HTML (one self-contained file: styles and logo inline, no script, no external request) ---------- */
  const H = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function buildHtml(m){
    const B = m.brand, o = [];
    const tbl = t => `<table><thead><tr>${t.head.map(h => `<th>${H(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map((v, j) => `<td${t.ltr.includes(j) ? ' dir="ltr" class="n"' : ''}>${H(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const pairs = rows => tbl({ head: ['البند', 'القيمة'], ltr: [], rows });
    const list = (title, arr, numbered) => { if (arr.length) o.push(`<h2>${H(title)}</h2><${numbered ? 'ol' : 'ul'}>${arr.map(x => `<li><b>${H(x.t)}</b><br><small>${H(x.e)}</small></li>`).join('')}</${numbered ? 'ol' : 'ul'}>`); };
    const bullets = arr => `<ul>${arr.map(t => `<li>${H(t)}</li>`).join('')}</ul>`;
    if (B && B.cover) o.push(`<section class="cover">${B.logo ? `<img class="logo" src="${H(B.logo.data)}" alt="${H(B.org || 'الشعار')}">` : ''}${B.org ? `<p class="org">${H(B.org)}</p>` : ''}
      <h1>${H(m.title)}</h1><p class="muted">${H(m.sub.replace(/ · \d{4}-\d{2}-\d{2}/, ''))}</p>${coverLines(m, B).map(([k, v]) => `<p><b>${H(k)}:</b> ${H(v)}</p>`).join('')}${B.conf ? `<p class="conf">${H(B.conf)}</p>` : ''}</section>`);
    o.push(`<p class="muted">${H(m.sub)}</p><h1>${H(m.title)}</h1>`);
    if (m.kind === 'doc') o.push('<h2>بطاقة المستند</h2>' + pairs(m.card));
    if (m.findings.length) o.push('<h2>الملخص التنفيذي</h2>' + bullets(m.findings));
    if (m.kind === 'corpus') o.push('<h2>الملفات</h2>' + (m.files.rows.length ? tbl(m.files) : '<p>لا توجد ملفات محلّلة.</p>'));
    list('الاستنتاجات', m.ins.cn); list('نقاط القوة', m.ins.st); list('نقاط الضعف', m.ins.wk); list(m.dfTitle, m.ins.df); list('التطوير المطلوب، مرتباً بالأولوية', m.ins.ac, true);
    if (m.kind === 'table') {
      o.push('<h2>المنهجية والإفصاح</h2>' + pairs(m.method));
      if (m.items) o.push('<h2>نتائج بنود المقياس</h2>' + tbl(m.items.table));
      if (m.nps) o.push('<h2>صافي نقاط الترويج</h2>' + pairs([['السؤال', m.nps.name], ['صافي نقاط الترويج', `${num(m.nps.score, 0)} (فترة الثقة 95%: ${num(m.nps.lo, 0)} إلى ${num(m.nps.hi, 0)})`], ['المروّجون (9–10)', pct(m.nps.p)], ['المحايدون (7–8)', pct(m.nps.pa)], ['المنتقدون (0–6)', pct(m.nps.d)], ['عدد المجيبين', String(m.nps.n)]]));
      if (m.rel) o.push(`<h2>ثبات المقياس</h2><p dir="ltr">${H(m.rel.line)}</p>` + tbl(m.rel.table));
      o.push('<h2>الفروق الدالة</h2>' + (m.sig.count ? `<p>بقيت ${m.sig.count} من ${m.sig.total} مقارنة دالة بعد تصحيح المقارنات المتعددة.</p>` + tbl(m.sig.table) : `<p>لم تبقَ أي مقارنة دالة بعد التصحيح (${m.sig.total} مقارنة).</p>`));
    } else if (m.kind === 'doc') {
      if (m.keyS.length) o.push('<h2>جمل مفتاحية</h2>' + bullets(m.keyS));
      o.push('<h2>الأرقام والتواريخ المستخرجة</h2>' + (m.facts.table.rows.length ? tbl(m.facts.table) : '<p>لم يُرصد شيء.</p>'));
    }
    (m.extra || []).forEach(x => { o.push(`<h2>${H(x.title)}</h2>${x.intro ? `<p class="muted">${H(x.intro)}</p>` : ''}${x.pairs.length ? pairs(x.pairs) : ''}${x.tables.map(t => (t.caption ? `<h3>${H(t.caption)}</h3>` : '') + tbl(t.table)).join('')}${x.bullets.length ? bullets(x.bullets) : ''}`); });
    if (m.comp) o.push(`<h2>الامتثال وحماية البيانات</h2><p><b>الجاهزية ${m.comp.pass} من ${m.comp.total}</b></p>` + tbl(compTable(m.comp)));
    o.push('<h2>حدود التحليل</h2>' + bullets(m.limits) + `<p class="muted small">${H(NOTE)}</p>`);
    const band = B && (B.org || B.conf) ? `<div class="band">${H([B.org, B.conf].filter(Boolean).join(' · '))}</div>` : '';
    return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${H(m.title)}</title><style>
:root{--ink:#1b2733;--soft:#5b6770;--line:#c5ccd3;--bg:#fff;--head:#e8eef4;--acc:#1f3a5f}
@media (prefers-color-scheme:dark){:root{--ink:#e6edf3;--soft:#9aa7b2;--line:#3a4652;--bg:#12181e;--head:#1d2731;--acc:#9cc3ec}}
body{margin:0 auto;max-width:960px;padding:24px 16px;font-family:${H(m.font || 'Arial')},Tahoma,sans-serif;color:var(--ink);background:var(--bg);line-height:1.7}
h1,h2,h3{color:var(--acc)}table{border-collapse:collapse;width:100%;margin:8px 0 16px;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:4px 8px;text-align:right;vertical-align:top}
th{background:var(--head)}td.n{text-align:left}.muted{color:var(--soft)}.small{font-size:.85em}.band{color:var(--soft);font-size:.85em;border-bottom:1px solid var(--line);padding-bottom:6px;margin-bottom:12px}
.cover{text-align:center;min-height:80vh;display:flex;flex-direction:column;justify-content:center;border-bottom:2px solid var(--line);margin-bottom:24px;break-after:page}
.cover .logo{max-width:240px;max-height:120px;margin:0 auto 24px;object-fit:contain}.org{font-size:1.4em;font-weight:bold}.conf{color:#b3402a;font-weight:bold;margin-top:24px}
@media print{.band{position:running(h)}}
</style></head><body>${band}${o.join('\n')}</body></html>`;
  }

  /* ================= browser side ================= */
  const inDoc = () => S.mode === 'doc';
  const inCorpus = () => S.mode === 'corpus';
  const today = () => new Date().toISOString().slice(0, 10);
  let font = 'Arial', brand = emptyBrand();
  // Calls another module defensively: a missing module gives null, a failing one is named in the report.
  async function ask(name, fn, failed){
    try { const r = fn(); return r && typeof r.then === 'function' ? await r : (r === undefined ? null : r); }
    catch (e) { failed.push(name); return null; }
  }
  const pick = (o, names) => o && names.map(n => o[n]).find(f => typeof f === 'function');
  async function gatherExtras(){
    const api = (typeof MB !== 'undefined' && MB.api) || {}, doc = inDoc(), snap = doc ? { D, DA } : { S, A }, failed = [], raw = { failed };
    if (api.score && typeof api.score[doc ? 'doc' : 'table'] === 'function') raw.card = await ask('بطاقة التقييم', () => api.score[doc ? 'doc' : 'table'](snap), failed);
    if (api.integrity && typeof api.integrity[doc ? 'doc' : 'table'] === 'function') raw.integrity = await ask('مؤشرات السلامة', () => api.integrity[doc ? 'doc' : 'table'](snap), failed);
    if (api.weights && typeof api.weights.current === 'function') raw.weights = await ask('أوزان البنود', () => api.weights.current(), failed);
    if (api.audit && typeof api.audit.current === 'function') raw.audit = await ask('قائمة التدقيق', () => api.audit.current(), failed);
    const mf = pick(api.models, ['relativeWeights', 'relWeights', 'relative', 'current']);
    if (mf) raw.models = await ask('الأوزان النسبية', () => mf.call(api.models), failed);
    return extrasModel(raw);
  }
  async function corpusData(){
    const api = (typeof MB !== 'undefined' && MB.api) || {}, failed = [];
    const data = api.corpus && typeof api.corpus.current === 'function' ? await ask('الملفات', () => api.corpus.current(), failed) : null;
    const integrity = data && api.integrity && typeof api.integrity.corpus === 'function' ? await ask('مؤشرات السلامة', () => api.integrity.corpus(Array.isArray(data.items) ? data.items : []), failed) : null;
    return { data, integrity, failed };
  }
  async function model(){
    if (inCorpus()) { const c = await corpusData(); return applyBrand(Object.assign(corpusModel({ data: c.data, integrity: c.integrity, failed: c.failed, date: today() }), { font }), brand); }
    const m = inDoc() ? docModel({ D, DA, DOC_MANUAL, date: today() }) : tableModel({ S, A, MANUAL, findings: findings().map(plain).map(x => x.replace(/\bNPS\b/g, 'صافي نقاط الترويج')), date: today() });
    m.extra = await gatherExtras(); m.font = font;
    return applyBrand(m, brand);
  }
  async function lib(k){
    if (!window[LIBS[k]]) await MB.lib(k);
    if (!window[LIBS[k]]) throw new Error('lib');
    return window[LIBS[k]];
  }
  let working = '';
  async function exportFile(kind){
    if (working) return;
    working = kind; refresh();
    try {
      const stem = inCorpus() ? 'mostabeen-files-report' : inDoc() ? 'mostabeen-document-report' : 'mostabeen-report';
      if (kind === 'json') {
        const c = await corpusData();
        if (!c.data) { toast('لا توجد نتائج ملفات متعددة لتصديرها'); return; }
        await saveFile(stem + '.json', JSON.stringify(corpusPayload(c.data, c.integrity), null, 1), 'application/json'); return;
      }
      if (kind === 'html') { await saveFile(stem + '.html', buildHtml(await model()), 'text/html'); return; }
      let L;
      try { L = await lib(kind); } catch (e) { toast('تعذّر تحميل مكتبة التصدير من مجلد التطبيق (vendor). تأكد أن المجلد كامل بجانب الصفحة'); return; }
      const m = await model();
      if (kind === 'docx') await saveFile(stem + '.docx', await L.Packer.toBlob(buildDocx(L, m)), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      else await saveFile(stem + '.pptx', await buildPptx(L, m).write({ outputType: 'blob' }), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    } catch (e) { console.error('module export', e); toast('تعذّر إنشاء الملف'); }
    finally { working = ''; refresh(); }
  }

  /* ---------- project: save and restore ---------- */
  const current = () => ({ mode: S.mode, S, D, brand });
  function applyPayload(p){
    if (p.brand) brand = cleanBrand(p.brand);
    if (p.mode === 'doc') {
      loadDoc(p.doc); D.checks = Object.assign({}, p.checks); analyzeDoc(); render();
      return true;
    }
    const t = p.table, st = p.settings, before = S.cols;
    loadTable(tableRows(p), t.name, t.sample);
    if (S.cols === before) return false;                       // the core refused the table and said why
    const saved = new Map(t.headers.map((h, j) => [h, t.cols[j]]));   // by name: a preprocessing module may have reshaped the columns
    S.cols.forEach(c => { const o = saved.get(c.name); if (!o) return;
      if (o.compKey) c.compKey = o.compKey;
      if (!o.type || o.type === c.type || (o.type === 'scale' && !scaleOk(c))) return;
      setType(c, o.type); if (o.type !== 'pii') c.pii = null; });
    if (st.rel) S.rel = new Set(st.rel);
    if (st.qi) S.qi = new Set(st.qi);
    S.pop = st.pop && st.pop >= S.n ? st.pop : null; S.checks = Object.assign({}, st.checks); if (st.title) S.title = st.title;
    analyze();
    return true;
  }
  let ack = false;
  function saveProject(){
    if (!ack) { toast('أكّد أولاً أنك تعلم أن ملف المشروع يحتوي البيانات الخام'); return; }
    saveFile('mostabeen-project.json', JSON.stringify(makePayload(current())), 'application/json');
  }
  async function openProject(file){
    try {
      const p = parsePayload(await file.text());
      if (applyPayload(p)) toast('فُتح المشروع: ' + (p.mode === 'doc' ? p.doc.name : p.table.name));
    } catch (e) {
      const known = e && /[\u0600-\u06FF]/.test(e.message);          // parsePayload explains itself in Arabic
      if (!known) console.error('module export', e);
      toast(known ? e.message : 'تعذّر فتح ملف المشروع');
    }
  }

  /* ---------- local autosave (IndexedDB). Everything here may fail; the module works without it. ---------- */
  const store = { started: false, ok: null, on: false, meta: null, timer: null, ref: null, sig: '', failed: false };
  function idb(mode, fn){
    return new Promise((ok, no) => {
      try {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onerror = () => no(rq.error); rq.onblocked = () => no(new Error('blocked'));
        rq.onsuccess = () => { const db = rq.result;
          try { const tx = db.transaction('kv', mode), r = fn(tx.objectStore('kv'));
            tx.oncomplete = () => { db.close(); ok(r && r.result); }; tx.onerror = tx.onabort = () => { db.close(); no(tx.error); };
          } catch (e) { db.close(); no(e); } };
      } catch (e) { no(e); }
    });
  }
  function init(){
    if (store.started) return; store.started = true;
    if (typeof indexedDB === 'undefined' || typeof document === 'undefined') { store.ok = false; return; }
    Promise.all([idb('readonly', s => s.get('pref')), idb('readonly', s => s.get('meta'))])
      .then(([pref, meta]) => { store.ok = true; store.on = !!(pref && pref.on); store.meta = meta || null; if (store.on) watch(); refresh(); })
      .catch(() => { store.ok = false; refresh(); });
  }
  const isSample = () => inDoc() ? !!(D && D.sample) : !!S.sample;
  const brandSig = () => JSON.stringify(Object.assign({}, brand, { logo: brand.logo ? brand.logo.data.length + ':' + brand.logo.data.slice(-40) : null }));
  const signature = () => brandSig() + (inDoc() ? JSON.stringify(D.checks) : JSON.stringify([S.cols.map(c => c.type), S.rel && [...S.rel], S.qi && [...S.qi], S.pop, S.checks, S.title]));
  // Runs on a slow timer while autosave is on: saves only when the data object or a manual choice has changed.
  function tick(force){
    if (!store.on || store.ok === false) return;
    try {
      const ref = inDoc() ? D : S.cols, sig = signature();
      if (!force && ref === store.ref && sig === store.sig) return;
      store.ref = ref; store.sig = sig;
      if (isSample()) return;
      const p = makePayload(current()), meta = { savedAt: p.savedAt, mode: p.mode, name: p.mode === 'doc' ? p.doc.name : p.table.name };
      idb('readwrite', s => { s.put(p, 'session'); s.put(meta, 'meta'); })
        .then(() => { store.meta = meta; store.failed = false; refresh(); })
        .catch(() => { if (!store.failed) toast('تعذّر الحفظ التلقائي على هذا الجهاز'); store.failed = true; refresh(); });
    } catch (e) { console.error('module export', e); }
  }
  function watch(){ if (!store.timer) store.timer = setInterval(tick, 3000); }
  function setAuto(on){
    store.on = on; store.ref = null;
    if (on) { watch(); tick(true); } else if (store.timer) { clearInterval(store.timer); store.timer = null; }
    idb('readwrite', s => { s.put({ on }, 'pref'); }).catch(() => { store.ok = false; store.on = false; toast('التخزين المحلي غير متاح في هذا المتصفح'); refresh(); });
    refresh();
  }
  function restoreSession(){
    idb('readonly', s => s.get('session')).then(p => {
      if (!p) { store.meta = null; toast('لا توجد جلسة محفوظة'); refresh(); return; }
      if (applyPayload(parsePayload(p))) toast('استُعيدت الجلسة المحفوظة');
    }).catch(e => { console.error('module export', e); toast('تعذّر استعادة الجلسة المحفوظة'); });
  }
  function deleteSession(){
    idb('readwrite', s => { s.delete('session'); s.delete('meta'); })
      .then(() => { store.meta = null; store.ref = null; toast(store.on ? 'حُذفت الجلسة المحفوظة. سيُحفظ العمل الحالي عند أول تغيير' : 'حُذفت الجلسة المحفوظة'); refresh(); })
      .catch(() => toast('تعذّر حذف الجلسة المحفوظة'));
  }

  /* ---------- view ---------- */
  // Re-draws only this module's panel (after an asynchronous step), keeping focus where it was.
  function refresh(){
    if (typeof document === 'undefined') return;
    const p = document.getElementById(inCorpus() ? 'p-cexport' : inDoc() ? 'p-dexport' : 'p-export');
    if (!p || p.dataset.stale) return;
    const act = document.activeElement && document.activeElement.id;
    p.innerHTML = view();
    if (act && /^c?export-/.test(act)) { const e = document.getElementById(act); if (e) e.focus({ preventScroll: true }); }
  }
  const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const fontSel = id => `<label for="${id}">خط الملفين: <select id="${id}">${FONTS.map(x => `<option value="${x}"${x === font ? ' selected' : ''}>${x}</option>`).join('')}</select></label>`;
  const extrasNote = () => { const api = (typeof MB !== 'undefined' && MB.api) || {}, have = [['score', 'بطاقة التقييم'], ['integrity', 'مؤشرات السلامة'], ['weights', 'أوزان البنود والخطر'], ['audit', 'نتائج قائمة التدقيق'], ['models', 'الأوزان النسبية']].filter(([k]) => api[k]).map(x => x[1]);
    return have.length ? `ويضيف الملفان عند توفرها: ${have.join('، ')}.` : 'لا تتوفر في هذه النسخة أقسام إضافية (بطاقة التقييم، مؤشرات السلامة، الأوزان، التدقيق).'; };
  // Branding form. px is the id prefix of the panel ('export' or 'cexport'); values live in `brand` and are saved with the project.
  function brandView(px){
    const b = brand, inp = (k, lbl, ph, type) => `<label for="${px}-b-${k}" class="small" style="display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 200px">${lbl}<input type="${type || 'text'}" id="${px}-b-${k}" value="${esc(b[k])}" placeholder="${esc(ph || '')}" maxlength="200" style="width:100%;box-sizing:border-box"></label>`;
    return `<div class="sheet"><header><h2>هوية التقرير</h2><span class="muted small">تظهر في تقرير وورد وعرض باوربوينت وتقرير صفحة الويب وتُحفظ في ملف المشروع</span></header>
      <div class="row" style="gap:10px;align-items:flex-end">${inp('org', 'اسم الجهة', 'مثال: إدارة الموارد البشرية')}${inp('title', 'عنوان التقرير', (inCorpus() ? 'تقرير الملفات المتعددة' : inDoc() ? String(D && D.name || '') : S.title || 'تقرير الاستبانة'))}</div>
      <div class="row" style="gap:10px;align-items:flex-end;margin-top:8px">${inp('author', 'إعداد', 'اسم المعدّ أو الفريق')}${inp('date', 'تاريخ التقرير', '', 'date')}
        <label for="${px}-b-conf" class="small" style="display:flex;flex-direction:column;gap:4px;flex:1 1 160px">درجة السرية<select id="${px}-b-conf">${CONF.map(c => `<option value="${c}"${c === b.conf ? ' selected' : ''}>${c || 'بلا تصنيف'}</option>`).join('')}</select></label></div>
      <div class="row" style="gap:10px;margin-top:10px;align-items:center">
        ${b.logo ? `<img src="${b.logo.data}" alt="الشعار" id="${px}-b-preview" style="max-height:48px;max-width:140px;object-fit:contain;background:#fff;border-radius:4px;padding:2px">` : '<span class="muted small">لا يوجد شعار</span>'}
        <button id="${px}-b-pick">${b.logo ? 'غيّر الشعار' : 'أضف شعاراً (PNG أو JPEG)'}</button>${b.logo ? `<button id="${px}-b-drop">أزل الشعار</button>` : ''}
        <input type="file" id="${px}-b-file" accept="image/png,image/jpeg" hidden aria-label="ملف الشعار">
        <label for="${px}-b-cover" class="small"><input type="checkbox" id="${px}-b-cover"${b.cover ? ' checked' : ''}> صفحة غلاف</label></div>
      <p class="muted small" style="margin-top:8px">الشعار يُضمَّن داخل الملفات نفسها (حتى 1.5 ميغابايت). درجة السرية تُطبع على الغلاف وفي رأس كل صفحة أو شريحة، وهي تسمية فقط لا تحمي الملف ولا تشفّره. إن تركت العنوان أو التاريخ فارغاً يُستخدم عنوان التحليل وتاريخ اليوم.</p></div>`;
  }
  function readLogo(file){
    if (!file) return;
    if (!/^image\/(png|jpeg)$/.test(file.type)) { toast('الشعار يجب أن يكون صورة PNG أو JPEG'); return; }
    if (file.size > 1.5 * 1024 * 1024) { toast('حجم الشعار أكبر من 1.5 ميغابايت'); return; }
    const fr = new FileReader();
    fr.onerror = () => toast('تعذّرت قراءة صورة الشعار');
    fr.onload = () => { const im = new Image();
      im.onload = () => { const c = cleanBrand(Object.assign({}, brand, { logo: { data: String(fr.result), w: im.naturalWidth, h: im.naturalHeight } }));
        if (!c.logo) { toast('تعذّرت قراءة صورة الشعار'); return; } brand = c; refresh(); };
      im.onerror = () => toast('ملف الشعار ليس صورة صالحة'); im.src = String(fr.result); };
    fr.readAsDataURL(file);
  }
  function cview(){
    const api = (typeof MB !== 'undefined' && MB.api) || {}, has = !!(api.corpus && typeof api.corpus.current === 'function');
    const dis = working || !has ? ' disabled' : '', lbl = (k, t) => working === k ? 'جارٍ تجهيز الملف…' : t;
    return `<div class="sheet"><header><h2>تصدير تقرير الملفات المتعددة</h2><span class="muted small">تقرير وورد وعرض باوربوينت وتقرير صفحة ويب وملف بيانات</span></header>
      ${has ? '' : '<p class="muted">تحليل الملفات المتعددة غير متاح في هذه النسخة، فلا يوجد ما يُصدَّر.</p>'}
      <div class="row"><button id="cexport-docx" class="primary"${dis}>${lbl('docx', 'تنزيل تقرير وورد')}</button>
      <button id="cexport-pptx"${dis}>${lbl('pptx', 'تنزيل عرض باوربوينت')}</button>
      <button id="cexport-html"${dis}>${lbl('html', 'تنزيل تقرير صفحة ويب')}</button>
      <button id="cexport-json"${dis}>${lbl('json', 'تنزيل النتائج (ملف بيانات)')}</button></div>
      <div class="row" style="margin-top:10px">${fontSel('cexport-font')}</div>
      <p class="small" style="margin-top:10px">يتضمن التقرير: قائمة الملفات بنوعها ودرجتها وتقديرها وأشد نقطة ضعف فيها، والبطاقة الإجمالية، ومؤشرات السلامة عند توفرها، وحدود التحليل.</p>
      <p class="muted small">يُبنى على جهازك دون إنترنت. ملف البيانات يحمل النتائج والبطاقات فقط دون البيانات الخام، لكن أسماء الملفات والأدلة المقتبسة قد تكشف معلومات شخصية: راجعه قبل مشاركته. الخط ${font} يجب أن يكون مثبتاً على جهاز القارئ.</p></div>${brandView('cexport')}`;
  }
  function view(){
    if (inCorpus()) return cview();
    init();
    const doc = inDoc(), piiCols = doc ? 0 : S.cols.filter(c => c.type === 'pii').length, piiN = doc ? (DA.piiN || 0) : 0;
    const what = doc ? 'نص المستند كاملاً وجداوله' : `الجدول الخام كاملاً (${S.n} صف × ${S.cols.length} عمود)`;
    const found = doc ? (piiN ? `رُصد في هذا المستند <span class="num">${piiN}</span> معرّف شخصي.` : '') : (piiCols ? `في هذا الجدول <span class="num">${piiCols}</span> عمود بيانات شخصية، وستُحفظ قيمه كما هي.` : '');
    const contents = doc
      ? 'بطاقة المستند، الاستنتاجات ونقاط القوة والضعف والخلل والتطوير المطلوب، الجمل المفتاحية، أعداد الأرقام والتواريخ المستخرجة، قائمة الامتثال، وحدود التحليل.'
      : 'الملخص التنفيذي، الاستنتاجات ونقاط القوة والضعف والخلل والتطوير المطلوب، المنهجية، متوسطات البنود ونسبة أعلى خيارين، صافي نقاط الترويج، الثبات، الفروق الدالة، قائمة الامتثال، وحدود التحليل.';
    const m = store.meta;
    const auto = store.ok === false
      ? '<p class="muted">التخزين المحلي غير متاح في هذا المتصفح أو في هذا العرض. استخدم «حفظ المشروع» بدلاً منه.</p>'
      : store.ok == null ? '<p class="muted">جارٍ فحص التخزين المحلي…</p>'
      : `<div class="row"><label for="export-auto"><input type="checkbox" id="export-auto"${store.on ? ' checked' : ''}> احفظ عملي تلقائياً على هذا الجهاز</label></div>
        ${store.on && isSample() ? '<p class="small muted">البيانات التجريبية لا تُحفظ تلقائياً. حمّل ملفك ليبدأ الحفظ.</p>' : ''}
        ${store.failed ? '<p class="small"><span class="pill bad">تعذّر الحفظ</span> قد تكون مساحة التخزين ممتلئة أو محجوبة.</p>' : ''}
        ${m ? `<div class="check"><span class="pill ok">جلسة محفوظة</span><div><b>${esc(m.name)}</b> · ${m.mode === 'doc' ? 'مستند' : 'جدول'}<br><small class="muted">آخر حفظ: <span class="num">${esc(when(m.savedAt))}</span></small></div></div>
          <div class="row" style="margin-top:10px"><button id="export-restore" class="primary">استعادة الجلسة المحفوظة</button><button id="export-forget">حذف الجلسة المحفوظة</button></div>`
          : '<p class="small muted">لا توجد جلسة محفوظة على هذا الجهاز.</p>'}`;
    return `<div class="sheet"><header><h2>تصدير التقرير</h2><span class="muted small">${doc ? 'تقرير المستند' : 'تقرير الاستبانة'}</span></header>
      <div class="row"><button id="export-docx" class="primary"${working ? ' disabled' : ''}>${working === 'docx' ? 'جارٍ تجهيز الملف…' : 'تنزيل تقرير وورد'}</button>
      <button id="export-pptx"${working ? ' disabled' : ''}>${working === 'pptx' ? 'جارٍ تجهيز الملف…' : 'تنزيل عرض باوربوينت'}</button>
      <button id="export-html"${working ? ' disabled' : ''}>${working === 'html' ? 'جارٍ تجهيز الملف…' : 'تنزيل تقرير صفحة ويب'}</button></div>
      <div class="row" style="margin-top:10px">${fontSel('export-font')}</div>
      <p class="small" style="margin-top:10px">يتضمن تقرير وورد: ${contents} عرض باوربوينت موجز، وفيه ${doc ? 'رسم بياني لأكثر المفردات تكراراً' : 'رسم بياني لمتوسطات البنود وآخر لصافي نقاط الترويج عند وجودهما'}.</p>
      <p class="muted small">يُبنى الملفان على جهازك من الأرقام المحسوبة، ولا تُرسل بياناتك إلى أي خادم. يعمل دون إنترنت. تقرير وورد جداول ونص بلا رسوم، ولا يشمل الترجيح. ${extrasNote()} الخط ${font}، وهو مثبت عادةً في نظامَي ويندوز وماك، ويعتمد الشكل النهائي على خطوط جهاز القارئ. راجع الملف قبل إرساله. تقرير صفحة الويب ملف واحد يُفتح في أي متصفح دون إنترنت، بالمحتوى نفسه لتقرير وورد.</p></div>
    ${brandView('export')}
    <div class="sheet"><header><h2>ملف المشروع</h2><span class="muted small">لمتابعة العمل لاحقاً أو على جهاز آخر</span></header>
      <p>يحفظ ملف المشروع ${what}، ومعه هوية التقرير، و${doc ? 'ما أكّدته في قائمة الامتثال' : 'أنواع الأعمدة التي عدّلتها، وبنود الثبات، والمعرّفات شبه المباشرة، وحجم المجتمع، وعنوان التقرير، وما أكّدته في قائمة الامتثال'}.</p>
      <div class="check"><span class="pill warn">تنبيه</span><div><b>ملف المشروع يحتوي البيانات الخام كما هي، ومنها أي بيانات شخصية.</b><br><small class="muted">${found} عامله كما تعامل الملف الأصلي: لا ترسله لغير المخوّلين، واحذفه عند انتهاء الحاجة.</small></div></div>
      <div class="row" style="margin-top:10px"><label for="export-ack"><input type="checkbox" id="export-ack"${ack ? ' checked' : ''}> أعلم أن الملف يحتوي البيانات الخام</label></div>
      <div class="row" style="margin-top:10px"><button id="export-save" class="primary">حفظ المشروع</button><button id="export-open">فتح مشروع</button>
      <input type="file" id="export-file" accept=".json,application/json" hidden aria-label="ملف المشروع"></div>
      <p class="muted small" style="margin-top:10px">فتح مشروع يستبدل ما في الصفحة الآن. يُعاد التحليل من البيانات عند الفتح، فلا تُحفظ النتائج نفسها. لا يُحفظ ما ضُبط داخل التبويبات الإضافية (مثل النماذج أو الترجيح)، ولا أوراق ملف Excel الأخرى.</p></div>
    <div class="sheet"><header><h2>الحفظ التلقائي على هذا الجهاز</h2><span class="muted small">اختياري، ومتوقف ما لم تفعّله</span></header>
      ${auto}
      <p class="muted small" style="margin-top:10px">تُحفظ نسخة واحدة في قاعدة التخزين الداخلية لهذا المتصفح وتحتوي البيانات الخام نفسها. لا تفعّله على جهاز مشترك. قد يمسح المتصفح هذا التخزين دون إنذار، فلا تعتمد عليه بديلاً عن ملف المشروع.</p></div>`;
  }
  function click(t){
    if (!t || !t.id || !/^c?export-/.test(t.id)) return false;
    if (t.id === 'cexport-docx') exportFile('docx');
    else if (t.id === 'cexport-pptx') exportFile('pptx');
    else if (t.id === 'cexport-json') exportFile('json');
    else if (t.id === 'cexport-html' || t.id === 'export-html') exportFile('html');
    else if (/^c?export-b-pick$/.test(t.id)) document.getElementById(t.id.replace(/pick$/, 'file')).click();
    else if (/^c?export-b-drop$/.test(t.id)) { brand.logo = null; refresh(); }
    else if (t.id === 'export-docx') exportFile('docx');
    else if (t.id === 'export-pptx') exportFile('pptx');
    else if (t.id === 'export-save') saveProject();
    else if (t.id === 'export-open') document.getElementById('export-file').click();
    else if (t.id === 'export-restore') restoreSession();
    else if (t.id === 'export-forget') deleteSession();
    else return false;
    return true;
  }
  function change(t){
    if (!t || !t.id || !/^c?export-/.test(t.id)) return false;
    if (t.id === 'export-font' || t.id === 'cexport-font') { font = FONTS.includes(t.value) ? t.value : 'Arial'; refresh(); }
    else if (t.id === 'export-ack') ack = t.checked;
    else if (/^c?export-b-(org|title|author|date|conf)$/.test(t.id)) { const k = t.id.replace(/^c?export-b-/, ''); brand = Object.assign(cleanBrand(Object.assign({}, brand, { [k]: t.value })), { logo: brand.logo }); }
    else if (/^c?export-b-cover$/.test(t.id)) brand.cover = t.checked;
    else if (/^c?export-b-file$/.test(t.id)) { const fl = t.files && t.files[0]; t.value = ''; readLogo(fl); }
    else if (t.id === 'export-auto') setAuto(t.checked);
    else if (t.id === 'export-file') { const fl = t.files && t.files[0]; t.value = ''; if (fl) openProject(fl); }
    else return false;
    return true;
  }
  addModule({ id: 'export', label: 'التصدير والحفظ', mode: 'table', after: 'rep', render: view, click, change, onAnalyze: init });
  addModule({ id: 'dexport', label: 'التصدير والحفظ', mode: 'doc', after: 'drep', render: view });
  addModule({ id: 'cexport', label: 'التصدير', mode: 'corpus', render: view, click, change });

  if (typeof module !== 'undefined' && module.exports) module.exports = { CONF, cleanBrand, applyBrand, buildHtml, VERSION, LIBS, FONTS, extrasModel, cardSections, integritySection, genericSection, corpusModel, corpusPayload, makePayload, parsePayload, tableRows, tableModel, docModel, buildDocx, buildPptx, plain, clip };
})();
