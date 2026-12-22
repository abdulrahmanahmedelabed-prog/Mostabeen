// الواجهة المبسّطة (shell): a phone-app style layer used on phone, desktop and browser alike.
// Simple mode (default): a start screen, a three-step flow (choose files → analysing → result) and a bottom navigation bar.
// Expert mode («وضع الخبير»): the original header and tab rail, unchanged, behind the same bottom bar.
// It recomputes nothing: the result screen reads MB.api.overview.model() (score, integrity, insights, plan) or A.ins / DA.ins.
(function(){
  /* ================= pure helpers (tested in tests/shell.test.js) ================= */
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Glossary: expert phrase → plain Arabic. Longer phrases first so they win over their parts.
  const GLOSSARY = [
    ['فروق ذات دلالة إحصائية', 'فروق حقيقية وليست صدفة'], ['فروق دالة إحصائياً', 'فروق حقيقية وليست صدفة'], ['فروق دالة إحصائيا', 'فروق حقيقية وليست صدفة'],
    ['غير دالة إحصائياً', 'قد تكون صدفة'], ['غير دال إحصائياً', 'قد يكون صدفة'], ['ذات دلالة إحصائية', 'حقيقية وليست صدفة'],
    ['دالة إحصائياً', 'حقيقية وليست صدفة'], ['دال إحصائياً', 'حقيقي وليس صدفة'], ['دالة إحصائيا', 'حقيقية وليست صدفة'],
    ['معامل ألفا كرونباخ', 'مقياس ترابط الأسئلة'], ['ألفا كرونباخ', 'مقياس ترابط الأسئلة'], ['الاتساق الداخلي', 'خلوّ النص من التكرار والتعارض'],
    ['الانحراف المعياري', 'مدى تفاوت الإجابات'], ['المتوسط الحسابي', 'المتوسط'], ['حجم الأثر', 'حجم الفرق الفعلي'],
    ['القيم المفقودة', 'الإجابات الناقصة'], ['قيم مفقودة', 'إجابات ناقصة'], ['القيم المتطرفة', 'القيم غير المعتادة'], ['قيم متطرفة', 'قيم غير معتادة'],
    ['القيم الشاذة', 'القيم غير المعتادة'], ['قيم شاذة', 'قيم غير معتادة'], ['معامل الارتباط', 'قوة العلاقة'], ['ارتباط قوي', 'علاقة قوية'], ['ارتباط ضعيف', 'علاقة ضعيفة'],
    ['التصحيح للمقارنات المتعددة', 'الاحتياط من كثرة المقارنات'], ['المقارنات المتعددة', 'كثرة المقارنات'], ['مستوى الدلالة', 'حدّ الثقة'],
    ['البيانات الشخصية', 'معلومات تكشف هوية الأشخاص'], ['إخفاء الهوية', 'حذف ما يكشف الهوية'], ['التوزيع الطبيعي', 'التوزيع المعتاد'],
    ['صافي نقاط الترويج', 'استعداد الناس للتوصية'], ['حجم العينة', 'عدد المشاركين'], ['هامش الخطأ', 'مقدار عدم الدقة المتوقع'],
    ['انحياز', 'ميل غير متوازن'], ['التحيز', 'الميل غير المتوازن'], ['الثبات', 'اتساق الإجابات'], ['الوسيط', 'القيمة الوسطى'], ['التباين', 'التفاوت'],
    // scorecard dimension names (exact terms stay in expert mode)
    ['القوة الإحصائية', 'حجم العينة كافٍ؟'], ['الإفصاح المنهجي', 'هل وُصفت طريقة جمع البيانات؟'], ['التفرّد بين الملفات', 'تكرار الملفات'], ['التفرّد (عدم التكرار)', 'عدم تكرار الصفوف'],
    ['ثبات القياس', 'ترابط الأسئلة في المحور'], ['المصداقية', 'جدية الإجابات'], ['السلامة وعدم التلاعب', 'سلامة الملف واتساق أرقامه'], ['إتاحة الوصول', 'سهولة القراءة لذوي الإعاقة'],
    ['دعم الادعاءات بالأدلة', 'هل الادعاءات موثقة؟'], ['الاختبارات الإحصائية ضعيفة القوة', 'النتائج قد لا تكون موثوقة'], ['الاختبارات الإحصائية', 'المقارنات'],
    ['الجودة التقنية', 'وضوح الصورة'], ['أمان الترميز', 'أمان الصفحة'], ['أساسيات محركات البحث', 'ظهور الصفحة في البحث'], ['شبه المتطابقة', 'المتشابهة جداً'], ['شبه متطابقين', 'متشابهان جداً'],
  ];
  // Short explanations behind «ماذا يعني هذا؟».
  const TIPS = {
    ocrtext: 'نص قرأه البرنامج من الصورة بالتعرّف الضوئي على الحروف دون إنترنت. قد تقع أخطاء في بعض الحروف، فراجعه قبل الاقتباس منه.',
    grade: 'تقدير آلي من 100 يجمع جودة الملف واكتماله وسلامته. ليس حكماً على صحة المحتوى، بل مؤشر يساعدك على ترتيب ما تعالجه أولاً.',
    strengths: 'أمور قاسها البرنامج ووجدها في مستوى جيد. لا تحتاج تدخلاً الآن.',
    problems: 'أمور تقلّل الثقة في النتيجة أو الملف، مرتبة من الأخطر. كل مشكلة معها كلمة تبيّن خطورتها.',
    actions: 'خطوات عملية مقترحة مأخوذة من كل أقسام التحليل بعد دمج المتكرر منها، الأهم أولاً.',
    dup: 'ملفات محتواها متطابق تماماً (البصمة نفسها) أو متقارب جداً في النص. الطريقة: بصمة SHA-256 للتطابق التام، وتشابه جاكارد ≥ 0.8 على مقاطع من خمس كلمات بعد التطبيع (تقدير MinHash) للتقارب. إشارة تستدعي التحقق وليست دليلاً على التلاعب، ولا تكشف الترجمة أو إعادة الصياغة.',
    basis: 'التقدير العام متوسط درجات الملفات التي أمكن تحليلها. الملفات التي تعذّر تحليلها لا تدخل فيه.',
    expert: 'وضع الخبير يعرض كل الأقسام والجداول والأرقام الإحصائية كما هي. الوضع المبسّط يعرض الخلاصة فقط.',
  };
  function simplify(text, expert){
    let s = String(text == null ? '' : text); if (expert) return s;
    for (const [a, b] of GLOSSARY) if (s.indexOf(a) >= 0) s = s.split(a).join(b);
    return stripStats(s);
  }
  // Remove statistical notation (p = .03, r = 0.41, α = .82, χ² …) that a non-specialist cannot read.
  function stripStats(s){
    return String(s == null ? '' : s)
      .replace(/[(\[]\s*[^()\[\]]*?(?:\bp\b|\br\b|α|ρ|η²|ε²|χ²|\bd\b|\bV\b|\bF\b|\bt\b|\bH\b|\bn\b)\s*[=<>≤≥][^()\[\]]*[)\]]/g, '')
      .replace(/(?:\bp\b|\br\b|α|ρ|η²|ε²|χ²|\bF\b|\bH\b)\s*[=<>≤≥]\s*[‎−\-]?(?:\d*\.)?\d+(?:[.,]\d+)?/g, '')
      .replace(/\(\s*[،,;؛]?\s*\)/g, '').replace(/\s+([،,.؛:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  }
  // Traffic light for a grade letter or a 1-5 severity; always returns an icon name and a word, never colour alone.
  function light(x){
    if (typeof x === 'string'){ const g = x.toUpperCase(); return g === 'A' || g === 'B' ? { c: 'good', w: 'جيد', i: 'ok' } : g === 'C' ? { c: 'warn', w: 'يحتاج انتباهاً', i: 'warn' } : { c: 'bad', w: 'يحتاج تدخلاً', i: 'bad' }; }
    const n = Math.round(+x || 1); return n >= 4 ? { c: 'bad', w: 'مهم جداً', i: 'bad' } : n === 3 ? { c: 'warn', w: 'مهم', i: 'warn' } : { c: 'low', w: 'بسيط', i: 'info' };
  }
  // Rough time estimate (seconds) from the picked files: size and kind. Shown as «حوالي …»; it is a guess, not a promise.
  function estimate(files){
    let s = 1.5; (files || []).forEach(f => { const n = String(f && f.name || '').toLowerCase(), mb = (+f.size || 0) / 1e6;
      s += 0.3 + mb * (/\.(pdf|pptx|docx)$/.test(n) ? 1.2 : /\.(jpe?g|png|webp|gif|bmp|tiff?)$/.test(n) ? 0.6 : /\.zip$/.test(n) ? 1.5 : 0.8); });
    return Math.max(2, Math.round(s));
  }
  function timeText(sec){ sec = Math.max(1, Math.round(sec)); if (sec < 60) return sec <= 10 ? 'بضع ثوانٍ' : 'أقل من دقيقة'; const m = Math.round(sec / 60); return m <= 1 ? 'حوالي دقيقة' : m === 2 ? 'حوالي دقيقتين' : m <= 10 ? `حوالي ${m} دقائق` : `حوالي ${m} دقيقة`; }
  // Which of the four progress steps a core / corpus status message belongs to (0-based).
  function stepOf(msg){ const m = String(msg || '');
    if (/تجميع|الملخص|إعداد|التقرير/.test(m)) return 2; if (/تحليل|تهيئة|أنواع|فحص|التعرّف/.test(m)) return 1; if (/قراءة|فك|استخراج/.test(m)) return 0; return -1; }
  // Arabic counted noun (same rule as the core's arN; kept here so the helpers run under Node).
  function countAr(n, f){ if (typeof arN === 'function') return arN(n, f); n = Math.round(+n || 0); const a = Math.abs(n), m = a % 100;
    if (a === 2) return f[1]; const w = a === 1 ? f[0] : a === 0 || (m >= 3 && m <= 10) ? f[2] : m >= 11 ? (f[3] || f[0]) : f[0]; return n.toLocaleString('en-US') + ' ' + w; }
  const F_FILE = ['ملف', 'ملفين', 'ملفات', 'ملفاً'], F_ROW = ['صف', 'صفّان', 'صفوف', 'صفاً'];
  // «وجدنا مجموعتين من النسخ المتطابقة تضمّان 38 ملفاً من 50»
  function dupSummary(groups, total){
    const G = groups || [], k = G.length; if (!k) return 'لم نجد نسخاً مكررة.';
    const files = G.reduce((s, g) => s + g.files.length, 0), exact = G.every(g => g.exact), what = exact ? 'النسخ المتطابقة' : 'الملفات المتطابقة أو المتقاربة جداً';
    const gw = k === 1 ? 'مجموعة واحدة' : k === 2 ? 'مجموعتين' : countAr(k, ['مجموعة', 'مجموعتين', 'مجموعات', 'مجموعةً']);
    const verb = k === 1 ? 'تضمّ' : k === 2 ? 'تضمّان' : 'تضمّ';
    const extra = files - k; // one copy kept per group
    return `وجدنا ${gw} من ${what} ${verb} ${countAr(files, F_FILE)}${total ? ` من ${Number(total).toLocaleString('en-US')}` : ''}${extra > 0 ? `؛ يمكن حذف ${extra === 1 ? 'ملف واحد' : countAr(extra, F_FILE)} والاحتفاظ بنسخة واحدة من كل مجموعة` : ''}`;
  }
  // corpus items → [{type, n, label}] of the files the overall grade is built on
  const KIND = { table: ['جدول أو استبانة', 'جدولين أو استبانتين', 'جداول أو استبانات', 'جدولاً أو استبانة'], doc: ['مستند', 'مستندين', 'مستندات', 'مستنداً'], image: ['صورة', 'صورتين', 'صور', 'صورة'], web: ['صفحة ويب', 'صفحتي ويب', 'صفحات ويب', 'صفحة ويب'] };
  function composition(items){ const c = {}; let skipped = 0;
    (items || []).forEach(it => { if (!it) return; if (it.type === 'skipped' || !it.card){ if (it.type === 'skipped' || it.status === 'error') skipped++; return; } const t = KIND[it.type] ? it.type : 'doc'; c[t] = (c[t] || 0) + 1; });
    return { parts: Object.keys(KIND).filter(t => c[t]).map(t => ({ type: t, n: c[t], label: countAr(c[t], KIND[t]) })), skipped }; }
  // The tab to open for a purpose in a mode, among the tabs that exist.
  const WANT = { ai: { table: ['ai'], doc: ['aid'], corpus: ['aic'] }, check: { table: ['audit-t'], doc: ['audit'], corpus: ['audit-c'] },
    survey: { table: ['collect'], doc: ['qgen'], corpus: ['qgenc'] }, report: { table: ['rep'], doc: ['drep'], corpus: ['creport'] }, dup: { table: [], doc: [], corpus: ['cdup'] },
    files: { table: ['data'], doc: ['dstruct'], corpus: ['files'] } };
  function pickTab(purpose, mode, tabIds){ const l = (WANT[purpose] || {})[mode || 'table'] || []; return l.find(id => (tabIds || []).includes(id)) || ''; }

  /* ================= icons (inline SVG, decorative: aria-hidden) ================= */
  const P = {
    files: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6', folder: 'M3 6h6l2 2h10v11H3z', check: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
    survey: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5', web: 'M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01', sample: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3',
    home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10', result: 'M4 20V10M10 20V4M16 20v-7M22 20H2', report: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3', more: 'M5 12h.01M12 12h.01M19 12h.01',
    ok: 'M20 6L9 17l-5-5', warn: 'M12 3l10 18H2zM12 10v5M12 18h.01', bad: 'M6 6l12 12M18 6L6 18', info: 'M12 8h.01M11 12h1v5h1', star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
    todo: 'M5 12h14M13 6l6 6-6 6', back: 'M9 6l6 6-6 6', download: 'M12 3v12M7 10l5 5 5-5M4 20h16', ask: 'M4 5h16v11H9l-5 4zM9 9h6M9 12h4', upload: 'M12 20V8M7 13l5-5 5 5M4 4h16',
    expert: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4', sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', dup: 'M8 8h12v12H8zM4 4h12v4M4 4v12h4',
  };
  const ico = (k, cls) => `<svg class="sh-ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${P[k] || P.info}"/>${k === 'info' ? '<circle cx="12" cy="12" r="9"/>' : ''}</svg>`;

  /* ================= state ================= */
  const LS = 'mostabeen.shell.mode', LT = 'mostabeen.theme';
  const store = { get(k){ try { return localStorage.getItem(k); } catch (_){ return null; } }, set(k, v){ try { localStorage.setItem(k, v); } catch (_){ } } };
  let filesKind = '', touched = false, mode = 'simple', screen = 'home', detail = '', prev = 'home', job = null, tipOpen = '', root = null, mounted = false, deb = 0, pollT = 0, renders = 0;
  const hasDoc = () => typeof document !== 'undefined' && document.body;
  const tabIds = () => (typeof TABS !== 'undefined' ? TABS.map(t => t[0]) : []);
  const curMode = () => (typeof S !== 'undefined' && S.mode) || 'table';
  const safe = fn => { try { return fn(); } catch (e) { console.error('shell', e); return null; } };

  /* ================= styles ================= */
  const CSS = `
  html.sh-on body{padding-bottom:calc(76px + env(safe-area-inset-bottom,0px))}
  html.sh-on .wrap{display:none}
  html.sh-on[data-sh-show="wrap"] .wrap{display:flex}
  html.sh-on[data-sh-mode="simple"][data-sh-show="wrap"] .wrap>header.top,html.sh-on[data-sh-mode="simple"][data-sh-show="wrap"] nav.tabs,html.sh-on[data-sh-mode="simple"][data-sh-show="wrap"] #corpus-strip{display:none}
  html.sh-on[data-sh-show="wrap"] #sh-main{display:none}
  html.sh-on #toast{bottom:calc(88px + env(safe-area-inset-bottom,0px))}
  #sh-root{direction:rtl;font-family:var(--body);color:var(--ink)}
  .sh-bar{position:sticky;top:0;z-index:20;background:var(--surface);border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;min-height:56px;padding:6px max(16px,env(safe-area-inset-left,0px))}
  .sh-bar h1{font-size:1.1rem;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sh-bar .sh-brand{font-family:var(--display);color:var(--accent);font-size:1.25rem;font-weight:700}
  .sh-ic{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
  .sh-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;min-width:48px;padding:10px 18px;border-radius:12px;font-size:1rem}
  .sh-btn.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
  .sh-icon{min-width:48px;min-height:48px;padding:8px;border-radius:50%;border:0;background:none;color:var(--ink)}
  #sh-main{max-width:1440px;margin-inline:auto;padding:18px max(16px,env(safe-area-inset-left,0px)) 24px;display:flex;flex-direction:column;gap:18px}
  .sh-card{background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:12px;min-width:0}
  .sh-lead{font-size:1.05rem;color:var(--ink2)}
  .sh-choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px}
  .sh-choice{display:flex;align-items:center;gap:14px;text-align:start;min-height:84px;padding:16px;border-radius:16px;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:inherit;cursor:pointer}
  .sh-choice:hover{border-color:var(--accent)}
  .sh-choice .sh-ic{width:34px;height:34px;color:var(--accent)}
  .sh-choice b{display:block;font-size:1.08rem;font-family:var(--display);font-weight:600}
  .sh-choice small{display:block;color:var(--muted);font-size:.86rem;font-weight:400}
  .sh-choice.big{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)} .sh-choice.big .sh-ic,.sh-choice.big small{color:var(--accent-ink)}
  .sh-sub{display:flex;flex-wrap:wrap;gap:10px}
  .sh-chips{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.sh-chips .sh-btn{min-height:44px;font-size:.95em}
  .sh-askf{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.sh-askf label{flex-basis:100%}.sh-askf input{flex:1;min-width:0;min-height:44px;padding:0 12px;border:1px solid var(--sh-line,#ccc);border-radius:10px;background:transparent;color:inherit;font:inherit}
  .sh-ans h3{margin:0 0 8px;font-size:1em}.sh-link{background:none;border:0;padding:0;color:inherit;text-decoration:underline;font:inherit;cursor:pointer}
  .sh-drop{position:fixed;inset:0;z-index:80;background:color-mix(in srgb,var(--accent) 22%,transparent);display:flex;align-items:center;justify-content:center;pointer-events:none}
  .sh-drop div{background:var(--surface);border:3px dashed var(--accent);border-radius:20px;padding:32px 40px;font-size:1.3rem;font-family:var(--display);display:flex;gap:12px;align-items:center}
  .sh-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
  .sh-steps li{display:flex;gap:12px;align-items:center;min-height:44px;color:var(--muted)}
  .sh-steps li .dot{width:32px;height:32px;border-radius:50%;border:2px solid var(--line);display:flex;align-items:center;justify-content:center;flex:none;font-family:var(--mono)}
  .sh-steps li.now{color:var(--ink);font-weight:600} .sh-steps li.now .dot{border-color:var(--accent);color:var(--accent)}
  .sh-steps li.done{color:var(--ink2)} .sh-steps li.done .dot{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
  .sh-meter{height:12px;border-radius:6px;background:var(--line);overflow:hidden} .sh-meter div{height:100%;background:var(--accent);transition:width .3s}
  .sh-flow{display:flex;gap:8px;flex-wrap:wrap;font-size:.9rem;color:var(--muted)} .sh-flow span{display:inline-flex;align-items:center;gap:6px} .sh-flow b{color:var(--accent)}
  .sh-res{display:grid;grid-template-columns:1fr;gap:18px;align-items:start}
  .sh-grade{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
  .sh-ring{width:120px;height:120px;border-radius:50%;border:8px solid var(--muted);display:flex;flex-direction:column;align-items:center;justify-content:center;flex:none;font-family:var(--display)}
  .sh-ring b{font-size:2.6rem;line-height:1} .sh-ring span{font-size:.95rem}
  .sh-good .sh-ring{border-color:var(--good)} .sh-warn .sh-ring{border-color:var(--warn)} .sh-bad .sh-ring{border-color:var(--crit)}
  .sh-tag{display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:99px;font-weight:600;font-size:.92rem;border:2px solid currentColor}
  .sh-tag .sh-ic{width:18px;height:18px}
  .sh-tag.good{color:var(--good-ink)} .sh-tag.warn{color:#8a5a00} .sh-tag.bad{color:var(--crit-ink,var(--crit))} .sh-tag.low{color:var(--ink2)}
  :root[data-theme="dark"] .sh-tag.warn{color:var(--warn)}
  @media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) .sh-tag.warn{color:var(--warn)} }
  .sh-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:18px}
  .sh-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
  .sh-list li{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;align-items:start;overflow-wrap:anywhere}
  .sh-list li>.sh-ic{margin-top:2px} .sh-list li .sh-tag{grid-column:2;justify-self:start;font-size:.8rem;padding:1px 9px}
  .sh-list li small{grid-column:2;color:var(--muted)}
  .sh-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap} .sh-h h2{font-size:1.12rem}
  .sh-h .sh-ic{color:var(--accent)}
  .sh-st .sh-ic.k{color:var(--good-ink)} .sh-pb .sh-ic.k{color:var(--crit)} .sh-ac .sh-ic.k{color:var(--accent)}
  .sh-tip{border:0;background:none;color:var(--accent);text-decoration:underline;padding:6px 4px;min-height:44px;font-size:.88rem;cursor:pointer}
  .sh-tipbox{background:var(--accent-soft);border-radius:10px;padding:10px 12px;font-size:.92rem}
  .sh-nav{position:fixed;bottom:0;inset-inline:0;z-index:40;background:var(--surface);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom,0px)}
  .sh-nav ul{list-style:none;margin:0 auto;padding:0;display:flex;max-width:760px}
  .sh-nav li{flex:1}
  .sh-nav button{width:100%;min-height:64px;border:0;border-radius:0;background:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font-size:.8rem;color:var(--ink2);padding:6px 2px}
  .sh-nav button[aria-current="page"]{color:var(--accent);font-weight:700}
  .sh-nav button[aria-current="page"] .sh-ic{stroke-width:2.6}
  .sh-switch{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:56px;width:100%;text-align:start;border-radius:12px;padding:10px 14px}
  .sh-switch i{width:52px;height:30px;border-radius:15px;background:var(--line);position:relative;flex:none}
  .sh-switch i::after{content:"";position:absolute;top:3px;inset-inline-start:3px;width:24px;height:24px;border-radius:50%;background:var(--surface);transition:inset-inline-start .2s}
  .sh-switch[aria-checked="true"] i{background:var(--accent)} .sh-switch[aria-checked="true"] i::after{inset-inline-start:25px}
  .sh-rows{display:flex;flex-direction:column;gap:10px}
  .sh-rows>button{justify-content:flex-start;width:100%}
  .sh-file{display:grid;grid-template-columns:1fr auto;gap:4px 10px;padding:10px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
  .sh-file small{color:var(--muted)}
  .sh-gloss dt{font-weight:600} .sh-gloss dd{margin:0 0 8px;color:var(--ink2)}
  .sh-note{font-size:.88rem;color:var(--muted)}
  .sh-sample{background:var(--mark);color:#10282b;border-radius:10px;padding:8px 14px;font-size:.92rem}
  :root[data-theme="dark"] .sh-sample{color:#f5ecd0}
  @media (prefers-color-scheme: dark){ :root:not([data-theme="light"]) .sh-sample{color:#f5ecd0} }
  .sh-list li .sh-go{grid-column:2;justify-self:start;min-height:44px;padding:6px 14px;font-size:.92rem}
  .sh-groups summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--accent);font-weight:600}
  .sh-groups ol{margin:0;padding-inline-start:22px;display:flex;flex-direction:column;gap:10px} .sh-groups li{overflow-wrap:anywhere}
  .sh-dupsum{display:flex;gap:10px;align-items:flex-start;font-weight:600} .sh-dupsum .sh-ic{color:var(--warn-ink,#7a4f00)}
  .sh-basis{display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center}
  .sh-link{border:0;background:none;color:var(--accent);text-decoration:underline;min-height:44px;padding:4px 2px;font:inherit;cursor:pointer}
  html[data-sh-tool] #banner.is-sample{display:none}
  @media (min-width:900px){
    #sh-main{padding-inline:32px}
    .sh-res{grid-template-columns:minmax(320px,400px) 1fr}
    .sh-res>.sh-side{position:sticky;top:76px}
    .sh-choices{grid-template-columns:repeat(3,1fr)}
    .sh-choice.big{grid-column:1/-1;min-height:110px}
    .sh-two{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}
  }
  @media (min-width:1500px){ .sh-cards{grid-template-columns:repeat(3,1fr)} }
  @media print{ .sh-nav,.sh-bar,.sh-drop{display:none!important} html.sh-on body{padding:0} }`;

  /* ================= views ================= */
  const tipBtn = k => `<button type="button" class="sh-tip" id="shell-tip-${k}" data-shell-tip="${k}" aria-expanded="${tipOpen === k}" aria-controls="shell-tipbox-${k}">ماذا يعني هذا؟</button>`;
  const tipBox = k => tipOpen === k ? `<p class="sh-tipbox" id="shell-tipbox-${k}" role="note">${E(TIPS[k])}</p>` : '';
  const TITLES = { last: 'آخر نتيجة', ask: 'اسأل عن النتائج', survey: 'أنشئ استبانة', home: 'الرئيسية', progress: 'جارٍ التحليل', result: 'النتيجة', files: 'الملفات', reports: 'التقارير', more: 'المزيد', detail: 'التفاصيل' };
  function flow(n){ const L = ['اختر الملفات', 'جارٍ التحليل', 'النتيجة']; return `<p class="sh-flow" aria-label="خطوات الاستخدام">${L.map((t, i) => `<span${i === n ? ' aria-current="step"' : ''}>${i === n ? `<b>${i + 1}. ${t}</b>` : `${i + 1}. ${t}`}</span>`).join('<span aria-hidden="true">←</span>')}</p>`; }
  function vHome(){
    const C = [['files', 'files', 'حلّل ملفاً أو أكثر', 'استبانة، جدول Excel، Word، PDF، صور أو ملف ZIP', true], ['folder', 'folder', 'حلّل مجلداً كاملاً', 'كل ملفات المجلد معاً، مع كشف المكرر'],
      ['check', 'check', 'قائمة فحص', 'دقّق بنوداً ومتطلبات (مالية، موارد بشرية…) وصدّرها'], ['survey', 'survey', 'أنشئ استبانة', 'صمّم أسئلة واجمع الإجابات'],
      ['web', 'web', 'حلّل صفحة ويب حفظتها', 'ملف HTML حفظته من المتصفح'], ['sample', 'sample', 'تجربة بملفات نموذجية', 'شاهد كيف تبدو النتيجة دون ملفاتك']];
    return `${flow(0)}${lastHTML()}<div class="sh-card"><h2>ماذا تريد أن تفعل؟</h2><p class="sh-lead">اختر، أو اسحب ملفاتك وأفلتها في أي مكان من الشاشة. كل التحليل يجري على جهازك ولا يُرسل شيء.</p>
      <div class="sh-choices">${C.map(([k, ic, t, s, big]) => `<button type="button" class="sh-choice${big ? ' big' : ''}" id="shell-go-${k}" data-shell-go="${k}">${ico(ic)}<span><b>${t}</b><small>${s}</small></span></button>`).join('')}</div></div>
      ${haveResult() && (touched || !isSample()) ? `<div class="sh-card"><div class="sh-h">${ico('result')}<h2>${isSample() ? 'مثال جاهز للتجربة' : 'آخر نتيجة'}</h2></div><p>${nameHTML()}</p><div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-open-result">${isSample() ? 'اعرض المثال' : 'اعرض النتيجة'}</button></div></div>` : ''}`;
  }
  const STEPS = ['قراءة الملفات', 'فهم البنية وأنواع البيانات', 'الحساب والفحوص', 'إعداد النتيجة'];
  function vProgress(){
    const j = job || { step: 0, est: 5, t0: Date.now(), msg: '' }, el = (Date.now() - j.t0) / 1000, left = Math.max(1, j.est - el);
    const pct = j.frac != null ? j.frac : Math.min(.95, el / Math.max(1, j.est));
    return `${flow(1)}<div class="sh-card" role="status" aria-live="polite" aria-busy="true"><h2>جارٍ تحليل ${j.count > 1 ? `${j.count} ملفات` : 'ملفك'}…</h2>
      <p class="sh-lead">الوقت المتوقع: ${timeText(j.est)}${el > 2 ? ` · المتبقي ${timeText(left)} تقريباً` : ''}</p>
      <div class="sh-meter" role="progressbar" aria-label="نسبة التقدم" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(100 * pct)}"><div style="width:${Math.round(100 * pct)}%"></div></div>
      <ol class="sh-steps">${STEPS.map((t, i) => `<li class="${i < j.step ? 'done' : i === j.step ? 'now' : ''}"><span class="dot">${i < j.step ? ico('ok') : i + 1}</span><span>${t}${i < j.step ? '<span class="sh-note"> — تمّ</span>' : ''}</span></li>`).join('')}</ol>
      ${j.msg ? `<p class="sh-note">${E(j.msg)}</p>` : ''}
      <p class="sh-note">التقدير تقريبي ويعتمد على حجم الملفات وسرعة الجهاز. يمكنك متابعة العمل بعد ظهور النتيجة.</p>
      ${document.getElementById('corpus-cancel') ? '<div class="sh-sub"><button type="button" class="sh-btn" id="shell-cancel">ألغِ التحليل</button></div>' : ''}</div>`;
  }
  function haveResult(){ return curMode() === 'corpus' ? !!(typeof S !== 'undefined' && S.corpus) : curMode() === 'doc' ? !!(typeof D !== 'undefined' && D) : !!(typeof S !== 'undefined' && S.n); }
  function isSample(){ const m = curMode(); return m === 'corpus' ? !!(S.corpus && S.corpus.sample) : m === 'doc' ? !!(typeof D !== 'undefined' && D && D.sample) : !!S.sample; }
  function currentName(){ const m = curMode(); return m === 'corpus' ? `مجموعة من ${countAr((S.corpus && S.corpus.items || []).length, F_FILE)}` : m === 'doc' ? (D && D.name) || 'مستند' : (S.sample ? S.title : S.name || S.title || 'جدول') + ` · ${countAr(S.n, F_ROW)}`; }
  // the same, as HTML: file names isolated with <bdi> so Latin names and extensions keep their order inside Arabic text
  function nameHTML(){ const m = curMode(); if (m === 'corpus') return E(currentName()); if (m === 'doc') return `<bdi>${E((D && D.name) || 'مستند')}</bdi>`;
    return `<bdi>${E(S.sample ? S.title : S.name || S.title || 'جدول')}</bdi> · ${E(countAr(S.n, F_ROW))}`; }
  function model(){
    const ov = MB.api.overview; if (ov && ov.model){ const m = safe(() => ov.model()); if (m) return m; }
    const I = (curMode() === 'doc' ? (typeof DA !== 'undefined' && DA && DA.ins) : (typeof A !== 'undefined' && A && A.ins)) || {};
    return { grade: null, strengths: (I.st || []).map(x => ({ t: x.t, e: x.e, degree: 3 })), weaknesses: (I.wk || []).concat(I.df || []).map(x => ({ t: x.t, e: x.e, severity: 3 })),
      plan: (I.ac || []).map((x, i) => ({ t: x.t, e: x.e, severity: i < 3 ? 4 : 3 })), flags: [], mode: curMode() };
  }
  function items(arr, kind, n, empty){
    const ex = mode === 'expert';
    if (!arr || !arr.length) return `<p class="sh-note">${empty}</p>`;
    return `<ul class="sh-list">${arr.slice(0, n).map((x, i) => { const L = kind === 'st' ? { c: 'good', w: 'نقطة قوة', i: 'ok' } : light(x.severity);
      const icon = kind === 'st' ? 'ok' : kind === 'ac' ? 'todo' : L.i;
      const go = kind === 'ac' && x.tab && tabIds().includes(x.tab) ? `<button type="button" class="sh-btn sh-go" id="shell-act-${i}" data-shell-tab="${E(x.tab)}">${E(x.btn || 'افتح القسم')}</button>` : '';
      return `<li>${ico(icon, 'k')}<span>${E(simplify(x.t, ex))}</span>${kind === 'st' ? '' : `<span class="sh-tag ${L.c}">${ico(L.i)}${L.w}</span>`}${go}${ex && x.e ? `<small>${E(x.e)}</small>` : ''}</li>`; }).join('')}</ul>`;
  }
  function basisHTML(md){
    if (md !== 'corpus' || !S.corpus) return ''; const c = composition(S.corpus.items); if (!c.parts.length) return '';
    return `<p class="sh-basis" id="shell-basis"><span>الدرجة مبنية على:</span>${c.parts.map((p, i) => `<button type="button" class="sh-link" id="shell-basis-${p.type}" data-shell-files="${p.type}">${E(p.label)}</button>${i < c.parts.length - 1 ? '<span aria-hidden="true">،</span>' : ''}`).join('')}${c.skipped ? `<span class="sh-note">(و${E(countAr(c.skipped, F_FILE))} لم يُحلَّل)</span>` : ''}</p>`;
  }
  // Numbers that contradict each other (totals, percentages, the same quantity twice) are shown up front: they undermine the whole file.
  function incHTML(flags){ const inc = (flags || []).filter(x => x.category === 'inconsistency' && (x.severity || 0) >= 3).slice(0, 3); if (!inc.length) return '';
    return `<div class="sh-inc" role="note"><p><span class="sh-tag bad">${ico('bad')}تناقض في الأرقام</span></p><ul class="sh-list">${inc.map(x => `<li>${ico('warn')}<span><b>${E(x.t)}</b>${x.measured || x.e ? `<br><small>${E(String(x.measured || String(x.e).replace(/^المقيس: /, "").split(". العتبة")[0]).slice(0, 220))}</small>` : ''}</span></li>`).join('')}</ul></div>`; }
  // What respondents said (tables only): the headline answers, before data-quality notes.
  function saidHTML(md){ if (md !== 'table' || typeof A === 'undefined' || !A || typeof S === 'undefined' || !S.n) return '';
    const sc = (A.scales || []).map(c => { const xs = (c.num || []).filter(x => x != null); return xs.length >= 5 ? { name: c.name, m: xs.reduce((a, b) => a + b, 0) / xs.length, hi: c.hi || 5 } : null; }).filter(Boolean).sort((a, b) => b.m - a.m);
    const rows = []; const f1 = x => (Math.round(x * 10) / 10).toFixed(1);
    if (A.nps && isFinite(A.nps.score)){ const v = Math.round(A.nps.score); rows.push(`<li>${ico(v > 0 ? 'ok' : v < 0 ? 'bad' : 'warn')}<span><b>استعداد الناس للتوصية: ${v > 0 ? '+' : ''}${v}</b><br><small>${v > 0 ? 'المروّجون أكثر من المنتقدين' : v < 0 ? 'المنتقدون أكثر من المروّجين' : 'المروّجون والمنتقدون متساوون'} (من −100 إلى +100)</small></span></li>`); }
    if (sc.length >= 2){ const t = sc[0], b = sc[sc.length - 1];
      rows.push(`<li>${ico('ok')}<span><b>الأعلى: «${E(t.name)}»</b><br><small>المتوسط ${f1(t.m)} من ${t.hi}</small></span></li>`);
      rows.push(`<li>${ico(b.m / b.hi < .5 ? 'bad' : 'warn')}<span><b>الأدنى: «${E(b.name)}»</b><br><small>المتوسط ${f1(b.m)} من ${b.hi}</small></span></li>`); }
    return rows.length ? `<div class="sh-card sh-said"><div class="sh-h">${ico('result')}<h2>ماذا قال المجيبون</h2></div><ul class="sh-list">${rows.join('')}</ul></div>` : ''; }
  function sheetHTML(md){ const bk = md === 'table' && typeof S !== 'undefined' && S.book; const ns = bk ? Object.keys(bk.sheets) : []; if (ns.length < 2) return '';
    return `<p class="sh-note">في الملف ${ns.length === 2 ? 'ورقتا عمل' : ns.length + (ns.length <= 10 ? ' أوراق عمل' : ' ورقة عمل')}، والمحلَّلة الآن «${E(bk.cur)}».</p><p><label for="shell-sheet">ورقة أخرى: </label><select id="shell-sheet">${ns.map(n => `<option${n === bk.cur ? ' selected' : ''}>${E(n)}</option>`).join('')}</select></p>`; }
  function piiHTML(md){ const cp = md === 'table' && typeof A !== 'undefined' && A && A.comp; const pii = cp && cp.pii || []; if (!pii.length) return '';
    return `<p><span class="sh-tag bad">${ico('bad')}بيانات شخصية: ${E(pii.map(x => x.name).slice(0, 4).join('، '))}</span></p><p class="sh-note">احذف هذه الأعمدة قبل مشاركة الملف أو التقرير.</p>`; }
  function dupHTML(md, dups, dupTab){
    if (md === 'corpus'){
      const d = S.corpus && S.corpus.dup, ov = MB.api.overview, G = d && ov && ov.dupGroups ? safe(() => ov.dupGroups(d)) || [] : [];
      if (!G.length && !dups.length) return '<p class="sh-note">لم نجد نسخاً مكررة.</p>';
      // versions: near-identical files whose wording or numbers differ are shown as a comparison, not offered for deletion
      const vers = (d && d.near || []).filter(p => p.diff && p.diff.n > 0);
      const vHTML = vers.length ? vers.slice(0, 3).map(p => { const df = p.diff, nm = x => String(x).split('/').pop();
        const rows = [...df.changed.map(c => `<li>${ico('warn')}<span><b>تغيّر:</b> ${E(c.a)}<br><b>إلى:</b> ${E(c.b)}</span></li>`), ...df.onlyB.map(x => `<li>${ico('warn')}<span><b>أُضيف في «${E(nm(p.b))}»:</b> ${E(x)}</span></li>`), ...df.onlyA.map(x => `<li>${ico('warn')}<span><b>حُذف من «${E(nm(p.b))}»:</b> ${E(x)}</span></li>`)].slice(0, 8);
        return `<div class="sh-inc"><p><span class="sh-tag warn">${ico('dup')}نسختان من المستند نفسه بفروق</span></p><p class="sh-note">«${E(nm(p.a))}» و«${E(nm(p.b))}»: ${E(countAr(df.n, ['فرق', 'فرقان', 'فروق', 'فرقاً']))}. لا تحذف أياً منهما قبل التأكد أيهما المعتمدة.</p><ul class="sh-list">${rows.join('')}</ul></div>`; }).join('') : '';
      const exactOnly = G.filter(g => g.exact);
      if (vers.length && !exactOnly.length) return vHTML;
      if (!G.length) return `<p><span class="sh-tag warn">${ico('dup')}رُصد تشابه بين بعض الملفات</span></p>${dupTab ? `<button type="button" class="sh-btn" id="shell-dup" data-shell-tab="${dupTab}">${ico('dup')}اعرض الملفات المتشابهة</button>` : ''}${tipBtn('dup')}${tipBox('dup')}`;
      return `${vHTML}<p id="shell-dup-sum" class="sh-dupsum">${ico('dup')}<span>${E(dupSummary(vers.length ? exactOnly : G, (S.corpus.items || []).length))}</span></p>
        <details class="sh-groups" id="shell-dup-groups"><summary>اعرض المجموعات</summary><ol>${G.slice(0, 20).map((g, i) => `<li><b>المجموعة ${i + 1}</b> · ${E(countAr(g.files.length, F_FILE))}${g.exact ? '' : ' (بعضها متقارب لا متطابق)'}<br><small>${g.files.slice(0, 12).map(f => `<bdi dir="ltr">${E(f)}</bdi>`).join('، ')}${g.files.length > 12 ? ` و${E(countAr(g.files.length - 12, F_FILE))} أخرى` : ''}</small></li>`).join('')}</ol>${G.length > 20 ? `<p class="sh-note">تظهر أول 20 مجموعة؛ القائمة الكاملة في قسم التكرار.</p>` : ''}</details>
        ${dupTab ? `<button type="button" class="sh-btn" id="shell-dup" data-shell-tab="${dupTab}">${ico('dup')}افتح قسم التكرار</button>` : ''}${tipBtn('dup')}${tipBox('dup')}`;
    }
    return dups.length ? `<p><span class="sh-tag warn">${ico('dup')}${md === 'doc' ? 'رُصد محتوى مكرر' : 'رُصدت إجابات أو صفوف مكررة'}</span></p>${tipBtn('dup')}${tipBox('dup')}` : '';
  }
  // After a checklist was filled, «النتائج» shows that checklist's outcome, not whatever data happens to be loaded.
  let lastTool = '', qgenNext = false;
  function checklistResult(){
    const A = MB.api.audit, au = A && A.current ? safe(() => A.current()) : null;
    if (!au || !(au.items || []).some(it => it.status && it.status !== 'u')) return '';
    const an = safe(() => A.analyse({ items: au.items })) || {}, gl = { A: 'ممتاز', B: 'جيد', C: 'مقبول', D: 'ضعيف', E: 'حرج' }[au.grade] || '', L = au.grade ? light(au.grade) : null, c = an.counts || {};
    const pc = x => x == null || !isFinite(x) ? '—' : Math.round(100 * x) + '%', SEV = ['', 'طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'];
    const fnd = (au.findings || []).slice(0, 5).map(x => `<li>${ico(x.sev >= 4 ? 'bad' : 'warn')}<span>${E(x.req)}</span><span class="sh-tag ${x.sev >= 4 ? 'bad' : 'warn'}">${E(x.status === 'n' ? 'غير مطابق' : 'مطابق جزئياً')} · خطورة ${E(SEV[x.sev] || '')}</span></li>`).join('');
    return `${flow(2)}<div class="sh-res"><div class="sh-side"><div class="sh-card ${L ? 'sh-' + L.c : ''}"><div class="sh-grade"><div class="sh-ring" role="img" aria-label="الدرجة ${E(au.grade || '—')}"><b>${E(au.grade || '—')}</b><span>${pc(au.weightedRate)}</span></div>
      <div><h2 tabindex="-1" id="shell-result-h">نتيجة قائمة الفحص</h2>${L ? `<p><span class="sh-tag ${L.c}">${ico(L.i)}${E(gl)}</span></p>` : ''}<p>نسبة الامتثال الموزونة بالخطورة ${pc(au.weightedRate)}، وغير الموزونة ${pc(au.rate)}.</p></div></div>
      <p class="sh-note"><bdi>${E(au.name || 'قائمة فحص')}</bdi> · فُحص ${(an.items || 0) - (c.u || 0)} من ${an.items || 0} بنداً</p>
      <p class="sh-note">مطابق ${c.c || 0} · جزئي ${c.p || 0} · غير مطابق ${c.n || 0} · لا ينطبق ${c.na || 0}</p>
      <div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-check-open">${ico('report')}افتح القائمة والتحليل الكامل</button><button type="button" class="sh-btn" id="shell-check-xlsx">${ico('download')}Excel مع التحليل</button></div></div></div>
      <div class="sh-cards"><div class="sh-card sh-pb"><div class="sh-h">${ico('warn')}<h2>أهم المخالفات</h2></div>${fnd ? `<ul class="sh-list">${fnd}</ul>` : '<p>لا مخالفات في البنود المفحوصة.</p>'}</div></div></div>`;
  }
  // Questions answered from the results already computed (no language model, nothing downloaded). Free text is matched to the nearest question.
  let askLog = [];
  const ASK_ORDER = ['said', 'pii', 'nums', 'trust', 'why', 'first', 'good', 'top'];
  const ASKS = [['why', 'لماذا هذه الدرجة؟', /لماذا|ليش|سبب|الدرجة|التقدير|سقف/], ['top', 'ما أهم مشكلة؟', /مشكل|ضعف|اسوأ|أسوأ|خطأ|عيب|نقص/],
    ['first', 'بماذا أبدأ؟', /ابدأ|أبدأ|افعل|أفعل|خطو|توصي|اعمل|أعمل|حل/], ['good', 'ما الجيد فيه؟', /قو|جيد|ممتاز|إيجاب|ايجاب/],
    ['trust', 'هل يمكن الاعتماد على النتائج؟', /اعتماد|أعتمد|اعتمد|موثوق|ثقة|صحيح|دقيق/], ['nums', 'هل في الأرقام تناقض؟', /رقم|أرقام|ارقام|تناقض|مجموع|نسب/],
    ['said', 'ماذا قال المجيبون؟', /مجيب|قالوا|رأي|رضا|توصية|ترويج|بند|سؤال|اضعف|أضعف|أعلى/], ['pii', 'هل فيه بيانات شخصية؟', /شخص|خصوص|بريد|هاتف|هوية|سري/]];
  function answer(k){ const m = model(), g = m.grade, card = m.card || {}, W = m.weaknesses || [], P = m.plan || [], S_ = m.strengths || [], F = (m.flags || []);
    const li = a => `<ul class="sh-list">${a.map(x => `<li>${ico('warn')}<span>${E(simplify(x))}</span></li>`).join('')}</ul>`;
    if (k === 'why'){ if (!g) return '<p>لا درجة لهذا الملف.</p>'; const cp = card.caps || [];
      return `<p>الدرجة <b>${g.score} من 100</b> (${E(g.label || g.g)}).</p>${cp.length ? `<p>سُقّفت لأن:</p>${li(cp.map(c => `${c.t} (الحد الأعلى ${c.max})`))}` : ''}${W.length ? `<p>وأكثر ما خفّضها:</p>${li(W.slice(0, 3).map(x => x.t))}` : ''}`; }
    if (k === 'top') return W.length ? `<p><b>${E(simplify(W[0].t))}</b></p>${W[0].e ? `<p class="sh-note">${E(simplify(String(W[0].e)).slice(0, 300))}</p>` : ''}` : '<p>لم تُرصد مشكلات بارزة. هذا لا يثبت خلوّ الملف منها.</p>';
    if (k === 'first') return P.length ? li(P.slice(0, 3).map((x, i) => `${i + 1}. ${x.t}`)) : '<p>لا خطوات مقترحة.</p>';
    if (k === 'good') return S_.length ? li(S_.slice(0, 4).map(x => x.t)) : '<p>لم يُرصد ما يبلغ مستوى القوة.</p>';
    if (k === 'trust'){ const bad = F.filter(x => (x.severity || 0) >= 3), sc = g ? g.score : null;
      return `<p>${sc == null ? 'لا درجة.' : sc >= 85 ? 'نعم في الغالب: لم تظهر مشكلات جوهرية.' : sc >= 70 ? 'بحذر: النتائج سليمة في أساسها مع نقاط تحتاج مراجعة.' : 'ليس قبل علاج المشكلات أدناه.'}</p>${bad.length ? li(bad.slice(0, 4).map(x => x.t)) : ''}<p class="sh-note">مُستبين يقيس ما يمكن عدّه وفحصه آلياً؛ لا يحكم على صحة المعلومة نفسها.</p>`; }
    if (k === 'nums'){ const inc = F.filter(x => x.category === 'inconsistency'); return inc.length ? li(inc.map(x => x.t + (x.measured ? ' — ' + x.measured : ''))) : '<p>لم يُرصد تناقض في الأرقام.</p>'; }
    if (k === 'said'){ const h = saidHTML(curMode()); return h ? h.replace(/<div class="sh-h">[\s\S]*?<\/div>/, '') : '<p>هذا السؤال للاستبانات، والملف الحالي ليس استبانة.</p>'; }
    if (k === 'pii'){ const pii = (typeof A !== 'undefined' && A && A.comp && A.comp.pii) || [], pd = F.filter(x => /pii|privacy/.test(x.category || '')), dw = W.filter(x => /الخصوصية|شخصي/.test(x.t));
      return pii.length ? `<p>نعم: ${E(pii.map(x => x.name).join('، '))}. احذفها قبل المشاركة.</p>` : pd.length || dw.length ? li([...pd, ...dw].map(x => x.t)) : '<p>لم تُرصد بيانات شخصية ظاهرة.</p>'; }
    return ''; }
  function vAsk(){
    if (!haveResult()) return `<div class="sh-card"><h2>لا نتيجة بعد</h2><p>حلّل ملفاً أولاً، ثم اسأل عنه هنا.</p></div>`;
    const ai = pickTab('ai', curMode(), tabIds());
    return `<div class="sh-card"><h2 tabindex="-1" id="shell-ask-h">اسأل عن النتائج</h2><p class="sh-note">الإجابات من نتائج التحليل نفسها، على جهازك ودون تنزيل أي شيء.</p>
      <div class="sh-chips">${ASKS.map(([k, t]) => `<button type="button" class="sh-btn" data-shell-ask="${k}">${E(t)}</button>`).join('')}</div>
      <form id="shell-ask-form" class="sh-askf"><label for="shell-ask-q" class="sh-note">أو اكتب سؤالك:</label><input id="shell-ask-q" type="text" autocomplete="off" placeholder="مثلاً: لماذا الدرجة منخفضة؟"><button type="submit" class="sh-btn primary">اسأل</button></form></div>
      ${askLog.map(x => `<div class="sh-card sh-ans"><h3>${E(x.q)}</h3>${x.a}</div>`).reverse().join('')}
      ${ai ? `<p class="sh-note">لأسئلة أعمق بصياغة حرة: <button type="button" class="sh-link" data-shell-tab="${ai}">المساعد الذكي (يحتاج تنزيل نموذج مرة واحدة)</button></p>` : ''}`; }
  function ask(q, k){ if (!k){ const hit = ASK_ORDER.map(k => ASKS.find(x => x[0] === k)).find(([, , rx]) => rx.test(q)); k = hit ? hit[0] : null; }
    askLog.push({ q, a: k ? answer(k) : `<p>لم أفهم السؤال. جرّب أحد الأسئلة الجاهزة أعلاه.</p>` }); askLog = askLog.slice(-6); paint(); const h = document.querySelector('.sh-ans'); if (h) h.scrollIntoView && h.scrollIntoView({ block: 'nearest' }); }
  function vSurvey(){
    const C = [['survey-file', 'files', 'ولّد استبانة من ملف', 'Word أو PDF أو نص: يستخرج البنود من الالتزامات والأهداف، مع أوزان الأهمية والخطورة', true], ['survey-new', 'survey', 'صمّم استبانة من البداية', 'اكتب أسئلتك بنفسك واجمع الإجابات على هذا الجهاز']];
    return `<div class="sh-card"><h2>كيف تريد أن تبدأ؟</h2><div class="sh-choices">${C.map(([k, ic, t, d, big]) => `<button type="button" class="sh-choice${big ? ' big' : ''}" id="shell-go-${k}" data-shell-go="${k}">${ico(ic)}<span><b>${t}</b><small>${d}</small></span></button>`).join('')}</div></div>`;
  }
  function vResult(){
    if (lastTool === 'check'){ const h = checklistResult(); if (h) return h; }
    if (!haveResult()) return `${flow(2)}<div class="sh-card"><h2>لا نتيجة بعد</h2><p>اختر ملفاً من الرئيسية لتظهر نتيجته هنا.</p><div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-home2">${ico('home')}الرئيسية</button></div></div>`;
    const m = model(), g = m.grade, L = g ? light(g.g) : null, md = curMode();
    const dups = (m.flags || []).filter(x => x.category === 'duplication'), dupTab = pickTab('dup', md, tabIds()), aiTab = pickTab('ai', md, tabIds());
    const gradeCard = `<div class="sh-card ${L ? 'sh-' + L.c : ''}" id="shell-grade"><div class="sh-grade"><div class="sh-ring" role="img" aria-label="${g ? `التقدير ${E(g.g)}، ${g.score} من 100` : 'لا تقدير'}"><b>${g ? E(g.g) : '—'}</b><span>${g ? `${g.score} من 100` : ''}</span></div>
      <div><h2 tabindex="-1" id="shell-result-h">${g ? 'التقدير العام' : 'النتيجة'}</h2>${L ? `<p><span class="sh-tag ${L.c}">${ico(L.i)}${E(g.label || L.w)}</span></p>` : ''}
      <p>${g ? E(String(g.text || '').replace(/^[^:]{1,12}:\s*/, '')) : 'لا يتوفر تقدير عام في هذه النسخة؛ نعرض أبرز ما وجده التحليل.'}</p></div></div>
      <p class="sh-note">${nameHTML()}</p>${basisHTML(md)}${tipBtn('grade')}${tipBox('grade')}
      ${sheetHTML(md)}${piiHTML(md)}${incHTML(m.flags)}${dupHTML(md, dups, dupTab)}
      <div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-report">${ico('download')}التقرير (للطباعة PDF)</button>${MB.api.overview ? `<button type="button" class="sh-btn" id="shell-rep-docx">${ico('download')}التقرير بصيغة Word</button>` : ''}${true ? `<button type="button" class="sh-btn" id="shell-ask" data-shell-go="ask">${ico('ask')}اسأل عن النتائج</button>` : ''}</div>
      <p class="sh-note">نسخة الطباعة تُفتح في المتصفح، ومنها «طباعة ← حفظ PDF». نسخة Word قابلة للتعديل.</p></div>`;
    const card = (cls, ic, t, tip, body) => `<div class="sh-card ${cls}"><div class="sh-h">${ico(ic)}<h2>${t}</h2></div>${body}${tipBtn(tip)}${tipBox(tip)}</div>`;
    const out = `${flow(2)}${isSample() ? `<p class="sh-sample" role="note">هذه نتيجة ${md === 'corpus' ? 'ملفات تجريبية' : md === 'doc' ? 'مستند تجريبي' : 'بيانات تجريبية مولّدة آلياً'} للتوضيح فقط. اختر ملفاتك من الرئيسية لتحليلها.</p>` : ''}
      <div class="sh-res"><div class="sh-side">${gradeCard}</div><div class="sh-cards">
      ${md === 'doc' && typeof D !== 'undefined' && D && /نص ضوئي/.test(D.kind || '') ? card('sh-ocr', 'report', (/PDF/.test(D.kind || '') ? 'النص المقروء ضوئياً من PDF' : 'النص المقروء من الصورة'), 'ocrtext', `<p class="sh-ocrtext" dir="auto" style="white-space:pre-wrap;max-height:16em;overflow:auto">${E((D.blocks || []).map(b => b.text).join('\n\n').slice(0, 4000))}</p>`) : ''}
      ${saidHTML(md)}
      ${card('sh-st', 'star', 'أبرز نقاط القوة', 'strengths', items(m.strengths, 'st', 3, 'لم يُرصد ما يبلغ مستوى القوة.'))}
      ${card('sh-pb', 'warn', 'أهم المشكلات', 'problems', items(m.weaknesses, 'pb', 3, 'لم تُرصد مشكلات بارزة. هذا لا يثبت خلوّ الملف منها.'))}
      ${card('sh-ac', 'todo', 'ماذا تفعل الآن', 'actions', items(m.plan, 'ac', 3, 'لا خطوات مقترحة.'))}
      </div></div>
      <div class="sh-card"><p class="sh-note">هذه خلاصة مبسّطة. للتفاصيل الكاملة والأرقام: «المزيد» ← «وضع الخبير».</p><div class="sh-sub"><button type="button" class="sh-btn" id="shell-to-expert">${ico('expert')}اعرض كل التفاصيل</button></div></div>`;
    saveLast(out, m, md); return out;
  }
  // The last result is kept on this device only (localStorage), as the summary shown on screen, never the file itself.
  // It is not kept for sample files; «احذف» removes it.
  const LAST = 'mb-last-result';
  function saveLast(html, m, md){ if (isSample()) return;
    const clean = String(html).replace(/<div class="sh-sub">[\s\S]*?<\/div>/g, '').replace(/<button\b[^>]*>[\s\S]*?<\/button>/g, '').replace(/<select\b[\s\S]*?<\/select>/g, '').replace(/<p class="sh-flow"[\s\S]*?<\/p>/, '').replace(/<p class="sh-note">نسخة الطباعة[\s\S]*?<\/p>/, '').replace(/ id="[^"]*"/g, '').replace(/<label\b[^>]*for="shell-sheet"[\s\S]*?<\/label>/g, '');
    store.set(LAST, JSON.stringify({ html: clean.length < 400000 ? clean : '', name: m.name || '', grade: m.grade ? m.grade.g + ' · ' + m.grade.score : '', at: Date.now() })); }
  function getLast(){ try { const x = JSON.parse(store.get(LAST) || 'null'); return x && x.html ? x : null; } catch (_){ return null; } }
  function vLast(){ const x = getLast(); if (!x) return `<div class="sh-card"><h2>لا نتيجة محفوظة</h2></div>`;
    return `<p class="sh-sample" role="note">هذه آخر نتيجة محفوظة على جهازك (${E(new Date(x.at).toLocaleString('ar'))}). للتقارير والتفاصيل افتح الملف من جديد.</p>${x.html.replace(/<nav[\s\S]*?<\/nav>/, '')}
      <div class="sh-sub"><button type="button" class="sh-btn primary" data-shell-go="files">${ico('files')}افتح الملف من جديد</button><button type="button" class="sh-btn" id="shell-last-del">احذف النتيجة المحفوظة</button></div>`;
  }
  function lastHTML(){ const x = getLast(); if (!x || haveResult() && !isSample() && touched) return '';
    return `<div class="sh-card"><div class="sh-h">${ico('result')}<h2>آخر نتيجة</h2></div><p><bdi>${E(x.name || 'ملف')}</bdi>${x.grade ? ' · ' + E(x.grade) + ' من 100' : ''}</p><p class="sh-note">${E(new Date(x.at).toLocaleString('ar'))}</p><div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-last-open">${ico('result')}اعرضها</button><button type="button" class="sh-btn" id="shell-last-del">احذفها</button></div></div>`; }
  function vFiles(){
    const md = curMode(), ft = pickTab('files', md, tabIds()); let body = '';
    if (!haveResult()) body = '<p class="sh-note">لم تحمّل ملفات بعد.</p>';
    else if (md === 'corpus'){ const its = (S.corpus.items || []);
      const fl = filesKind ? its.filter(it => it.card && (KIND[it.type] ? it.type : 'doc') === filesKind && it.type !== 'skipped') : its;
      body = `<p>${E(countAr(its.length, F_FILE))}${isSample() ? ' (تجريبية)' : ''}.${filesKind ? ` يُعرض منها ${E(countAr(fl.length, KIND[filesKind] || F_FILE))} فقط. <button type="button" class="sh-link" id="shell-files-all">اعرض الكل</button>` : ''}</p><div>${fl.slice(0, 300).map(it => { const c = it.card, L = c && c.grade ? light(c.grade) : null;
        return `<div class="sh-file"><span><b><bdi dir="ltr">${E(it.path || it.name)}</bdi></b><br><small>${E(it.type === 'skipped' ? 'لم يُحلَّل' + (it.reason ? ': ' + it.reason : '') : it.type === 'table' ? 'جدول' : it.type === 'doc' ? 'مستند' : it.type === 'image' ? 'صورة' : it.type)}</small></span>${L ? `<span class="sh-tag ${L.c}">${ico(L.i)}${E(c.grade)} · ${Math.round(c.overall)}</span>` : '<span></span>'}</div>`; }).join('')}</div>${fl.length > 300 ? `<p class="sh-note">يُعرض أول 300 ملف فقط هنا؛ القائمة الكاملة في وضع الخبير.</p>` : ''}`; }
    else if (md === 'doc') body = `<div class="sh-file"><span><b><bdi>${E(D.name)}</bdi></b><br><small>${E(D.kind || 'مستند')}${D.pages ? ` · ${E(D.pages)} صفحة` : ''}</small></span><span></span></div>`;
    else body = `<div class="sh-file"><span><b><bdi>${E(S.sample ? S.title : S.name || S.title || 'جدول')}</bdi></b><br><small>${E(countAr(S.n, F_ROW))} · ${E(countAr((S.cols || []).length, ['عمود', 'عمودان', 'أعمدة', 'عموداً']))}</small></span><span></span></div>`;
    return `<div class="sh-card"><div class="sh-h">${ico('files')}<h2>الملفات الحالية</h2></div>${body}
      <div class="sh-sub"><button type="button" class="sh-btn primary" id="shell-add-files">${ico('upload')}اختر ملفات</button><button type="button" class="sh-btn" id="shell-add-folder">${ico('folder')}اختر مجلداً</button>${ft && haveResult() ? `<button type="button" class="sh-btn" id="shell-files-detail" data-shell-tab="${ft}">التفاصيل</button>` : ''}</div></div>`;
  }
  function vReports(){
    const rt = pickTab('report', curMode(), tabIds());
    return `<div class="sh-card"><div class="sh-h">${ico('report')}<h2>التقارير</h2></div>${haveResult() ? `<p>${nameHTML()}</p>` : '<p class="sh-note">حلّل ملفاً أولاً.</p>'}
      <div class="sh-rows"><button type="button" class="sh-btn primary" id="shell-rep-html">${ico('download')}نزّل التقرير الشامل (HTML جاهز للطباعة PDF)</button>
      ${MB.api.overview ? `<button type="button" class="sh-btn" id="shell-rep-docx">${ico('download')}نزّل التقرير بصيغة Word</button>` : ''}
      ${rt ? `<button type="button" class="sh-btn" id="shell-rep-full" data-shell-tab="${rt}">${ico('report')}التقرير المفصّل والجداول</button>` : ''}</div>
      <p class="sh-note">التقارير لقطة لما حُلّل الآن، وتُعدّ على جهازك دون إنترنت. للحصول على PDF افتح ملف HTML واختر «طباعة ← حفظ PDF».</p></div>`;
  }
  function vMore(){
    const th = store.get(LT) || 'auto', md = curMode(), ck = pickTab('check', md, tabIds()), sv = pickTab('survey', md, tabIds()), ai = pickTab('ai', md, tabIds());
    return `<div class="sh-two"><div class="sh-card"><div class="sh-h">${ico('expert')}<h2>طريقة العرض</h2></div>
      <button type="button" class="sh-switch" role="switch" id="shell-expert" aria-checked="${mode === 'expert'}"><span><b>وضع الخبير</b><br><small class="sh-note">يعرض كل الأقسام والجداول والأرقام الإحصائية</small></span><i aria-hidden="true"></i></button>${tipBtn('expert')}${tipBox('expert')}
      <label for="shell-theme" class="sh-h">${ico('sun')}<span>المظهر</span></label><select id="shell-theme" style="min-height:48px"><option value="auto"${th === 'auto' ? ' selected' : ''}>تلقائي بحسب الجهاز</option><option value="light"${th === 'light' ? ' selected' : ''}>فاتح</option><option value="dark"${th === 'dark' ? ' selected' : ''}>داكن</option></select></div>
      <div class="sh-card"><div class="sh-h">${ico('more')}<h2>أدوات أخرى</h2></div><div class="sh-rows">
      <button type="button" class="sh-btn" id="shell-more-check" data-shell-go="check">${ico('check')}قائمة فحص</button>
      <button type="button" class="sh-btn" id="shell-more-survey" data-shell-go="survey">${ico('survey')}أنشئ استبانة</button>
      ${MB.api.web && MB.api.web.prompt ? `<button type="button" class="sh-btn" id="shell-more-url">${ico('web')}حلّل رابطاً (يحتاج إنترنت)</button>` : ''}
      ${ai ? `<button type="button" class="sh-btn" id="shell-more-ai" data-shell-tab="${ai}">${ico('ask')}المساعد الذكي (اختياري)</button>` : ''}
      <button type="button" class="sh-btn" id="shell-more-sample">${ico('sample')}استبانة تجريبية</button><button type="button" class="sh-btn" id="shell-more-sampledoc">${ico('report')}مستند تجريبي</button></div>
      ${!ck || !sv ? '<p class="sh-note">بعض الأدوات تظهر بحسب نوع الملف المفتوح.</p>' : ''}</div></div>
      <div class="sh-card"><div class="sh-h">${ico('info')}<h2>معاني المصطلحات</h2></div><dl class="sh-gloss">${GLOSSARY.filter((x, i, a) => a.findIndex(y => y[1] === x[1]) === i).slice(0, 18).map(([a, b]) => `<dt>${E(a)}</dt><dd>${E(b)}</dd>`).join('')}</dl>
      <p class="sh-note">الوضع المبسّط يستبدل هذه المصطلحات بعبارات عامة ويخفي الرموز الإحصائية. قد تفقد العبارة المبسّطة بعض الدقة؛ ارجع إلى وضع الخبير عند الحاجة.</p></div>`;
  }
  const NAV = [['home', 'home', 'الرئيسية'], ['result', 'result', 'النتائج'], ['files', 'files', 'الملفات'], ['reports', 'report', 'التقارير'], ['more', 'more', 'المزيد']];
  function shellHTML(){
    const scr = screen, back = scr === 'detail' || scr === 'progress';
    // inside a section: highlight the bar item it was opened from only when that is a result view; tools (checklists, survey…) keep the bar neutral
    const navOn = scr === 'detail' ? (['result', 'files', 'reports'].includes(prev) ? prev : '') : scr === 'progress' ? 'home' : scr;
    const main = scr === 'home' ? vHome() : scr === 'progress' ? vProgress() : scr === 'result' ? (mode === 'expert' ? '' : vResult()) : scr === 'files' ? vFiles() : scr === 'reports' ? vReports() : scr === 'more' ? vMore() : scr === 'survey' ? vSurvey() : scr === 'ask' ? vAsk() : scr === 'last' ? vLast() : '';
    return `<header class="sh-bar">${scr === 'detail' ? `<button type="button" class="sh-icon" id="shell-back" aria-label="رجوع">${ico('back')}</button>` : '<span class="sh-brand" aria-hidden="true">مُستبين</span>'}
      <h1 id="sh-title" tabindex="-1">${scr === 'detail' ? E(tabLabel(detail) || 'التفاصيل') : TITLES[scr] || ''}${mode === 'expert' ? ' <span class="sh-note">· وضع الخبير</span>' : ''}</h1>
      <button type="button" class="sh-icon" id="shell-mode" aria-label="${mode === 'expert' ? 'العودة إلى الوضع المبسّط' : 'تشغيل وضع الخبير'}" aria-pressed="${mode === 'expert'}" title="وضع الخبير">${ico('expert')}</button></header>
      <main id="sh-main" aria-labelledby="sh-title">${main}</main>
      <nav class="sh-nav" aria-label="التنقل الرئيسي"><ul>${NAV.map(([k, ic, t]) => `<li><button type="button" id="shell-nav-${k}" data-shell-nav="${k}"${navOn === k ? ' aria-current="page"' : ''}>${ico(ic)}<span>${t}</span></button></li>`).join('')}</ul></nav>`;
  }
  const TOOLS = /^(audit|audit-t|audit-c|collect|qgen|qgenc|ai|aid|aic)$/;
  const isTool = id => TOOLS.test(id || '');
  const tabLabel = id => { const t = typeof TABS !== 'undefined' ? TABS.find(x => x[0] === id) : null; return t ? t[1] : ''; };
  function paint(){
    if (!root) return; const act = document.activeElement && document.activeElement.id;
    const showWrap = screen === 'detail' || (screen === 'result' && mode === 'expert');
    const h = document.documentElement; h.dataset.shMode = mode; h.dataset.shShow = showWrap ? 'wrap' : 'shell';
    if (screen === 'detail' && isTool(detail)) h.dataset.shTool = detail; else delete h.dataset.shTool;
    root.innerHTML = shellHTML();
    if (act && act.startsWith('shell-')){ const e = document.getElementById(act); if (e) e.focus({ preventScroll: true }); }
  }
  const schedule = () => { clearTimeout(deb); deb = setTimeout(paint, 30); };

  /* ================= actions ================= */
  function go(s, focus){ if (s !== 'detail') detail = ''; prev = screen === 'detail' ? prev : screen; screen = s; paint(); if (s !== 'detail') window.scrollTo && window.scrollTo(0, 0);
    if (focus){ const h = document.getElementById(focus) || document.getElementById('sh-title'); if (h){ if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); } } }
  function openTab(id){ if (!id) return false; prev = screen === 'detail' ? prev : screen; detail = id; screen = 'detail'; MB.goTab(id); paint(); window.scrollTo && window.scrollTo(0, 0);
    setTimeout(() => { const p = document.getElementById('p-' + id); if (p){ p.setAttribute('tabindex', '-1'); p.focus({ preventScroll: true }); } }, 0); return true; }
  function startJob(files, sample){ touched = true; const fs = [...(files || [])]; job = { t0: Date.now(), est: sample ? 4 : estimate(fs), count: sample ? 6 : fs.length, step: 0, msg: '', frac: null, renders0: renders }; go('progress', 'sh-title'); poll(); }
  function poll(){ clearTimeout(pollT); if (!job) return;
    const b = document.getElementById('banner'), msg = b && !b.hidden ? b.textContent : '', cp = document.getElementById('corpus-prog');
    if (msg && msg !== job.msg){ job.msg = msg; const st = stepOf(msg); if (st > job.step) job.step = st; }
    if (cp){ const m = cp.nextElementSibling && cp.nextElementSibling.firstElementChild; const w = m && parseFloat(m.style.width); if (isFinite(w)) job.frac = w / 100; if (job.step < 1) job.step = 1; }
    const el = Date.now() - job.t0, busyNow = !!(msg && /جارٍ|جار /.test(msg)) || !!cp;
    if (!busyNow && renders > job.renders0 && el > 250){ finish(); return; }
    if (el > 30 * 60e3){ finish(); return; }
    if (screen === 'progress') paint(); pollT = setTimeout(poll, 350);
  }
  function finish(){ job = null; clearTimeout(pollT); if (qgenNext){ qgenNext = false; const md = curMode(); if (md === 'doc' || md === 'corpus'){ lastTool = 'survey'; const id = pickTab('survey', md, tabIds()); if (id && openTab(id)) return; } } if (screen === 'progress' || screen === 'home') go('result', mode === 'expert' ? '' : 'shell-result-h'); }
  function pick(k){
    if (k === 'ask'){ askLog = []; go('ask', 'shell-ask-h'); return; }
    lastTool = k;
    const fileEl = document.getElementById('file'), folderEl = document.getElementById('folder'), md = curMode();
    if (k === 'files' && fileEl){ fileEl.click(); return; }
    if (k === 'folder' && folderEl){ folderEl.click(); return; }
    if (k === 'web' && fileEl){ const old = fileEl.getAttribute('accept'); fileEl.setAttribute('accept', '.html,.htm'); fileEl.click(); setTimeout(() => { if (old != null) fileEl.setAttribute('accept', old); }, 0); return; }
    if (k === 'sample'){ const b = document.getElementById('btnSampleCorpus'); if (MB.api.corpus && b){ startJob([], true); b.click(); } else toast('الملفات النموذجية غير متاحة في هذه النسخة'); return; }
    if (k === 'survey' && !((md === 'doc' && typeof D !== 'undefined' && D && !D.sample) || (md === 'corpus' && S.corpus && !S.corpus.sample))){ go('survey'); return; }
    if (k === 'survey-file'){ qgenNext = true; if (fileEl) fileEl.click(); return; }
    if (k === 'survey-new') k = 'survey';
    if (k === 'check' || k === 'survey'){ let id = pickTab(k, md, tabIds());
      if (!id && md !== 'table' && pickTab(k, 'table', MODS.filter(m => m.label && (m.mode || 'table') === 'table').map(m => m.id))){ // switch back to the table view where the tool lives
        if (md === 'doc' || md === 'corpus'){ S.mode = 'table'; if (typeof cur !== 'undefined') cur = ''; render(); id = pickTab(k, 'table', tabIds()); } }
      if (!openTab(id)) toast(k === 'check' ? 'قوائم الفحص غير متاحة في هذه النسخة' : 'إنشاء الاستبانات غير متاح في هذه النسخة'); }
  }
  // mostabeen-report-<source name>.html, or the date when the name is not Latin: some browsers drop non-Latin download names (the file then saves as «download» with no extension).
  function reportName(ext){ const md = curMode(), raw = md === 'corpus' ? '' : md === 'doc' ? ((typeof D !== 'undefined' && D && D.name) || '') : ((typeof S !== 'undefined' && S && !S.sample && (S.name || S.title)) || '');
    let stem = String(raw).replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 50);
    if (!/[A-Za-z]{2}/.test(stem)) stem = new Date().toISOString().slice(0, 10);
    return `mostabeen-report-${stem}.${ext}`; }
  if (typeof MB !== 'undefined') MB.reportName = reportName;
  async function reportHTML(){ const ov = MB.api.overview; if (!ov || !ov.html){ toast('التقرير الشامل غير متاح في هذه النسخة'); return; } const h = safe(() => ov.html()); if (h) await saveFile(reportName('html'), h, 'text/html'); }
  function reportDocx(){ const b = document.createElement('button'); b.type = 'button'; b.id = 'overview-docx'; b.hidden = true; document.body.appendChild(b); b.click(); b.remove(); }
  function setMode(m){ mode = m === 'expert' ? 'expert' : 'simple'; store.set(LS, mode); paint(); toast(mode === 'expert' ? 'وضع الخبير: كل الأقسام والتفاصيل ظاهرة' : 'الوضع المبسّط'); }
  function setTheme(v){ store.set(LT, v); const h = document.documentElement; if (v === 'light' || v === 'dark') h.setAttribute('data-theme', v); else h.removeAttribute('data-theme'); }

  function click(t, e){
    if (!root) return; const id = t.id || '', ds = t.dataset || {};
    // core / module buttons that start an analysis: show the progress screen, let the core handle the click
    if (id === 'btnSample' || id === 'btnSampleDoc'){ touched = true; if (screen !== 'detail' || mode === 'simple'){ setTimeout(() => go('result', 'shell-result-h'), 0); } return; }
    if (id === 'btnSampleCorpus' || id === 'corpus-sample' || id === 'corpus-sample-strip'){ if (!job) startJob([], true); return; }
    if (!(id.startsWith('shell-') || ds.shellNav || ds.shellGo || ds.shellAsk || ds.shellTab || ds.shellTip || ds.shellFiles)) return;
    if (ds.shellNav){ const k = ds.shellNav; if (k === 'files') filesKind = ''; go(k, 'sh-title'); return true; }
    if (ds.shellFiles){ filesKind = ds.shellFiles; go('files', 'sh-title'); return true; }
    if (id === 'shell-files-all'){ filesKind = ''; paint(); return true; }
    if (ds.shellTip){ tipOpen = tipOpen === ds.shellTip ? '' : ds.shellTip; paint(); return true; }
    if (id === 'shell-last-open'){ go('last'); return true; }
    if (id === 'shell-last-del'){ try { localStorage.removeItem(LAST); } catch (_){} toast('حُذفت النتيجة المحفوظة'); go('home'); return true; }
    if (ds.shellAsk){ const k = ds.shellAsk, t = (ASKS.find(x => x[0] === k) || [])[1]; ask(t, k); return true; }
    if (ds.shellGo){ pick(ds.shellGo); return true; }
    if (ds.shellTab){ openTab(ds.shellTab); return true; }
    if (id === 'shell-back'){ const p = prev && prev !== 'detail' && prev !== 'progress' ? prev : 'result'; go(p, 'sh-title'); return true; }
    if (id === 'shell-mode'){ setMode(mode === 'expert' ? 'simple' : 'expert'); return true; }
    if (id === 'shell-expert'){ setMode(mode === 'expert' ? 'simple' : 'expert'); return true; }
    if (id === 'shell-to-expert'){ mode = 'expert'; store.set(LS, mode); go('result'); return true; }
    if (id === 'shell-open-result'){ go('result', 'shell-result-h'); return true; }
    if (id === 'shell-home2'){ go('home', 'sh-title'); return true; }
    if (id === 'shell-report' || id === 'shell-rep-html'){ reportHTML(); return true; }
    if (id === 'shell-rep-docx'){ reportDocx(); return true; }
    if (id === 'shell-check-open'){ pick('check'); return true; }
    if (id === 'shell-check-xlsx'){ const b = document.getElementById('audit-xfill'); if (b) b.click(); else { pick('check'); setTimeout(() => { const x = document.getElementById('audit-xfill'); if (x) x.click(); }, 300); } return true; }
    if (id === 'shell-add-files'){ pick('files'); return true; }
    if (id === 'shell-add-folder'){ pick('folder'); return true; }
    if (id === 'shell-cancel'){ const c = document.getElementById('corpus-cancel'); if (c) c.click(); finish(); return true; }
    if (id === 'shell-more-url'){ MB.api.web.prompt(); return true; }
    if (id === 'shell-more-sample' || id === 'shell-more-sampledoc') touched = true;
    if (id === 'shell-more-sample'){ S.pair = null; sampleData(); go('result', 'shell-result-h'); return true; }
    if (id === 'shell-more-sampledoc'){ sampleDoc(); go('result', 'shell-result-h'); return true; }
    return true;
  }
  function change(t){
    if (!root) return;
    if ((t.id === 'file' || t.id === 'folder') && t.files && t.files.length){ startJob([...t.files]); return; } // core reads them next
    if (t.id === 'shell-theme'){ setTheme(t.value); return true; }
    if (t.id === 'shell-sheet' && S.book && S.book.sheets[t.value]){ S.book.cur = t.value; loadTable(tableFrom(S.book.sheets[t.value]), S.book.name + ' · ' + t.value, false, true); return true; }
  }

  /* ================= mounting (after the core has booted; no DOM access at load) ================= */
  function mount(){
    if (mounted || !hasDoc()) return; mounted = true;
    const m = store.get(LS); mode = m === 'expert' ? 'expert' : 'simple';
    const th = store.get(LT); if (th === 'light' || th === 'dark') document.documentElement.setAttribute('data-theme', th);
    const st = document.createElement('style'); st.id = 'shell-style'; st.textContent = CSS; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'sh-root'; root.setAttribute('dir', 'rtl'); root.setAttribute('lang', 'ar');
    document.body.insertBefore(root, document.body.firstChild); document.documentElement.classList.add('sh-on');
    screen = mode === 'expert' ? 'result' : 'home';
    // the landing page's «جرّب الآن بملف نموذجي» opens app.html#try: show the ready sample result first (the app boots with it)
    if (typeof location !== 'undefined' && location.hash === '#try' && haveResult()){ touched = true; screen = 'result'; try { history.replaceState(null, '', location.pathname + location.search); } catch (_){ } }
    const panels = document.getElementById('panels');
    if (panels && typeof MutationObserver !== 'undefined') new MutationObserver(() => { renders++; if (!job && screen !== 'detail' && screen !== 'progress') schedule(); }).observe(panels, { childList: true });
    // drag and drop anywhere: a clear overlay; the core reads the dropped files
    let dragN = 0; const ov = () => document.getElementById('shell-dropov');
    const hide = () => { dragN = 0; const o = ov(); if (o) o.remove(); };
    document.addEventListener('dragenter', e => { if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return; dragN++;
      if (!ov()){ const o = document.createElement('div'); o.id = 'shell-dropov'; o.className = 'sh-drop'; o.setAttribute('role', 'status'); o.innerHTML = `<div>${ico('upload')}أفلت الملفات أو المجلد هنا</div>`; document.body.appendChild(o); } });
    document.addEventListener('dragleave', () => { if (--dragN <= 0) hide(); });
    document.addEventListener('drop', e => { hide(); if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) startJob([...e.dataTransfer.files]); }, true);
    root.addEventListener('submit', e => { if (e.target && e.target.id === 'shell-ask-form'){ e.preventDefault(); const i = document.getElementById('shell-ask-q'), q = i && i.value.trim(); if (q) ask(q); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && screen === 'detail'){ go(prev && prev !== 'detail' ? prev : 'result', 'sh-title'); } });
    paint();
  }
  if (typeof addModule === 'function') addModule({ id: 'shell', click, change, onAnalyze(){ if (!job && root) schedule(); }, onAnalyzeDoc(){ if (!job && root) schedule(); } });
  if (typeof MB !== 'undefined' && MB.api) MB.api.shell = { simplify, mode: () => mode, setMode: m => setMode(m), go: s => go(s), openTab };
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof module === 'undefined') setTimeout(mount, 0);
  if (typeof module !== 'undefined' && module.exports) module.exports = { simplify, stripStats, light, estimate, timeText, stepOf, pickTab, GLOSSARY, TIPS, countAr, dupSummary, composition };
})();
