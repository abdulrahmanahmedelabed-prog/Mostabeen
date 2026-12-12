// التقرير الشامل: one plain-language view that gathers the key results of every module present (score, integrity,
// compliance, weights, checklists, insights, optional AI) and merges their recommendations into one numbered action plan.
// Also: a guided start ("ماذا تريد أن تحلل؟") while only sample data is shown, and a one-click HTML / Word download.
(function(){
  /* ================= pure helpers (tested in tests/overview.test.js) ================= */
  const E = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const DEG_L = ['ضعيف جداً', 'ضعيف', 'متوسط', 'قوي', 'قوي جداً'];
  const SEV_L = ['طفيف', 'محدود', 'متوسط', 'مرتفع', 'حرج'];
  const clamp5 = x => Math.max(1, Math.min(5, Math.round(+x || 1)));
  const GRADE_PLAIN = { A: 'ممتاز: النتائج قوية ولا تحتاج إلا متابعة.', B: 'جيد: أساس سليم مع نقاط تحتاج تحسيناً.', C: 'مقبول: توجد نقاط ضعف واضحة يجب علاجها.', D: 'ضعيف: يحتاج إلى تدخل قبل الاعتماد على النتائج.', E: 'حرج: لا يُعتمد عليه قبل معالجة المشكلات الكبرى.' };
  // Arabic normalisation for de-duplication: strip diacritics/tatweel, unify alef/ya/ta marbuta, drop punctuation.
  function norm(s){ return String(s == null ? '' : s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[«»"'()\[\]،,.:؛;!؟?\-–—]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(); }
  const STOP = new Set(['في', 'من', 'على', 'الى', 'إلى', 'عن', 'او', 'أو', 'ثم', 'مع', 'قبل', 'بعد', 'هذا', 'هذه', 'ان', 'أن', 'لا', 'ما', 'و', 'به', 'بها', 'كل', 'التي', 'الذي',
    'ابدا', 'ابدأ', 'بتحسين', 'حسن', 'تحسين', 'عالج', 'معالجه', 'راجع', 'مراجعه', 'تحقق', 'استكمل', 'بند', 'البند']);
  const tokens = s => norm(s).split(' ').filter(w => w.length > 1 && !STOP.has(w)).map(w => w.replace(/^(وال|بال|كال|فال|لل|ال)/, ''));
  const quoted = s => { const m = String(s || '').match(/«([^»]+)»/); return m ? norm(m[1]) : ''; };
  function similar(a, b){
    const qa = quoted(a), qb = quoted(b); if (qa && qb) return qa === qb;
    const A = new Set(tokens(a)), B = new Set(tokens(b)); if (!A.size || !B.size) return norm(a) === norm(b);
    let i = 0; A.forEach(x => { if (B.has(x)) i++; }); return i / (A.size + B.size - i) >= 0.6;
  }
  // Merge actions from all modules: similar lines become one, keeping the highest severity and every source tab.
  // Input [{t, e?, severity 1-5, tab?, src?}] → sorted by severity (desc), then first appearance.
  function mergeActions(list){
    const out = [];
    (list || []).forEach((a, i) => { if (!a || !String(a.t || '').trim()) return;
      const sev = clamp5(a.severity), hit = out.find(o => similar(o.t, a.t));
      if (hit){ if (sev > hit.severity){ hit.severity = sev; } if (a.tab && !hit.tabs.includes(a.tab)) hit.tabs.push(a.tab); if (a.src && !hit.srcs.includes(a.src)) hit.srcs.push(a.src); if (a.e && !hit.e) hit.e = a.e; return; }
      out.push({ t: String(a.t).trim(), e: a.e || '', severity: sev, tabs: a.tab ? [a.tab] : [], srcs: a.src ? [a.src] : [], order: i }); });
    return out.sort((x, y) => y.severity - x.severity || x.order - y.order);
  }
  // Top n items by a numeric key (desc), de-duplicated by text.
  function topN(list, key, n){ const seen = new Set(), r = [];
    (list || []).filter(x => x && x.t).slice().sort((a, b) => (b[key] || 0) - (a[key] || 0)).forEach(x => { const k = norm(x.t); if (!seen.has(k) && r.length < n){ seen.add(k); r.push(x); } }); return r; }
  function complianceSummary(rows){ const c = { pass: 0, warn: 0, fail: 0, na: 0 }; (rows || []).forEach(r => { if (c[r.status] != null) c[r.status]++; }); c.total = c.pass + c.warn + c.fail; return c; }
  function plainGrade(card){ if (!card || card.overall == null || !isFinite(card.overall)) return null; const g = card.grade || 'E'; return { g, score: Math.round(card.overall), label: card.gradeLabel || '', text: GRADE_PLAIN[g] || '' }; }

  /* ================= gathering (browser) ================= */
  const api = () => (typeof MB !== 'undefined' && MB.api) || {};
  const safe = fn => { try { const r = fn(); return r === undefined ? null : r; } catch (e) { console.error('overview', e); return null; } };
  const has = id => typeof TABS !== 'undefined' && TABS.some(t => t[0] === id);
  const pick = (...ids) => ids.find(has) || '';
  // One expert switch for the whole app: follow the shell's mode when it exists.
  const shellExpert = () => !!(typeof MB !== 'undefined' && MB.api && MB.api.shell && MB.api.shell.mode && MB.api.shell.mode() === 'expert');
  let expert = false, aiText = '', aiBusy = false, cache = { key: null, m: null }, pend = false;

  function gather(){
    const mode = S.mode || 'table', a = api(), m = { mode, sections: [], acts: [] };
    const tab = { t: (tt, dd, cc) => mode === 'doc' ? dd : mode === 'corpus' ? cc : tt };
    if (mode === 'corpus'){
      const cur = a.corpus && safe(() => a.corpus.current()); m.name = 'مجموعة ملفات'; m.sample = !!(cur && cur.sample);
      m.count = cur && cur.items ? cur.items.length : 0;
      m.card = cur && a.score && a.score.corpus ? safe(() => a.score.corpus(cur.cards || [])) : null;
      // the corpus already ran the cross-file integrity scan on these items (C.dup.integrity); reuse it instead of a second scan
      const ig = cur && cur.dup && cur.dup.integrity ? cur.dup.integrity : cur && a.integrity && a.integrity.corpus ? safe(() => a.integrity.corpus(cur.items || [])) : null; m.flags = ig && ig.flags || []; m.checks = ig && ig.checks || [];
      m.insights = null;
    } else {
      const doc = mode === 'doc', snap = doc ? { D, DA } : { S, A };
      m.name = doc ? (D && D.name) || '' : S.title || S.name || ''; m.sample = doc ? !!(D && D.sample) : !!S.sample; m.count = doc ? (DA && DA.words) || null : S.n;
      m.card = a.score && a.score[doc ? 'doc' : 'table'] ? safe(() => a.score[doc ? 'doc' : 'table'](snap)) : null;
      const ig = a.integrity && a.integrity[doc ? 'doc' : 'table'] ? safe(() => a.integrity[doc ? 'doc' : 'table'](snap)) : null; m.flags = ig && ig.flags || []; m.checks = ig && ig.checks || [];
      m.insights = doc ? DA && DA.ins : A && A.ins;
      if (!doc && a.weights && a.weights.current){ const w = safe(() => a.weights.current()); if (w && w.items && w.items.length) m.weights = w; }
      m.compCore = doc ? (DA ? { pass: DA.pass, total: DA.total } : null) : (A && A.comp ? { pass: A.comp.pass, total: A.comp.total } : null);
    }
    if (a.audit && a.audit.current){ const au = safe(() => a.audit.current()); if (au && au.items && au.items.length) m.audit = au; }
    const c = m.card || {}, I = m.insights || {};
    // strengths and weaknesses: the scorecard first (it carries degrees), then the rule-based insights at a middle degree
    m.strengths = topN([].concat((c.strengths || []).map(x => ({ t: x.t, e: x.e, degree: clamp5(x.degree), tab: tab.t('score', 'dscore', 'cfind') })),
      (I.st || []).map(x => ({ t: x.t, e: x.e, degree: 3, tab: tab.t('ins', 'dins', '') }))), 'degree', 5);
    m.weaknesses = topN([].concat((c.weaknesses || []).map(x => ({ t: x.t, e: x.e, severity: clamp5(x.severity), tab: tab.t('score', 'dscore', 'cfind') })),
      (I.wk || []).map(x => ({ t: x.t, e: x.e, severity: 3, tab: tab.t('ins', 'dins', '') })), (I.df || []).map(x => ({ t: x.t, e: x.e, severity: 3, tab: tab.t('ins', 'dins', '') }))), 'severity', 5);
    m.gaps = topN((c.gaps || []).map(x => ({ t: x.t, e: x.e, severity: clamp5(x.severity) })), 'severity', 5);
    m.flags = topN((m.flags || []).concat(c.manipulation || []).map(x => ({ t: x.t, e: x.e, severity: clamp5(x.severity), category: x.category, standard: x.standard })), 'severity', 6);
    m.comp = complianceSummary(c.compliance); m.compFails = (c.compliance || []).filter(x => x.status === 'fail').slice(0, 5);
    m.grade = plainGrade(m.card);
    // action plan, merged across modules
    const L = m.acts, it = tab.t('integrity', 'dintegrity', 'cdup'), sc = tab.t('score', 'dscore', 'cfind');
    (I.ac || []).forEach((x, i) => L.push({ t: x.t, e: x.e, severity: i < 3 ? 4 : 3, tab: tab.t('ins', 'dins', ''), src: 'التقييم والتوصيات' }));
    (m.flags || []).filter(x => x.severity >= 3).forEach(x => L.push({ t: 'تحقّق من: ' + x.t, e: x.e, severity: x.severity, tab: it, src: 'النزاهة' }));
    (c.weaknesses || []).filter(x => x.severity >= 3).forEach(x => L.push({ t: 'حسّن: ' + x.t, e: x.e, severity: x.severity, tab: sc, src: 'الدرجات' }));
    (c.gaps || []).filter(x => x.severity >= 3).forEach(x => L.push({ t: 'استكمل ما ينقص: ' + x.t, e: x.e, severity: x.severity, tab: sc, src: 'الدرجات' }));
    m.compFails.forEach(x => L.push({ t: 'عالج بند الامتثال: ' + x.t, e: [x.standard, x.clause].filter(Boolean).join(' · '), severity: 4, tab: tab.t('comp', 'dcomp', 'ccompliance'), src: 'الامتثال' }));
    if (m.weights) m.weights.items.slice().sort((x, y) => (y.risk || 0) - (x.risk || 0)).slice(0, 3).filter(x => (x.risk || 0) > 0)
      .forEach(x => L.push({ t: `ابدأ بتحسين «${x.name}»`, e: `أهمية ${x.importance}، خطورة ${x.severity}، أداء ${Math.round(x.performance)} من 100`, severity: clamp5(x.severity || 3), tab: 'weights', src: 'الأوزان' }));
    if (m.audit) (m.audit.findings || []).slice(0, 5).forEach(x => L.push({ t: (x.status === 'n' ? 'عالج عدم المطابقة: ' : 'استكمل المطابقة الجزئية: ') + x.req, e: x.ref || '', severity: clamp5(x.sev), tab: tab.t('audit-t', 'audit', 'audit-c'), src: 'قائمة الفحص' }));
    m.plan = mergeActions(L).map(x => Object.assign(x, { tab: x.tabs.find(has) || '' }));
    return m;
  }
  function model(){
    const key = S.mode === 'corpus' ? S.corpus : S.mode === 'doc' ? (typeof DA !== 'undefined' ? DA : null) : A;
    const sig = S.mode === 'corpus' && S.corpus ? (S.corpus.items || []).length + ':' + (S.corpus.cards || []).length + ':' + (S.corpus.items || []).filter(x => x.status === 'done' || x.card).length : '';
    if (cache.key === key && cache.mode === S.mode && cache.sig === sig && cache.m) return cache.m;
    cache = { key, mode: S.mode, sig, m: gather() }; return cache.m;
  }

  /* ================= view ================= */
  const CSS = `<style>
  .ov-hero{display:grid;grid-template-columns:auto 1fr;gap:16px;align-items:center}
  .ov-grade{width:84px;height:84px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;border:4px solid var(--accent);font-family:var(--display)}
  .ov-grade b{font-size:1.8rem;line-height:1} .ov-grade span{font-size:.8rem;font-family:var(--mono)}
  .ov-list{margin:0;padding-inline-start:22px;display:flex;flex-direction:column;gap:8px}
  .ov-list li{overflow-wrap:anywhere}
  .ov-lv{display:inline-block;font-size:.78rem;padding:0 8px;border-radius:99px;border:1px solid var(--line);white-space:nowrap;margin-inline-start:6px}
  .ov-lv.s4,.ov-lv.s5{border-color:var(--crit);color:var(--crit)} .ov-lv.d4,.ov-lv.d5{border-color:var(--good);color:var(--good-ink)}
  .ov-go{border:0;background:none;color:var(--accent);padding:8px 4px;min-height:40px;text-decoration:underline;cursor:pointer}
  .ov-choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:10px}
  .ov-choices button{min-height:56px;text-align:start;display:flex;flex-direction:column;gap:2px;padding:12px 14px;font-size:1rem}
  .ov-choices button small{color:var(--muted);font-weight:400;font-size:.8rem}
  .ov-bar .row button,.ov-bar label{min-height:44px}
  .ov-bar label{display:inline-flex;align-items:center;gap:8px;cursor:pointer}
  .ov-bar input[type=checkbox]{width:22px;height:22px}
  .ov-exp{border-top:1px dashed var(--line);padding-top:8px}
  @media (max-width:420px){ .ov-hero{grid-template-columns:1fr;justify-items:start} .sheet{padding:14px} }
  </style>`;
  const lv = (n, kind) => `<span class="ov-lv ${kind}${n}">${kind === 'd' ? 'قوة' : 'خطورة'} ${n} من 5 · ${(kind === 'd' ? DEG_L : SEV_L)[n - 1]}</span>`;
  const goBtn = id => id && has(id) ? ` <button class="ov-go" type="button" data-overview-go="${E(id)}">التفاصيل</button>` : '';
  const ev = x => (expert = expert || shellExpert()) && x.e ? `<br><span class="small muted">${E(x.e)}</span>` : '';
  function guided(){ const mode = S.mode || 'table';
    const ch = [['table', 'استبانة أو جدول', 'Excel أو CSV أو تصدير منصة استبيانات'], ['doc', 'مستند', 'Word أو PDF أو PowerPoint أو نص'], ['folder', 'عدة ملفات أو مجلد', 'تحليل كل ملف ثم نتائج مجمّعة'],
      ['image', 'صورة', 'جودة الصورة وبياناتها ونصها'], ['web', 'صفحة ويب محفوظة', 'ملف HTML محفوظ من المتصفح'], ['check', 'قائمة فحص', 'تدقيق بنود ومتطلبات'], ['survey', 'إنشاء استبانة', 'تصميم أسئلة وجمع إجابات']];
    return `<div class="sheet" id="overview-start"><header><h2>ماذا تريد أن تحلل؟</h2><span class="muted small">اختر نوع ملفك. كل التحليل يجري على جهازك ولا يُرسل شيء.</span></header>
      <div class="ov-choices">${ch.map(([k, t, s]) => `<button type="button" id="overview-pick-${k}" data-overview-pick="${k}"><b>${t}</b><small>${s}</small></button>`).join('')}</div>
      <p class="muted small">ما تراه أدناه نتائج ${mode === 'doc' ? 'مستند تجريبي' : mode === 'corpus' ? 'ملفات تجريبية' : 'بيانات تجريبية'} للتوضيح فقط.</p></div>`; }
  function body(m, forFile){
    const g = m.grade, out = [];
    out.push(`<div class="sheet"><div class="ov-hero">${g ? `<div class="ov-grade" aria-label="التقدير"><b>${E(g.g)}</b><span>${g.score}/100</span></div>` : '<div class="ov-grade"><b>—</b></div>'}
      <div><h2>${g ? `التقدير العام: ${E(g.label)}` : 'لا يتوفر تقدير عام'}</h2><p>${g ? E(g.text) : 'وحدة الدرجات غير متاحة في هذه النسخة، فنعرض الاستنتاجات المتاحة فقط.'}</p>
      <p class="muted small">${E(m.name)}${m.count ? ` · <span class="num">${E(m.count)}</span> ${m.mode === 'doc' ? 'كلمة' : m.mode === 'corpus' ? 'ملف' : 'صف'}` : ''}${m.sample ? ' · بيانات تجريبية' : ''}</p></div></div>
      ${expert && m.card && m.card.dims ? `<div class="ov-exp"><h3>الأبعاد وصيغها</h3><div class="scroll"><table><thead><tr><th>البعد</th><th class="n">الدرجة</th><th class="n">الوزن</th><th>الصيغة</th><th>المرجع</th></tr></thead><tbody>${m.card.dims.map(d => `<tr><td>${E(d.name)}</td><td class="n">${d.score == null ? '—' : Math.round(d.score)}</td><td class="n">${E(d.weight)}</td><td class="small">${E(d.method)}</td><td class="small">${E(d.standard)}</td></tr>`).join('')}</tbody></table></div><p class="small muted">الدرجة العامة متوسط مرجّح لأبعاد لها قيمة؛ البعد بلا قيمة يُعدّ فجوة ولا يدخل المتوسط.</p></div>` : ''}</div>`);
    const li = (arr, kind, empty) => arr.length ? `<ol class="ov-list">${arr.map(x => `<li><b>${E(x.t)}</b>${lv(kind === 'd' ? x.degree : x.severity, kind)}${forFile ? '' : goBtn(x.tab)}${ev(x)}</li>`).join('')}</ol>` : `<p class="muted">${empty}</p>`;
    out.push(`<div class="grid2"><div class="sheet"><h2>أبرز نقاط القوة</h2>${li(m.strengths, 'd', 'لم يُرصد ما يبلغ عتبة القوة.')}</div><div class="sheet"><h2>أبرز نقاط الضعف</h2>${li(m.weaknesses, 's', 'لم يُرصد ما يبلغ عتبة الضعف.')}</div></div>`);
    out.push(`<div class="sheet" id="overview-plan"><header><h2>خطة العمل</h2><span class="muted small">مدموجة من كل الأقسام بلا تكرار، الأهم أولاً</span></header>${m.plan.length ? `<ol class="ov-list">${m.plan.map(x => `<li><b>${E(x.t)}</b>${lv(x.severity, 's')}${forFile ? '' : goBtn(x.tab)}${expert ? `<br><span class="small muted">${E([x.e, 'المصدر: ' + x.srcs.join('، ')].filter(Boolean).join(' · '))}</span>` : ''}</li>`).join('')}</ol>` : '<p class="muted">لا إجراءات مقترحة آلياً.</p>'}</div>`);
    const side = [];
    side.push(`<div class="sheet"><h2>ما ينقص التحليل</h2>${li(m.gaps, 's', 'لا فجوات مرصودة.')}</div>`);
    side.push(`<div class="sheet"><header><h2>علامات تلاعب أو خلل</h2>${forFile ? '' : goBtn(m.mode === 'doc' ? 'dintegrity' : m.mode === 'corpus' ? 'cdup' : 'integrity')}</header>${m.flags.length ? li(m.flags, 's', '') : '<p>لم تُرصد علامات بالفحوص الآلية. هذا لا يثبت سلامة الملف.</p>'}${expert && m.checks.length ? `<p class="small muted">فحوص: ${m.checks.filter(c => c.status === 'pass').length} سليم، ${m.checks.filter(c => c.status === 'warn').length} تنبيه، ${m.checks.filter(c => c.status === 'fail').length} مخالف من ${m.checks.length}.</p>` : ''}</div>`);
    out.push(`<div class="grid2">${side.join('')}</div>`);
    const cs = m.comp, extra = [];
    extra.push(`<div class="sheet"><header><h2>الامتثال</h2>${forFile ? '' : goBtn(m.mode === 'doc' ? 'dcomp' : m.mode === 'corpus' ? 'ccompliance' : 'comp')}</header>${cs.total ? `<p>مستوفى <b class="num">${cs.pass}</b> من <b class="num">${cs.total}</b> معياراً، و<b class="num">${cs.fail}</b> غير مستوفى، و<b class="num">${cs.warn}</b> يحتاج مراجعة.</p><div class="meter"><div style="width:${Math.round(100 * cs.pass / cs.total)}%"></div></div>${m.compFails.length ? `<ul class="clean">${m.compFails.map(x => `<li>${E(x.t)}${expert ? ` <span class="small muted">${E([x.standard, x.clause].filter(Boolean).join(' · '))}</span>` : ''}</li>`).join('')}</ul>` : ''}` : m.compCore && m.compCore.total ? `<p>جاهزية الامتثال <b class="num">${m.compCore.pass}</b> من <b class="num">${m.compCore.total}</b>.</p>` : '<p class="muted">لا بيانات امتثال.</p>'}<p class="muted small">قائمة استرشادية، ليست شهادة ولا رأياً قانونياً.</p></div>`);
    if (m.weights){ const top = m.weights.items.slice().sort((a, b) => (b.risk || 0) - (a.risk || 0)).slice(0, 5);
      extra.push(`<div class="sheet"><header><h2>أعلى البنود خطراً</h2>${forFile ? '' : goBtn('weights')}</header><ol class="ov-list">${top.map(x => `<li><b>${E(x.name)}</b> <span class="muted small">${E(x.band || '')}</span>${expert ? `<br><span class="small"><span class="stat">risk = ${(+x.risk || 0).toFixed(2)}, imp = ${E(x.importance)}, sev = ${E(x.severity)}, perf = ${Math.round(x.performance)}</span></span>` : ''}</li>`).join('')}</ol>${expert && m.weights.index && m.weights.index.value != null ? `<p class="small"><span class="stat">index = ${(+m.weights.index.value).toFixed(1)}${m.weights.index.lo != null ? `, 95% CI ${(+m.weights.index.lo).toFixed(1)}–${(+m.weights.index.hi).toFixed(1)}` : ''}</span></p>` : ''}</div>`); }
    if (m.audit){ const au = m.audit; extra.push(`<div class="sheet"><header><h2>قائمة الفحص</h2>${forFile ? '' : goBtn(m.mode === 'doc' ? 'audit' : m.mode === 'corpus' ? 'audit-c' : 'audit-t')}</header><p>«${E(au.name)}»: نسبة الامتثال <b class="num">${au.rate == null || !isFinite(au.rate) ? '—' : Math.round(100 * au.rate) + '%'}</b>${au.grade ? ` (التقدير ${E(au.grade)})` : ''}، و<b class="num">${(au.findings || []).length}</b> ملاحظة مفتوحة${au.critFails ? `، منها <b class="num">${E(au.critFails)}</b> حرجة` : ''}.</p></div>`); }
    out.push(`<div class="grid2">${extra.join('')}</div>`);
    if (aiText) out.push(`<div class="sheet"><h2>ملخص بالذكاء الاصطناعي</h2><p>${E(aiText)}</p><p class="muted small">نص مولّد آلياً قد يخطئ؛ راجعه مقابل الأرقام أعلاه.</p></div>`);
    return out.join('');
  }
  function bar(){ const a = api(), ai = a.ai && typeof a.ai.summarize === 'function' && (typeof a.ai.ready !== 'function' || safe(() => a.ai.ready()));
    return `<div class="sheet noprint ov-bar"><div class="row"><label for="overview-expert"><input type="checkbox" id="overview-expert" ${expert ? 'checked' : ''}> وضع الخبير</label>
      <button type="button" id="overview-html" class="primary">نزّل التقرير الكامل (HTML)</button><button type="button" id="overview-docx">نزّل التقرير (Word)</button>
      ${ai ? `<button type="button" id="overview-ai" ${aiBusy ? 'disabled' : ''}>${aiBusy ? 'جارٍ التلخيص…' : 'ملخص بالذكاء الاصطناعي (اختياري)'}</button>` : ''}</div>
      <p class="muted small">يجمع هذا التقرير نتائج الأقسام الأخرى كما هي، ويدمج توصياتها المتشابهة. لا يضيف حكماً جديداً، ودقته من دقة كل قسم. ${expert ? 'وضع الخبير يعرض الأدلة والصيغ والمصادر.' : 'فعّل وضع الخبير لرؤية الأدلة والصيغ.'}</p></div>`; }
  function view(){
    const big = S.mode === 'table' && S.n > 20000 && !(cache.key === A && cache.m);
    if (big){ if (!pend){ pend = true; if (typeof busy === 'function') busy('جارٍ تجميع التقرير الشامل…'); (typeof MB !== 'undefined' && MB.afterBackground || setTimeout)(() => { try { model(); } catch (e) { console.error(e); } pend = false; if (typeof busy === 'function') busy(null); if (typeof render === 'function') render(); }, 30); }
      return CSS + '<div class="sheet"><p id="overview-wait">جارٍ تجميع النتائج من الأقسام على جدول كبير…</p></div>'; }
    const m = model(), sample = m.sample;
    return CSS + (sample ? guided() : '') + bar() + body(m, false);
  }

  /* ================= downloads ================= */
  function plainLines(m){ const L = [], g = m.grade;
    L.push(['h1', 'التقرير الشامل — ' + (m.name || '')]); L.push(['p', 'تاريخ: ' + new Date().toISOString().slice(0, 10) + (m.sample ? ' · بيانات تجريبية' : '')]);
    L.push(['h2', 'التقدير العام']); L.push(['p', g ? `${g.label} (${g.g}) — ${g.score} من 100. ${g.text}` : 'لا يتوفر تقدير عام.']);
    const sec = (t, arr, f) => { L.push(['h2', t]); if (!arr.length) L.push(['p', 'لا شيء مرصود.']); arr.forEach((x, i) => L.push(['li', `${i + 1}. ${f(x)}`])); };
    sec('أبرز نقاط القوة', m.strengths, x => `${x.t} (قوة ${x.degree}/5)`); sec('أبرز نقاط الضعف', m.weaknesses, x => `${x.t} (خطورة ${x.severity}/5)`);
    sec('خطة العمل', m.plan, x => `${x.t} (خطورة ${x.severity}/5)${x.e ? ' — ' + x.e : ''}`); sec('ما ينقص التحليل', m.gaps, x => `${x.t} (خطورة ${x.severity}/5)`);
    sec('علامات تلاعب أو خلل', m.flags, x => `${x.t} (خطورة ${x.severity}/5)`);
    L.push(['h2', 'الامتثال']); L.push(['p', m.comp.total ? `مستوفى ${m.comp.pass} من ${m.comp.total}، غير مستوفى ${m.comp.fail}، يحتاج مراجعة ${m.comp.warn}. قائمة استرشادية، ليست شهادة.` : 'لا بيانات امتثال.']);
    if (aiText){ L.push(['h2', 'ملخص بالذكاء الاصطناعي (مولّد آلياً)']); L.push(['p', aiText]); }
    L.push(['p', 'أُعدّ آلياً بمستبين على جهاز المستخدم. يجمع نتائج الأقسام ولا يحكم على صحة المحتوى.']); return L; }
  function htmlFile(){ const keep = expert; expert = true; let b; try { b = body(model(), true); } finally { expert = keep; }
    const st = (document.getElementById('app-style') || {}).textContent || '';
    return '<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>التقرير الشامل</title><style>' + st + '</style></head><body><div class="wrap" dir="rtl">'
      + CSS + `<div class="sheet"><h1>التقرير الشامل</h1><p class="muted small">${E(new Date().toISOString().slice(0, 10))} · أُعدّ آلياً على جهاز المستخدم دون إنترنت</p></div>` + b + '</div></body></html>'; }
  async function docxFile(){
    if (typeof busy === 'function') busy('جارٍ إعداد ملف Word…');
    try { await MB.lib('docx'); const d = window.docx, H = { h1: d.HeadingLevel.HEADING_1, h2: d.HeadingLevel.HEADING_2 };
      const kids = plainLines(model()).map(([k, t]) => new d.Paragraph({ bidirectional: true, heading: H[k], alignment: d.AlignmentType.RIGHT, children: [new d.TextRun({ text: t, rightToLeft: true, font: 'Arial' })] }));
      const blob = await d.Packer.toBlob(new d.Document({ sections: [{ children: kids }] }));
      await saveFile('mostabeen-overview.docx', blob, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    } catch (e) { console.error(e); toast('تعذّر إنشاء ملف Word'); } finally { if (typeof busy === 'function') busy(null); if (typeof render === 'function') render(); }
  }
  async function askAI(){ const a = api(); if (!a.ai || aiBusy) return; aiBusy = true; MB.render();
    try { const m = model(), txt = plainLines(m).map(x => x[1]).join('\n'); const r = await a.ai.summarize(txt, { purpose: 'overview' }); aiText = typeof r === 'string' ? r : r && r.text ? String(r.text) : ''; }
    catch (e) { console.error(e); toast('تعذّر الحصول على الملخص'); } aiBusy = false; MB.render(); }

  /* ================= events ================= */
  function pickInput(k){
    const fileEl = document.getElementById('file'), folderEl = document.getElementById('folder'), mode = S.mode || 'table';
    if (k === 'folder'){ if (folderEl) folderEl.click(); return; }
    if (k === 'check'){ const id = pick(mode === 'doc' ? 'audit' : mode === 'corpus' ? 'audit-c' : 'audit-t'); if (id) MB.goTab(id); else toast('قوائم الفحص غير متاحة في هذه النسخة'); return; }
    if (k === 'survey'){ const id = pick('collect', 'qgen', 'qgenc'); if (id) MB.goTab(id); else toast('إنشاء الاستبانات غير متاح في هذه النسخة'); return; }
    if (fileEl){ const acc = { table: '.csv,.tsv,.txt,.json,.xlsx,.xls,.ods', doc: '.docx,.pptx,.pdf,.txt,.md,.html,.htm', image: 'image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff', web: '.html,.htm' }[k];
      const old = fileEl.getAttribute('accept'); if (acc) fileEl.setAttribute('accept', acc); fileEl.click(); setTimeout(() => { if (old != null) fileEl.setAttribute('accept', old); }, 0); }
  }
  function click(t){ const id = t.id || '';
    if (t.dataset && t.dataset.overviewGo){ MB.goTab(t.dataset.overviewGo); const tb = document.getElementById('tab-' + t.dataset.overviewGo); if (tb) tb.focus(); return true; }
    if (t.dataset && t.dataset.overviewPick){ pickInput(t.dataset.overviewPick); return true; }
    if (id === 'overview-html'){ saveFile('mostabeen-overview.html', htmlFile(), 'text/html'); return true; }
    if (id === 'overview-docx'){ docxFile(); return true; }
    if (id === 'overview-ai'){ askAI(); return true; }
  }
  function change(t){ if (t.id === 'overview-expert'){ expert = t.checked; MB.render(); return true; } }
  const reset = () => { cache = { key: null, m: null }; aiText = ''; };
  if (typeof addModule === 'function'){
    const common = { label: 'التقرير الشامل', render: view, click, change, onAnalyze: reset, onAnalyzeDoc: reset };
    addModule(Object.assign({ id: 'overview-t', mode: 'table', after: 'sum' }, common));
    addModule(Object.assign({ id: 'overview-d', mode: 'doc', after: 'dsum' }, common));
    addModule(Object.assign({ id: 'overview-c', mode: 'corpus' }, common));
  }
  if (typeof MB !== 'undefined' && MB.api) MB.api.overview = { model: () => model(), html: () => htmlFile(), lines: () => plainLines(model()) };
  if (typeof module !== 'undefined' && module.exports) module.exports = { norm, tokens, similar, mergeActions, topN, complianceSummary, plainGrade };
})();
