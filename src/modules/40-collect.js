// جمع البيانات: a questionnaire builder, an on-device data-entry form, and an exported standalone HTML form.
// There is no server anywhere in this: answers stay on the device that collected them and travel as a CSV file.
// The functions listed in SHARED are pure (or take the DOM root as an argument) and are copied by source text into
// the exported standalone page, so the page and the in-app form behave identically. They may only use each other and K.
(function(){
  // Label families are the same strings as the core FAM table, so the analysis types these columns as ordinal scales.
  const K = {
    families: [
      { name: 'الموافقة', labels: ['غير موافق بشدة', 'غير موافق', 'محايد', 'موافق', 'موافق بشدة'] },
      { name: 'الرضا', labels: ['غير راضٍ إطلاقاً', 'غير راضٍ', 'محايد', 'راضٍ', 'راضٍ جداً'] },
      { name: 'التكرار', labels: ['أبداً', 'نادراً', 'أحياناً', 'غالباً', 'دائماً'] },
      { name: 'الجودة', labels: ['ضعيف', 'مقبول', 'جيد', 'جيد جداً', 'ممتاز'] }
    ],
    sep: '؛ ', yes: 'نعم', headT: 'وقت الإرسال', headD: 'مدة الإجابة (ثانية)'
  };
  const TYPES = { consent: 'خانة موافقة', likert: 'مقياس خماسي (ليكرت)', single: 'اختيار واحد', multi: 'اختيار متعدد', nps: 'توصية 0–10 (NPS)', number: 'رقم', short: 'نص قصير', long: 'نص طويل' };
  const MAX_Q = 200, MAX_OPT = 50, FORMAT = 'mostabeen-questionnaire';
  // Optional per-question weights (1-5), set by the questionnaire author. They travel in the JSON definition and as a
  // header suffix " [أهمية 4|خطورة 5]" in collected CSVs; the preprocess hook strips the suffix again on load.
  const IMP = ['ضعيفة جداً', 'ضعيفة', 'متوسطة', 'قوية', 'قوية جداً'], SEV = ['طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'];
  const FAMKEYS = ['agree', 'satisfy', 'freq', 'quality'];
  const lvl = v => { const x = Math.round(+v); return x >= 1 && x <= 5 ? x : null; };

  /* ================= shared with the standalone page ================= */
  function escH(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function optionsOf(q){
    if (q.type === 'likert') return K.families[q.family || 0].labels;
    if (q.type === 'nps') return ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
    return q.options || [];
  }
  // Arabic-Indic and Persian digits and the Arabic decimal mark, as typed on Arabic keyboards.
  function numText(v){
    return String(v).trim().replace(/[٠-٩]/g, function(d){ return String(d.charCodeAt(0) - 0x660); })
      .replace(/[۰-۹]/g, function(d){ return String(d.charCodeAt(0) - 0x6F0); }).replace(/٫/g, '.').replace(/^\u2212/, '-');
  }
  function newState(def, mode){
    return { mode: mode === 'page' ? 'page' : 'step', step: -1, answers: def.questions.map(function(q){ return q.type === 'multi' ? [] : ''; }), err: {}, t0: null, done: false };
  }
  function checkAnswer(q, v){
    var empty = Array.isArray(v) ? !v.length : !String(v == null ? '' : v).trim();
    if (empty) return q.required ? (q.type === 'consent' ? 'لا يمكن المتابعة دون الموافقة' : 'هذا السؤال مطلوب') : '';
    if (q.type === 'number' && !/^-?\d+(\.\d+)?$/.test(numText(v))) return 'أدخل رقماً، مثل 3 أو 2.5';
    return '';
  }
  function flatAnswer(q, v){
    if (Array.isArray(v)) return v.join(K.sep);
    v = String(v == null ? '' : v).trim();
    return q.type === 'number' && v ? numText(v) : v;
  }
  function questionHTML(q, i, v, err){
    var id = 'collect-q' + i, t = q.type, h = '<div class="collect-q' + (err ? ' collect-bad' : '') + '" data-collect-q="' + i + '" role="group" aria-labelledby="' + id + '-l">';
    h += '<div class="collect-ql" id="' + id + '-l">' + escH(t === 'consent' ? 'الموافقة على المشاركة' : (q.text || 'سؤال ' + (i + 1))) + (q.required ? ' <span class="collect-req" title="مطلوب">*</span>' : '') + '</div>';
    if (t === 'consent') h += '<label class="collect-opt"><input type="checkbox" id="' + id + '-0" value="' + escH(K.yes) + '"' + (v ? ' checked' : '') + '><span>' + escH(q.text) + '</span></label>';
    else if (t === 'likert' || t === 'single' || t === 'nps' || t === 'multi') {
      var multi = t === 'multi';
      h += '<div class="collect-opts' + (t === 'nps' ? ' collect-nps' : '') + '">' + optionsOf(q).map(function(o, k){
        var on = multi ? (v || []).indexOf(o) >= 0 : v === o;
        return '<label class="collect-opt"><input type="' + (multi ? 'checkbox' : 'radio') + '" name="' + id + '" id="' + id + '-' + k + '" value="' + escH(o) + '"' + (on ? ' checked' : '') + '><span>' + escH(o) + '</span></label>';
      }).join('') + '</div>';
      if (t === 'nps') h += '<div class="collect-ends"><span>0 = غير محتمل إطلاقاً</span><span>10 = محتمل جداً</span></div>';
      if (multi) h += '<div class="collect-hint">يمكن اختيار أكثر من إجابة</div>';
    }
    else if (t === 'long') h += '<textarea id="' + id + '-0" rows="4" maxlength="2000" aria-labelledby="' + id + '-l">' + escH(v) + '</textarea>';
    else h += '<input type="text" id="' + id + '-0"' + (t === 'number' ? ' inputmode="decimal" dir="ltr" maxlength="20"' : ' maxlength="200"') + ' value="' + escH(v) + '" aria-labelledby="' + id + '-l">';
    if (err) h += '<div class="collect-err" role="alert">' + escH(err) + '</div>';
    return h + '</div>';
  }
  function formHTML(def, st){
    var qs = def.questions, n = qs.length, btn = function(act, label, primary){ return '<button type="button" class="collect-btn' + (primary ? ' collect-primary' : '') + '" data-collect-act="' + act + '">' + label + '</button>'; };
    if (st.done) return '<div class="collect-card"><div class="collect-title" role="heading" aria-level="1">شكراً لك</div><p class="collect-intro">سُجّلت إجابتك على هذا الجهاز.</p><div class="collect-nav">' + btn('again', 'إجابة جديدة', true) + '</div></div>';
    var head = '<div class="collect-title" role="heading" aria-level="1">' + escH(def.title || 'استبانة') + '</div>' + (def.intro ? '<p class="collect-intro">' + escH(def.intro) + '</p>' : '');
    if (!n) return '<div class="collect-card">' + head + '<p class="collect-hint">لا أسئلة في هذه الاستبانة بعد.</p></div>';
    if (st.mode === 'page') return '<div class="collect-card">' + head + qs.map(function(q, i){ return questionHTML(q, i, st.answers[i], st.err[i]); }).join('') + '<div class="collect-nav">' + btn('submit', 'إرسال', true) + '</div></div>';
    if (st.step < 0) return '<div class="collect-card">' + head + '<p class="collect-hint">عدد الأسئلة: ' + n + '</p><div class="collect-nav">' + btn('start', 'ابدأ', true) + '</div></div>';
    var i = Math.min(st.step, n - 1);
    return '<div class="collect-card"><div class="collect-prog"><span>السؤال ' + (i + 1) + ' من ' + n + '</span><div class="collect-bar"><div style="width:' + Math.round(100 * (i + 1) / n) + '%"></div></div></div>' +
      questionHTML(qs[i], i, st.answers[i], st.err[i]) + '<div class="collect-nav">' + (i > 0 ? btn('prev', 'السابق') : '') + (i === n - 1 ? btn('submit', 'إرسال', true) : btn('next', 'التالي', true)) + '</div></div>';
  }
  // Copies what is on screen into st.answers (only the questions currently rendered).
  function readAnswers(root, def, st){
    var els = root.querySelectorAll('[data-collect-q]');
    for (var e = 0; e < els.length; e++) {
      var i = +els[e].getAttribute('data-collect-q'), q = def.questions[i]; if (!q) continue;
      if (q.type === 'multi') { var on = els[e].querySelectorAll('input:checked'), a = []; for (var k = 0; k < on.length; k++) a.push(on[k].value); st.answers[i] = a; }
      else if (q.type === 'consent' || q.type === 'likert' || q.type === 'single' || q.type === 'nps') { var c = els[e].querySelector('input:checked'); st.answers[i] = c ? c.value : ''; }
      else { var f = els[e].querySelector('input,textarea'); st.answers[i] = f ? f.value : ''; }
    }
  }
  function stamp(now){
    var d = new Date(now), p = function(x){ return (x < 10 ? '0' : '') + x; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  // Applies one button press to the form state. Returns a record {t, d, a[]} when a response was completed, else null.
  function formStep(def, st, act, now){
    var qs = def.questions, i;
    if (act === 'again') { var f = newState(def, st.mode); for (var k in f) st[k] = f[k]; return null; }
    if (st.done || !qs.length) return null;
    if (act === 'start') { st.step = 0; st.t0 = now; return null; }
    if (act === 'prev') { st.err = {}; if (st.step > 0) st.step--; return null; }
    if (act === 'next') { var m = checkAnswer(qs[st.step], st.answers[st.step]); st.err = {}; if (m) st.err[st.step] = m; else if (st.step < qs.length - 1) st.step++; return null; }
    if (act !== 'submit') return null;
    st.err = {}; var first = -1;
    for (i = 0; i < qs.length; i++) { var msg = checkAnswer(qs[i], st.answers[i]); if (msg) { st.err[i] = msg; if (first < 0) first = i; } }
    if (first >= 0) { if (st.mode === 'step') { var only = {}; only[first] = st.err[first]; st.err = only; st.step = first; } return null; }
    var rec = { t: stamp(now), d: Math.max(0, Math.round((now - (st.t0 || now)) / 100) / 10), a: qs.map(function(q, j){ return flatAnswer(q, st.answers[j]); }) };
    st.done = true; st.err = {};
    return rec;
  }
  function afterDraw(root){
    var bad = root.querySelector('.collect-bad'), all = root.querySelectorAll('.collect-q'), box = bad || (all.length === 1 ? all[0] : null);
    if (bad && bad.scrollIntoView) bad.scrollIntoView({ block: 'center' });
    var el = box && box.querySelector('input,textarea'); if (el) { try { el.focus({ preventScroll: !bad }); } catch (e) {} }
  }
  // Leading = + - @ would run as a formula when the CSV is opened in a spreadsheet; plain numbers are left alone.
  function csvCell(v){
    v = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+([.,]\d+)?$/.test(v)) v = "'" + v;
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function tableRows(def, recs){
    var head = [K.headT, K.headD].concat(def.questions.map(function(q, i){ return (String(q.text || '').replace(/\s+/g, ' ').trim() || 'سؤال ' + (i + 1)) + weightTag(q); }));
    return [head].concat(recs.map(function(r){ return [r.t, String(r.d)].concat(def.questions.map(function(q, i){ return r.a[i] == null ? '' : r.a[i]; })); }));
  }
  function weightTag(q){
    var p = [];
    if (q.importance >= 1 && q.importance <= 5) p.push('أهمية ' + q.importance);
    if (q.severity >= 1 && q.severity <= 5) p.push('خطورة ' + q.severity);
    return p.length ? ' [' + p.join('|') + ']' : '';
  }
  function toCSV(rows){ return '\uFEFF' + rows.map(function(r){ return r.map(csvCell).join(','); }).join('\n'); }
  // One storage key per questionnaire, so two different forms opened on the same device do not mix their answers.
  function storeKey(def){
    var s = JSON.stringify([def.title, def.questions.map(function(q){ return [q.type, q.text, q.family, q.options]; })]), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return 'mostabeen-collect-' + h.toString(36);
  }
  const SHARED = [escH, optionsOf, numText, newState, checkAnswer, flatAnswer, questionHTML, formHTML, readAnswers, stamp, formStep, afterDraw, csvCell, weightTag, tableRows, toCSV, storeKey];

  // Runs only inside the exported page (K and DEF are globals there).
  function standaloneMain(){
    var $ = function(id){ return document.getElementById(id); }, root = $('collect-form'), key = storeKey(DEF), recs = [], persist = true, st = newState(DEF, DEF.mode), armed = false;
    try {
      var p = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(p)) recs = p.filter(function(r){ return r && Array.isArray(r.a); });
      localStorage.setItem(key, JSON.stringify(recs));
    } catch (e) { persist = false; }
    function save(){ try { localStorage.setItem(key, JSON.stringify(recs)); persist = true; } catch (e) { persist = false; } }
    function info(msg){
      $('collect-count').textContent = recs.length;
      $('collect-store').textContent = persist ? 'الإجابات محفوظة في متصفح هذا الجهاز، وتبقى بعد إغلاق الصفحة ما لم تُمسح بيانات المتصفح.' : 'تعذّر الحفظ الدائم في هذا المتصفح: الإجابات تبقى ما دامت هذه الصفحة مفتوحة فقط. نزّل ملف CSV قبل إغلاقها.';
      $('collect-store').className = persist ? 'collect-hint' : 'collect-err';
      $('collect-msg').textContent = msg || '';
      $('collect-clear').textContent = armed ? 'اضغط مرة أخرى لتأكيد المسح' : 'مسح الإجابات';
    }
    function draw(){ root.innerHTML = formHTML(DEF, st); }
    root.addEventListener('change', function(){ if (!st.t0) st.t0 = Date.now(); readAnswers(root, DEF, st); });
    root.addEventListener('click', function(e){
      var b = e.target.closest ? e.target.closest('[data-collect-act]') : null; if (!b) return;
      readAnswers(root, DEF, st);
      var rec = formStep(DEF, st, b.getAttribute('data-collect-act'), Date.now());
      if (rec) { recs.push(rec); save(); }
      armed = false; draw(); info(); afterDraw(root);
    });
    $('collect-dl').addEventListener('click', function(){
      armed = false;
      if (!recs.length) { info('لا إجابات محفوظة بعد.'); return; }
      var a = document.createElement('a'), url = URL.createObjectURL(new Blob([toCSV(tableRows(DEF, recs))], { type: 'text/csv;charset=utf-8' }));
      a.href = url; a.download = 'mostabeen-responses.csv'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
      info('نُزّل ملف فيه ' + recs.length + ' إجابة. ارفعه في «مستبين» لتحليله.');
    });
    $('collect-clear').addEventListener('click', function(){
      if (!recs.length) { armed = false; info('لا إجابات لمسحها.'); return; }
      if (!armed) { armed = true; info('المسح نهائي. نزّل ملف CSV أولاً إن لم تفعل.'); return; }
      recs = []; armed = false; save(); info('مُسحت الإجابات من هذا الجهاز.');
    });
    draw(); info();
  }

  const FORM_CSS = `
.collect-form{max-width:640px;margin-inline:auto;width:100%}
.collect-card{display:flex;flex-direction:column;gap:14px;border:1px solid var(--line);border-radius:10px;padding:18px;background:var(--surface);color:var(--ink);min-width:0}
.collect-title{font-size:1.25rem;font-weight:700;line-height:1.5}
.collect-intro{margin:0;white-space:pre-line;color:var(--ink2);line-height:1.8}
.collect-q{display:flex;flex-direction:column;gap:8px;padding:12px 0;border-top:1px solid var(--line);min-width:0}
.collect-ql{font-weight:600;line-height:1.7;overflow-wrap:anywhere}
.collect-req,.collect-err{color:var(--crit)}
.collect-err{font-size:.9rem}
.collect-hint,.collect-ends{font-size:.85rem;color:var(--muted)}
.collect-ends{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.collect-opts{display:flex;flex-direction:column;gap:6px}
.collect-opt{display:flex;gap:10px;align-items:center;padding:9px 12px;border:1px solid var(--line);border-radius:8px;cursor:pointer;min-width:0;overflow-wrap:anywhere}
.collect-opt input{flex:none;width:18px;height:18px;margin:0;accent-color:var(--accent)}
.collect-opt:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}
.collect-nps{flex-direction:row;flex-wrap:wrap}
.collect-nps .collect-opt{flex:1 0 46px;flex-direction:column;gap:4px;padding:8px 2px;justify-content:center;font-family:ui-monospace,Menlo,monospace}
.collect-q input[type=text],.collect-q textarea{font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:9px 10px;width:100%;box-sizing:border-box}
.collect-bad input[type=text],.collect-bad textarea{border-color:var(--crit)}
.collect-nav{display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end}
.collect-btn{font:inherit;font-weight:500;border:1px solid var(--line);background:var(--surface);color:var(--ink);padding:9px 20px;border-radius:8px;cursor:pointer}
.collect-btn.collect-primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.collect-prog{display:flex;flex-direction:column;gap:6px;font-size:.85rem;color:var(--muted)}
.collect-bar{height:6px;background:var(--line);border-radius:3px;overflow:hidden}
.collect-bar div{height:100%;background:var(--accent)}`;
  const PAGE_CSS = `
:root{--bg:#f1f5f4;--surface:#fcfdfc;--ink:#10282b;--ink2:#465d5c;--muted:#6b7d80;--line:#d5dedc;--accent:#0a6b6b;--accent-ink:#fff;--accent-soft:#dbebe9;--crit:#c43131}
@media (prefers-color-scheme:dark){:root{--bg:#0b1415;--surface:#121e1f;--ink:#e8efee;--ink2:#b3c3c1;--muted:#8a9c99;--line:#263637;--accent:#43b8b0;--accent-ink:#04201f;--accent-soft:#16302f;--crit:#f07474;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 "Segoe UI",Tahoma,"Noto Sans Arabic",sans-serif}
main{max-width:672px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:16px}
details{border:1px dashed var(--line);border-radius:10px;padding:10px 14px;font-size:.92rem;color:var(--ink2)}
summary{cursor:pointer;color:var(--muted)}
details p{margin:8px 0}
.collect-ops{display:flex;gap:10px;flex-wrap:wrap}
.collect-foot{margin:0;text-align:center;font-size:.82rem;color:var(--muted)}
#collect-count{font-family:ui-monospace,Menlo,monospace}`;

  /* ================= questionnaire definition ================= */
  const str = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').slice(0, max);
  const cleanOpts = a => { const seen = new Set(), out = []; (Array.isArray(a) ? a : []).forEach(o => { const s = str(o, 200).replace(/\s+/g, ' ').trim(); if (s && !seen.has(s) && out.length < MAX_OPT) { seen.add(s); out.push(s); } }); return out; };
  let seq = 0;
  function makeQ(type, text, extra){
    const q = Object.assign({ id: 'q' + (++seq), type, text: text || '', required: false }, extra || {});
    if (type === 'likert') q.family = K.families[q.family] ? q.family : 0; else delete q.family;
    if (type === 'single' || type === 'multi') q.options = cleanOpts(q.options); else delete q.options;
    ['importance', 'severity'].forEach(k => { const v = lvl(q[k]); if (v) q[k] = v; else delete q[k]; });
    const sec = str(q.section, 200).replace(/\s+/g, ' ').trim(); if (sec) q.section = sec; else delete q.section;
    if (q.source && typeof q.source === 'object') q.source = { file: str(q.source.file, 300), excerpt: str(q.source.excerpt, 1000) }; else delete q.source;
    return q;
  }
  const CONSENT_TEXT = 'أوافق على المشاركة وعلى استخدام إجاباتي للغرض المذكور أعلاه';
  function exampleDef(){
    return { title: 'استبانة رضا المستفيدين (مثال)', mode: 'step',
      intro: 'نشكرك على وقتك. نجمع هذه الإجابات لتحسين الخدمة فقط، ولا نطلب اسمك ولا وسيلة للتواصل معك. المشاركة اختيارية ويمكنك التوقف في أي وقت.',
      questions: [
        makeQ('consent', CONSENT_TEXT, { required: true }),
        makeQ('likert', 'ما مدى رضاك عن سرعة إنجاز الخدمة؟', { family: 1, required: true }),
        makeQ('likert', 'كان الموظف واضحاً في شرح الإجراءات', { family: 0, required: true }),
        makeQ('single', 'ما القناة التي استخدمتها في آخر تعامل؟', { options: ['الفرع', 'الموقع الإلكتروني', 'التطبيق', 'مركز الاتصال'], required: true }),
        makeQ('multi', 'ما الخدمات التي استخدمتها هذا العام؟', { options: ['فتح طلب جديد', 'متابعة طلب', 'تقديم شكوى', 'استفسار عام'] }),
        makeQ('nps', 'ما احتمال أن توصي بخدماتنا لصديق أو زميل؟', { required: true }),
        makeQ('number', 'كم دقيقة استغرق إنجاز طلبك تقريباً؟'),
        makeQ('long', 'ما الذي تقترح تحسينه؟')
      ] };
  }
  // Accepts anything parsed from a JSON file; returns a clean definition, or null when it is not a questionnaire.
  function normalizeDef(o){
    if (!o || typeof o !== 'object' || !Array.isArray(o.questions)) return null;
    const qs = [];
    o.questions.slice(0, MAX_Q).forEach(q => {
      if (!q || typeof q !== 'object' || !TYPES[q.type]) return;
      const fam = typeof q.family === 'string' && FAMKEYS.indexOf(q.family) >= 0 ? FAMKEYS.indexOf(q.family) : +q.family || 0;
      qs.push(makeQ(q.type, str(q.text, 600).trim(), { required: !!q.required, family: fam, options: q.options, importance: q.importance, severity: q.severity, section: q.section, source: q.source }));
    });
    return { title: str(o.title, 200).trim(), intro: str(o.intro, 3000).trim(), mode: o.mode === 'page' ? 'page' : 'step', questions: qs };
  }
  function exportDef(def){
    return { format: FORMAT, version: 1, title: def.title, intro: def.intro, mode: def.mode === 'page' ? 'page' : 'step',
      questions: def.questions.map(q => { const o = { type: q.type, text: q.text, required: !!q.required }; if (q.type === 'likert') o.family = q.family || 0; if (q.type === 'single' || q.type === 'multi') o.options = (q.options || []).slice();
        ['importance', 'severity', 'section'].forEach(k => { if (q[k]) o[k] = q[k]; }); if (q.source) o.source = Object.assign({}, q.source); return o; }) };
  }
  // SurveyDef contract (src/modules/README.md): family as a name, ids kept.
  function toSurvey(def){
    return { title: def.title, intro: def.intro, questions: def.questions.map(q => { const o = { id: q.id, type: q.type, text: q.text, required: !!q.required };
      if (q.type === 'likert') o.family = FAMKEYS[q.family || 0]; if (q.options) o.options = q.options.slice();
      ['importance', 'severity', 'section'].forEach(k => { if (q[k]) o[k] = q[k]; }); if (q.source) o.source = Object.assign({}, q.source); return o; }) };
  }
  // Header suffix " [أهمية n|خطورة m]" (either part optional): returns the clean name and the weights, or null weights.
  const TAG_RX = /\s*\[\s*(أهمية\s*([1-5])\s*(?:\|\s*خطورة\s*([1-5]))?|خطورة\s*([1-5]))\s*\]\s*$/;
  function parseHeader(h){
    const s = String(h == null ? '' : h), m = s.match(TAG_RX);
    if (!m) return { name: s, w: null };
    const w = {}; if (m[2]) w.importance = +m[2]; if (m[3] || m[4]) w.severity = +(m[3] || m[4]);
    return { name: s.slice(0, m.index).trim(), w };
  }
  function stripHeaders(head){
    const weights = {}, names = (head || []).map(h => { const p = parseHeader(h); if (p.w) weights[p.name.replace(/\s+/g, ' ').trim()] = p.w; return p.w ? p.name : h; });
    return { names, weights };
  }

  /* ================= design lints ================= */
  const norm = s => String(s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[؟?!.،,:؛]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const words = s => String(s).trim().split(/\s+/).filter(Boolean).length;
  const LEADING = [/^(ألا|أليس|ألست|ألم|أفلا|أوَ?لا)\s/, /(من الواضح أن|لا شك (في )?أن|كما يعلم الجميع|من المعروف أن|ألا توافق|ألا ترى|أليس من)/, /^(don'?t you|isn'?t it|wouldn'?t you)\b/i];
  const PERSONAL = /(اسمك|الاسم (الكامل|الثلاثي|الرباعي)|رقم (ال)?(جوال|هاتف|هوية|موبايل)|جوالك|هاتفك|بريدك|البريد الإلكتروني|رقم الهوية|عنوان (ال)?سكن|e-?mail|phone|full name)/i;
  // Wording and structure checks only. Each item: {level:'bad'|'warn', q: question index or -1, msg}.
  function lint(def){
    const out = [], qs = def.questions, add = (level, q, msg) => out.push({ level, q, msg });
    if (!qs.length) add('bad', -1, 'لا توجد أسئلة.');
    if (!String(def.title || '').trim()) add('warn', -1, 'الاستبانة بلا عنوان.');
    const hasConsentQ = qs.some(q => q.type === 'consent');
    if (!String(def.intro || '').trim()) add('warn', -1, 'لا يوجد نص تمهيدي يشرح الغرض من الجمع وكيف تُستخدم الإجابات.');
    if (!hasConsentQ) add('warn', -1, 'لا توجد خانة موافقة: قائمة الامتثال تطلب موافقة موثّقة من المستجيب.');
    else if (!qs.some(q => q.type === 'consent' && q.required)) add('warn', -1, 'خانة الموافقة غير مطلوبة، فقد تصل إجابات بلا موافقة.');
    if (qs.length > 40) add('warn', -1, 'عدد الأسئلة ' + qs.length + ': الاستبانات الأطول من 40 سؤالاً ترفع نسبة الانسحاب والإجابة العشوائية.');
    if (qs.filter(q => q.type === 'long').length > 3) add('warn', -1, 'أكثر من ثلاثة أسئلة نصية طويلة: يتعب المستجيب وتكثر الإجابات الفارغة.');
    const seen = new Map();
    qs.forEach((q, i) => {
      const t = String(q.text || '').trim();
      if (!t) { add('bad', i, 'نص السؤال فارغ.'); return; }
      const w = words(t);
      if (w > 25) add('warn', i, 'السؤال طويل (' + w + ' كلمة). الأسئلة الأطول من 25 كلمة أصعب فهماً.');
      if (q.type !== 'consent' && LEADING.some(rx => rx.test(t))) add('warn', i, 'صياغة موحية تدفع نحو إجابة بعينها. اجعلها محايدة.');
      if ((t.match(/[؟?]/g) || []).length > 1) add('warn', i, 'يبدو أنه أكثر من سؤال في بند واحد. افصل كل سؤال في بند.');
      if (PERSONAL.test(t)) add('warn', i, 'يطلب بياناً شخصياً. اجمعه فقط إن كان ضرورياً للغرض المعلن.');
      const k = norm(t); if (seen.has(k)) add('warn', i, 'مكرر: يطابق السؤال ' + (seen.get(k) + 1) + '.'); else seen.set(k, i);
      if (q.type === 'single' || q.type === 'multi') {
        const o = q.options || [];
        if (o.length < 2) add('bad', i, 'يحتاج خيارين على الأقل.');
        if (new Set(o.map(norm)).size < o.length) add('warn', i, 'فيه خيارات مكررة.');
        if (o.some(x => /[;؛]/.test(x))) add('warn', i, 'أحد الخيارات فيه فاصلة منقوطة، وهي الفاصل بين الإجابات المتعددة في ملف CSV.');
      }
    });
    return out;
  }

  /* ================= standalone page ================= */
  const safeJSON = o => JSON.stringify(o).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16));
  function standaloneHTML(def){
    const d = exportDef(def);
    return '<!doctype html>\n<html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + escH(d.title || 'استبانة') + '</title><style>' + PAGE_CSS + FORM_CSS + '</style></head><body><main>' +
      '<div class="collect-form" id="collect-form"></div>' +
      '<p class="collect-foot">تُحفظ إجابتك على هذا الجهاز فقط، ولا تُرسل عبر الإنترنت.</p>' +
      '<details id="collect-op"><summary>للمشرف على الجمع</summary>' +
      '<p>عدد الإجابات المحفوظة على هذا الجهاز: <b id="collect-count">0</b></p><p id="collect-store" class="collect-hint"></p>' +
      '<div class="collect-ops"><button type="button" class="collect-btn" id="collect-dl">تنزيل الإجابات CSV</button><button type="button" class="collect-btn" id="collect-clear">مسح الإجابات</button></div>' +
      '<p id="collect-msg" class="collect-hint" role="status"></p></details></main>\n' +
      '<script>"use strict";\nvar K=' + safeJSON(K) + ',DEF=' + safeJSON(d) + ';\n' + SHARED.map(String).join('\n') + '\n(' + String(standaloneMain) + ')();\n<\/script></body></html>\n';
  }

  /* ================= tab ================= */
  let def = exampleDef(), view = 'build', addType = 'likert', fst = null, recs = [], confirmClear = false;
  const E = escH;
  const form = () => fst || (fst = newState(def, def.mode));
  const aligned = () => recs.map(r => ({ t: r.t, d: r.d, a: def.questions.map(q => r.a[q.id]) }));
  const say = m => { if (typeof toast === 'function') toast(m); };
  const TAB_CSS = `
.collect-truth{margin:0;padding:10px 14px;border:1px solid var(--line);border-inline-start:4px solid var(--warn);border-radius:8px;line-height:1.8}
.collect-item{border:1px solid var(--line);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.collect-item textarea,.collect-wide{width:100%;box-sizing:border-box}
.collect-item label,.collect-lab{display:flex;flex-direction:column;gap:4px;font-size:.85rem;color:var(--ink2);min-width:0}
.collect-item label.collect-inline{flex-direction:row;align-items:center;gap:6px}
.collect-no{font-family:var(--mono);color:var(--muted)}
.collect-lint{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.collect-lint li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.collect-on{background:var(--accent-soft);border-color:var(--accent)}`;

  function lintHTML(){
    const L = lint(def);
    if (!L.length) return '<p class="muted">لا ملاحظات من الفحوص الآلية.</p>';
    return '<ul class="collect-lint">' + L.map(x => `<li><span class="pill ${x.level === 'bad' ? 'bad' : 'warn'}">${x.level === 'bad' ? 'يجب إصلاحه' : 'يُستحسن مراجعته'}</span><span>${x.q >= 0 ? 'السؤال <span class="num">' + (x.q + 1) + '</span>: ' : ''}${E(x.msg)}</span></li>`).join('') + '</ul>';
  }
  function refresh(){
    if (typeof document === 'undefined') return;
    const set = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
    set('collect-lints', lintHTML()); set('collect-lintn', String(lint(def).length)); set('collect-qn', String(def.questions.length));
  }
  function itemHTML(q, i){
    const n = def.questions.length;
    let extra = '';
    if (q.type === 'likert') extra = `<label for="collect-qf-${i}">تسميات المقياس<select id="collect-qf-${i}" data-collect-f="fam" data-collect-i="${i}">${K.families.map((F, k) => `<option value="${k}"${k === (q.family || 0) ? ' selected' : ''}>${E(F.name)}: ${E(F.labels[0])} ← ${E(F.labels[4])}</option>`).join('')}</select></label>`;
    if (q.type === 'single' || q.type === 'multi') extra = `<label for="collect-qo-${i}">الخيارات، كل خيار في سطر<textarea id="collect-qo-${i}" rows="${Math.min(8, Math.max(3, (q.options || []).length + 1))}" data-collect-f="opts" data-collect-i="${i}">${E((q.options || []).join('\n'))}</textarea></label>`;
    return `<div class="collect-item"><div class="row"><span class="collect-no">${i + 1}</span>
      <select id="collect-qy-${i}" data-collect-f="type" data-collect-i="${i}" aria-label="نوع السؤال ${i + 1}">${Object.keys(TYPES).map(t => `<option value="${t}"${t === q.type ? ' selected' : ''}>${TYPES[t]}</option>`).join('')}</select>
      <label class="collect-inline" for="collect-qr-${i}"><input type="checkbox" id="collect-qr-${i}" data-collect-f="req" data-collect-i="${i}"${q.required ? ' checked' : ''}>مطلوب</label>
      <span style="flex:1"></span>
      <button type="button" data-collect-do="up" data-collect-i="${i}" aria-label="حرّك السؤال ${i + 1} إلى أعلى"${i ? '' : ' disabled'}>↑</button>
      <button type="button" data-collect-do="down" data-collect-i="${i}" aria-label="حرّك السؤال ${i + 1} إلى أسفل"${i < n - 1 ? '' : ' disabled'}>↓</button>
      <button type="button" data-collect-do="del" data-collect-i="${i}" aria-label="احذف السؤال ${i + 1}">حذف</button></div>
      <div class="row"><label for="collect-qi-${i}">الأهمية<select id="collect-qi-${i}" data-collect-f="imp" data-collect-i="${i}"><option value="">غير محددة</option>${IMP.map((l, k) => `<option value="${k + 1}"${q.importance === k + 1 ? ' selected' : ''}>${k + 1} ${l}</option>`).join('')}</select></label>
      <label for="collect-qs-${i}">الخطورة<select id="collect-qs-${i}" data-collect-f="sev" data-collect-i="${i}"><option value="">غير محددة</option>${SEV.map((l, k) => `<option value="${k + 1}"${q.severity === k + 1 ? ' selected' : ''}>${k + 1} ${l}</option>`).join('')}</select></label></div>
      ${q.section ? `<span class="muted small">القسم: ${E(q.section)}</span>` : ''}${q.source ? `<span class="muted small">المصدر: ${E(q.source.file)}${q.source.excerpt ? ' — «' + E(q.source.excerpt.slice(0, 160)) + '»' : ''}</span>` : ''}
      <label for="collect-qt-${i}">${q.type === 'consent' ? 'نص الموافقة الذي يؤشّر عليه المستجيب' : 'نص السؤال'}<textarea id="collect-qt-${i}" rows="2" data-collect-f="text" data-collect-i="${i}">${E(q.text)}</textarea></label>${extra}</div>`;
  }
  function builderHTML(){
    return `<div class="sheet"><header><h3>العنوان والتمهيد</h3></header>
      <label class="collect-lab" for="collect-title">عنوان الاستبانة<input type="text" class="collect-wide" id="collect-title" data-collect-f="title" value="${E(def.title)}"></label>
      <label class="collect-lab" for="collect-intro">نص التمهيد والموافقة: الغرض، من يطّلع على الإجابات، وأن المشاركة اختيارية<textarea class="collect-wide" id="collect-intro" rows="4" data-collect-f="intro">${E(def.intro)}</textarea></label>
      <label class="collect-lab" for="collect-mode">طريقة العرض على المستجيب<select id="collect-mode" data-collect-f="mode"><option value="step"${def.mode !== 'page' ? ' selected' : ''}>سؤال واحد في كل شاشة</option><option value="page"${def.mode === 'page' ? ' selected' : ''}>كل الأسئلة في صفحة واحدة</option></select></label></div>
    <div class="sheet"><header><h3>الأسئلة</h3><span class="muted small">يصير نص كل سؤال عنوان عمود في ملف الإجابات، وتُلحق به الأهمية والخطورة إن حُدّدتا</span></header>
      <p class="muted small">الأهمية والخطورة (1–5) تقدير يضعه مصمّم الاستبانة لكل سؤال، لا يُحسب من الإجابات؛ يُحفظ في ملف التعريف ويُكتب في عنوان العمود مثل « [أهمية 4|خطورة 5]» ليقرأه «مستبين» عند التحليل.</p>
      ${def.questions.map(itemHTML).join('') || '<p class="muted">لا أسئلة بعد.</p>'}
      <div class="row"><select id="collect-newtype" data-collect-f="newtype" aria-label="نوع السؤال الجديد">${Object.keys(TYPES).map(t => `<option value="${t}"${t === addType ? ' selected' : ''}>${TYPES[t]}</option>`).join('')}</select>
      <button type="button" class="primary" id="collect-add">أضف سؤالاً</button></div></div>
    <div class="sheet"><header><h3>التصدير</h3></header>
      <div class="row"><button type="button" class="primary" id="collect-html">نزّل نموذجاً مستقلاً (HTML)</button><button type="button" id="collect-json">نزّل تعريف الاستبانة (JSON)</button><button type="button" id="collect-import">استورد تعريفاً (JSON)</button><button type="button" id="collect-example">أعد المثال الجاهز</button>
      <input type="file" id="collect-file" accept=".json,application/json" hidden aria-label="ملف تعريف الاستبانة"></div>
      <p class="muted small">النموذج المستقل ملف واحد يعمل دون إنترنت: انقله إلى أي جهاز وافتحه في المتصفح. يحفظ الإجابات في متصفح ذلك الجهاز، ومنه تنزّلها ملف CSV يُرفع هنا مباشرة. زر التنزيل فيه غير محمي بكلمة مرور، فمن يمسك الجهاز يستطيع تنزيل الإجابات.</p></div>
    <div class="sheet"><header><h3>ملاحظات التصميم</h3><span class="muted small">فحوص شكلية للصياغة والبنية، لا تغني عن تجربة الاستبانة مع عدد قليل من المستجيبين قبل الجمع</span></header><div id="collect-lints">${lintHTML()}</div></div>`;
  }
  function fieldHTML(){
    return `<div class="sheet"><header><h3>وضع الإدخال الميداني</h3><span class="muted small">للمقابلات أو لجهاز مشترك: كل إرسال يُضاف إلى جدول في ذاكرة هذه الصفحة</span></header>
      <div class="row"><span>الإجابات المجموعة: <span class="stat" id="collect-n">${recs.length}</span></span>
      <button type="button" class="primary" id="collect-analyze">حلّل الإجابات</button><button type="button" id="collect-csv">نزّل الإجابات CSV</button><button type="button" id="collect-clear">${confirmClear ? 'اضغط مرة أخرى لتأكيد المسح' : 'امسح الإجابات'}</button></div>
      <p class="muted small">الإجابات هنا تزول عند إغلاق الصفحة أو تحديثها، فنزّل ملف CSV قبل ذلك. التحليل يحتاج إجابتين على الأقل. إن حذفت سؤالاً بعد بدء الجمع حُذفت إجاباته السابقة من الجدول.</p></div>
    <div class="collect-form" id="collect-form">${formHTML(def, form())}</div>`;
  }
  function render(){
    const L = lint(def);
    return `<style>${FORM_CSS}${TAB_CSS}</style>
    <div class="sheet"><header><h2>جمع البيانات</h2><span class="muted small">ابنِ استبانة، واجمع إجاباتها على هذا الجهاز أو بنموذج مستقل يعمل دون إنترنت</span></header>
      <p class="collect-truth"><strong>هذا ليس توزيعاً عبر الإنترنت.</strong> لا يوجد خادم، فالإجابات تبقى على الجهاز الذي جُمعت عليه وتنتقل ملفاً بيدك. لإرسال روابط للمستجيبين، أو لعيّنات جاهزة وحصص وتذكيرات، ما زلت تحتاج أداة استبانات مستضافة، ثم يحلّل «مستبين» ملف تصديرها.</p>
      <div class="tiles"><div class="tile"><span class="k">الأسئلة</span><span class="v num" id="collect-qn">${def.questions.length}</span></div>
      <div class="tile"><span class="k">ملاحظات التصميم</span><span class="v num" id="collect-lintn">${L.length}</span></div>
      <div class="tile"><span class="k">الإجابات المجموعة هنا</span><span class="v num">${recs.length}</span><span class="s">في ذاكرة هذه الصفحة فقط</span></div></div>
      <div class="row"><button type="button" data-collect-view="build"${view === 'build' ? ' class="collect-on" aria-pressed="true"' : ''}>بناء الاستبانة</button><button type="button" data-collect-view="field"${view === 'field' ? ' class="collect-on" aria-pressed="true"' : ''}>وضع الإدخال الميداني</button></div></div>
    ${view === 'field' ? fieldHTML() : builderHTML()}`;
  }
  const redraw = () => { if (typeof window !== 'undefined' && typeof window.render === 'function') window.render(); else if (typeof globalThis.render === 'function') globalThis.render(); };
  const edited = () => { fst = null; };

  function click(t){
    const d = t.dataset || {};
    if (d.collectView) { view = d.collectView === 'field' ? 'field' : 'build'; confirmClear = false; redraw(); return true; }
    if (d.collectAct) {
      const root = document.getElementById('collect-form'); if (!root) return true;
      const st = form(); readAnswers(root, def, st);
      const rec = formStep(def, st, d.collectAct, Date.now());
      if (rec) { const a = {}; def.questions.forEach((q, i) => { a[q.id] = rec.a[i]; }); recs.push({ t: rec.t, d: rec.d, a }); const n = document.getElementById('collect-n'); if (n) n.textContent = recs.length; }
      root.innerHTML = formHTML(def, st); afterDraw(root); return true;
    }
    if (d.collectDo) {
      const i = +d.collectI, qs = def.questions; if (!qs[i]) return true;
      if (d.collectDo === 'del') qs.splice(i, 1);
      else { const j = d.collectDo === 'up' ? i - 1 : i + 1; if (qs[j]) { const x = qs[i]; qs[i] = qs[j]; qs[j] = x; } }
      edited(); redraw(); return true;
    }
    switch (t.id) {
      case 'collect-add': {
        if (def.questions.length >= MAX_Q) { say('بلغت الحد الأقصى لعدد الأسئلة'); return true; }
        def.questions.push(makeQ(addType, addType === 'consent' ? CONSENT_TEXT : '', addType === 'consent' ? { required: true } : addType === 'single' || addType === 'multi' ? { options: ['الخيار الأول', 'الخيار الثاني'] } : null));
        edited(); redraw();
        const el = document.getElementById('collect-qt-' + (def.questions.length - 1)); if (el) el.focus();
        return true; }
      case 'collect-html':
        if (lint(def).some(x => x.level === 'bad')) { say('أصلح الملاحظات الواجبة أولاً: سؤال بلا نص أو بلا خيارات كافية'); return true; }
        saveFile('mostabeen-form.html', standaloneHTML(def), 'text/html'); return true;
      case 'collect-json': saveFile('mostabeen-questionnaire.json', JSON.stringify(exportDef(def), null, 2), 'application/json'); return true;
      case 'collect-import': { if (recs.length) { say('نزّل الإجابات المجموعة أو امسحها قبل استيراد استبانة أخرى'); return true; } const el = document.getElementById('collect-file'); if (el) el.click(); return true; }
      case 'collect-example': if (recs.length) { say('نزّل الإجابات المجموعة أو امسحها قبل استبدال الاستبانة'); return true; } def = exampleDef(); edited(); redraw(); return true;
      case 'collect-analyze':
        if (recs.length < 2) { say('التحليل يحتاج إجابتين على الأقل'); return true; }
        loadTable(tableRows(def, aligned()), def.title || 'إجابات مجموعة');
        { const tb = document.getElementById('tab-sum'); if (tb) tb.click(); else redraw(); }
        say('حُمّلت ' + recs.length + ' إجابة للتحليل'); return true;
      case 'collect-csv':
        if (!recs.length) { say('لا إجابات بعد'); return true; }
        saveFile('mostabeen-responses.csv', toCSV(tableRows(def, aligned())), 'text/csv'); return true;
      case 'collect-clear':
        if (!recs.length) { say('لا إجابات لمسحها'); return true; }
        if (!confirmClear) confirmClear = true; else { recs = []; confirmClear = false; say('مُسحت الإجابات'); }
        redraw(); return true;
    }
  }
  function change(t){
    if (t.id === 'collect-file') {
      const file = t.files && t.files[0]; t.value = ''; if (!file) return true;
      file.text().then(txt => { let o = null; try { o = normalizeDef(JSON.parse(txt)); } catch (e) {}
        if (!o) { say('الملف ليس تعريف استبانة صالحاً'); return; }
        def = o; edited(); redraw(); say('استُوردت الاستبانة: ' + o.questions.length + ' سؤال'); }, () => say('تعذّرت قراءة الملف'));
      return true;
    }
    if (t.closest && t.closest('#collect-form')) { const st = form(); if (!st.t0) st.t0 = Date.now(); readAnswers(document.getElementById('collect-form'), def, st); return true; }
    const fld = t.dataset && t.dataset.collectF; if (!fld) return;
    if (fld === 'newtype') { addType = TYPES[t.value] ? t.value : 'likert'; return true; }
    if (fld === 'title') def.title = str(t.value, 200).trim();
    else if (fld === 'intro') def.intro = str(t.value, 3000).trim();
    else if (fld === 'mode') def.mode = t.value === 'page' ? 'page' : 'step';
    else {
      const q = def.questions[+t.dataset.collectI]; if (!q) return true;
      if (fld === 'text') q.text = str(t.value, 600).trim();
      else if (fld === 'req') q.required = !!t.checked;
      else if (fld === 'imp' || fld === 'sev') { const k = fld === 'imp' ? 'importance' : 'severity', v = lvl(t.value); if (v) q[k] = v; else delete q[k]; }
      else if (fld === 'fam') q.family = K.families[+t.value] ? +t.value : 0;
      else if (fld === 'opts') q.options = cleanOpts(t.value.split('\n'));
      else if (fld === 'type' && TYPES[t.value]) {
        q.type = t.value;
        if (q.type === 'likert') q.family = q.family || 0;
        if ((q.type === 'single' || q.type === 'multi') && !(q.options || []).length) q.options = ['الخيار الأول', 'الخيار الثاني'];
        if (q.type === 'consent') { q.required = true; if (!q.text) q.text = CONSENT_TEXT; }
        edited(); redraw(); return true;
      }
    }
    // Text edits update the notes in place: a full re-render here would swallow the click that ended the edit.
    edited(); refresh(); return true;
  }

  /* ================= hooks and shared API ================= */
  let weights = {}, tsDone = null;
  // Strips the weight suffix from incoming headers. Isolated analyses (MB.quiet) do not replace the weights of the table on screen.
  function preprocess(rows){
    if (!Array.isArray(rows) || !Array.isArray(rows[0])) return rows;
    const r = stripHeaders(rows[0]);
    if (!(typeof MB !== 'undefined' && MB.quiet)) weights = r.weights;
    if (!Object.keys(r.weights).length) return rows;
    return [r.names].concat(rows.slice(1));
  }
  // The submission time is unique per row, so the core would type it as an identifier or a category. In a file made by this
  // module (both fixed headers present) it is set to 'ignore' once per loaded table and the analysis re-runs once.
  function onAnalyze(){
    if (typeof S === 'undefined' || !Array.isArray(S.cols) || tsDone === S.cols) return;
    tsDone = S.cols;
    const c = S.cols.find(x => x.name === K.headT);
    if (!c || c.type === 'ignore' || !S.cols.some(x => x.name === K.headD) || typeof setType !== 'function' || typeof analyze !== 'function') return;
    setType(c, 'ignore'); analyze();
  }
  function setSurvey(o){
    const d = normalizeDef(o);
    if (!d) return false;
    if (recs.length) { say('نزّل الإجابات المجموعة أو امسحها قبل تحميل استبانة أخرى'); return false; }
    // Keep the caller's ids when they are unique strings.
    const ids = (o.questions || []).filter(q => q && TYPES[q.type]).slice(0, MAX_Q).map(q => typeof q.id === 'string' ? q.id.slice(0, 64) : '');
    if (ids.every(Boolean) && new Set(ids).size === ids.length && ids.length === d.questions.length) d.questions.forEach((q, i) => { q.id = ids[i]; });
    def = d; view = 'build'; edited(); return true;
  }
  function open(){
    if (typeof S !== 'undefined' && S.mode !== 'table') {
      if (Array.isArray(S.cols) && S.cols.length) S.mode = 'table';
      else if (typeof sampleData === 'function') sampleData();
      else S.mode = 'table';
    }
    if (typeof MB !== 'undefined' && MB.goTab) MB.goTab('collect'); else redraw();
  }
  if (typeof MB !== 'undefined') MB.api.collect = { getSurvey: () => toSurvey(def), setSurvey, open, headerWeights: () => JSON.parse(JSON.stringify(weights)) };

  addModule({ id: 'collect', label: 'جمع البيانات', mode: 'table', after: 'data', render, click, change, preprocess, onAnalyze });
  if (typeof module !== 'undefined' && module.exports) module.exports = { weightTag, parseHeader, stripHeaders, toSurvey, IMP, SEV, K, TYPES, exampleDef, normalizeDef, exportDef, lint, newState, checkAnswer, flatAnswer, formStep, formHTML, questionHTML, numText, stamp, csvCell, tableRows, toCSV, storeKey, standaloneHTML, makeQ };
})();
