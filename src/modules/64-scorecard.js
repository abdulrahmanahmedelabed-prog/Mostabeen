// بطاقة الدرجات والمعايير: a transparent 0-100 scorecard for tables/surveys, documents, images, web pages and corpora.
// Every dimension carries its formula (method), the standard it is inspired by, and the evidence used. Heuristic, never a certification.
// Publishes MB.api.score = { table, doc, image, web, corpus, render } following the Card contract in src/modules/README.md.
(function(){
  /* ================= shared helpers (pure) ================= */
  const E = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const fx = (x, d = 1) => (x == null || !isFinite(x)) ? '—' : (+x).toFixed(d);
  const pcs = x => fx(100 * x, 1) + '%';
  const clamp = (x, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));
  // Piecewise-linear interpolation through points [[x,y],...] (x ascending), clamped at both ends.
  function pw(x, pts){
    if (x == null || !isFinite(x)) return null;
    if (x <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]){ const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
    return pts[pts.length - 1][1];
  }
  const STW = s => ({ pass: 'مستوفى', ok: 'مستوفى', warn: 'يحتاج مراجعة', fail: 'غير مستوفى', na: 'لا ينطبق' }[s] || s);
  const fmtPts = pts => pts.map(p => `${p[0]}→${p[1]}`).join('، ');

  const GRADES = [['A', 85, 'ممتاز'], ['B', 70, 'جيد'], ['C', 55, 'مقبول'], ['D', 40, 'ضعيف'], ['E', -Infinity, 'حرج']];
  function grade(s){ for (const [g, min, l] of GRADES) if (s >= min) return { grade: g, gradeLabel: l }; return { grade: 'E', gradeLabel: 'حرج' }; }
  const DEG_L = ['ضعيف جداً', 'ضعيف', 'متوسط', 'قوي', 'قوي جداً'];
  const SEV_L = ['طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'];   // same 1-5 labels as integrity, weights and audit
  const THR = 70;   // a dimension is a strength at or above this, a weakness below it
  // Strength degree 1-5: how far the score exceeds the threshold, in fifths of the remaining headroom.
  function degree(score, thr = THR){ if (score == null || score < thr) return 0; return Math.max(1, Math.min(5, 1 + Math.floor(5 * (score - thr) / (100 - thr)))); }
  // Weakness severity 1-5: how far below the threshold (fifths of the threshold), plus the dimension's criticality (0-2).
  function severity(score, crit = 0, thr = THR){ if (score == null || score >= thr) return 0; return Math.max(1, Math.min(5, 1 + Math.floor(5 * (thr - score) / thr) + crit)); }
  // Gap severity when a dimension cannot be measured: 2, raised by criticality.
  const gapSeverity = crit => Math.min(5, 2 + 2 * crit);
  const statusOf = s => s == null ? 'na' : s >= THR ? 'pass' : s >= 40 ? 'warn' : 'fail';
  // Applicable-check score: pass = 1, warn = 0.5, fail = 0, na excluded.
  function checksScore(checks){ const a = (checks || []).filter(c => c && c.status !== 'na'); if (!a.length) return null; return 100 * a.reduce((s, c) => s + (c.status === 'pass' || c.status === 'ok' ? 1 : c.status === 'warn' ? .5 : 0), 0) / a.length; }
  // Integrity penalty from flags: each flag costs 2.5 × severity², total capped at 100.
  const flagPenalty = flags => Math.min(100, (flags || []).reduce((s, x) => s + 2.5 * (x.severity || 1) ** 2, 0));
  function hash(s){ let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
  const moe = (n, N) => { if (!n) return null; let m = 1.96 * Math.sqrt(.25 / n); if (N && N >= n && N > 1) m *= Math.sqrt((N - n) / (N - 1)); return m; };
  const api = k => (typeof MB !== 'undefined' && MB && MB.api && MB.api[k]) || null;
  function integ(kind, arg){ const I = api('integrity'); if (!I || typeof I[kind] !== 'function') return null; try { const r = I[kind](arg); return r && Array.isArray(r.flags) ? r : null; } catch (e) { console.error('integrity', e); return null; } }

  function dim(id, name, score, weight, standard, method, evidence, crit = 0){
    return { id, name, score: score == null ? null : Math.round(clamp(score) * 10) / 10, weight, standard, method, evidence: evidence.filter(Boolean), crit };
  }

  // Assemble a Card from dimensions, caps, extra gaps/weaknesses and compliance rows.
  function build(kind, name, dims, o = {}){
    const av = dims.filter(d => d.score != null), wsum = av.reduce((s, d) => s + d.weight, 0);
    const uncapped = wsum ? av.reduce((s, d) => s + d.weight * d.score, 0) / wsum : 0;
    const caps = (o.caps || []).filter(c => c.when).map(c => ({ max: c.max, t: c.t, e: c.e }));
    let overall = uncapped; const applied = [];
    caps.forEach(c => { if (overall > c.max){ applied.push(c); } overall = Math.min(overall, c.max); });
    overall = Math.round(overall * 10) / 10;
    const strengths = [], weaknesses = [], gaps = [];
    dims.forEach(d => {
      if (d.score == null){ gaps.push({ t: `تعذّر قياس «${d.name}»`, e: d.evidence.join(' · ') || 'لا تتوفر بيانات كافية لهذا البعد.', severity: gapSeverity(d.crit), dim: d.id }); return; }
      const g = degree(d.score), v = severity(d.score, d.crit);
      if (g) strengths.push({ t: `${d.name}: ${fx(d.score, 0)} من 100`, e: d.evidence.slice(0, 2).join(' · '), degree: g, dim: d.id });
      else weaknesses.push({ t: `${d.name}: ${fx(d.score, 0)} من 100`, e: d.evidence.slice(0, 3).join(' · '), severity: v, dim: d.id });
    });
    (o.weak || []).forEach(w => weaknesses.push(w)); (o.gaps || []).forEach(g => gaps.push(g));
    strengths.sort((a, b) => b.degree - a.degree); weaknesses.sort((a, b) => b.severity - a.severity); gaps.sort((a, b) => b.severity - a.severity);
    const gr = grade(overall), cov = dims.length ? av.length / dims.length : 0;
    const summary = [`الدرجة الإجمالية ${fx(overall, 0)} من 100 (${gr.grade} · ${gr.gradeLabel})، متوسط مرجّح لـ ${av.length} من ${dims.length} أبعاد قابلة للقياس.`];
    applied.forEach(c => summary.push(`سُقّفت الدرجة عند ${c.max} (كانت ${fx(uncapped, 0)}) لأن: ${c.t}.`));
    if (strengths.length) summary.push(`أقوى بعد: ${strengths[0].t}.`);
    if (weaknesses.length) summary.push(`أخطر ضعف: ${weaknesses[0].t} (خطورة ${weaknesses[0].severity}/5).`);
    if (gaps.length) summary.push(`${gaps.length} فجوة لم يمكن قياسها أو توثيقها.`);
    if (cov < .75) summary.push('تغطية القياس محدودة، فالدرجة أقل يقيناً.');
    return { kind, name: String(name || ''), overall, grade: gr.grade, gradeLabel: gr.gradeLabel, uncapped: Math.round(uncapped * 10) / 10, caps: applied, capsChecked: caps,
      dims, strengths, weaknesses, gaps, manipulation: o.flags || [], compliance: o.compliance || [], summary, size: o.size || 1, fp: o.fp || '', coverage: cov };
  }
  // Compliance rows derived from dimensions. Heuristic rows say 'مستوحى من'.
  const compRow = (standard, clause, t, d, extra) => ({ standard, clause, t, status: statusOf(d && d.score), e: `مستوحى من ${standard} (${clause})، وليس تدقيقاً معتمداً. ${d ? (d.score == null ? 'لم يُقَس.' : `درجة البعد ${fx(d.score, 0)}.`) : ''}${extra ? ' ' + extra : ''}` });

  /* ================= tables / surveys ================= */
  // Finds a planned/approved column and an actual/spent column and compares them row by row.
  const PLAN_RX = /(?:معتمد|المعتمد|مخطط|المخطط|الموازنة|الميزانية|المستهدف|مستهدف|التقديري|المقدر|المقدّر|budget|planned|plan|target|approved|estimate)/i;
  const ACT_RX = /(?:فعلي|الفعلي|مصروف|المصروف|المنصرف|المنفذ|المنفّذ|المحقق|المحقّق|المستهلك|المتحقق|actual|spent|achieved|expenditure)/i;
  // Two kinds: a budget (approved vs spent: overspending is bad, underspending is worth a question)
  // and targets (target vs achieved: falling short is bad, beating it is good; for time, cost, complaints… lower is better).
  const BUDGET_RX = /(?:معتمد|المعتمد|الموازنة|الميزانية|التقديري|المقدر|المقدّر|budget|approved|estimate)/i, SPENT_RX = /(?:مصروف|المصروف|المنصرف|المستهلك|spent|expenditure)/i;
  const LOWER_RX = /(?:زمن|مدة|المدة|تكلفة|كلفة|التكلفة|شكاو|أخطاء|اخطاء|حوادث|تأخير|تأخر|غياب|انتظار|يوم|أيام|ساعة|time|duration|cost|complaint|error|incident|delay|days|hours)/i;
  function planActual(cols, n){
    // a tiny table can type its number columns as categories: read the raw cells as numbers when every filled one is a number
    const asNum = c => { if (c.num && c.num.some(x => x != null)) return c; const r = (c.raw || []).map(v => v == null || String(v).trim() === '' ? null : Number(String(v).replace(/[,٬\s]/g, '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632)));
      return r.some(x => x != null) && r.every(x => x == null || isFinite(x)) ? Object.assign({}, c, { num: r }) : c; };
    cols = cols.map(asNum);
    const numc = cols.filter(c => c.num && c.num.some(x => x != null) && c.type !== 'scale' && c.type !== 'nps');
    const act = numc.find(c => ACT_RX.test(c.name)), plan = numc.find(c => c !== act && PLAN_RX.test(c.name) && !ACT_RX.test(c.name));
    if (!act || !plan) return null;
    const budget = SPENT_RX.test(act.name) || BUDGET_RX.test(plan.name);
    const lab = cols.find(c => !c.num || c.num.every(x => x == null)) || null, rows = [], good = []; let k = 0;
    for (let i = 0; i < n; i++){ const p = plan.num[i], a = act.num[i]; if (p == null || a == null || !p) continue; k++; const ratio = a / p;
      const label = lab ? String((lab.raw || [])[i] || 'صف ' + (i + 1)) : 'صف ' + (i + 1), dev = Math.abs(100 * (ratio - 1)), pcx = Math.round(dev);
      if (Math.abs(ratio - 1) <= .10) continue;
      if (budget){ rows.push({ i, ratio, label, bad: ratio > 1, t: ratio > 1 ? `«${label}» تجاوز المعتمد بنسبة ${pcx}%` : `«${label}» صُرف منه ${Math.round(100 * ratio)}% فقط من المعتمد` }); continue; }
      const lower = LOWER_RX.test(label), worse = lower ? ratio > 1 : ratio < 1;
      if (worse) rows.push({ i, ratio, label, bad: true, t: lower ? `«${label}» أسوأ من المستهدف بنسبة ${pcx}% (الأقل أفضل)` : `«${label}» دون المستهدف: تحقق ${Math.round(100 * ratio)}%` });
      else good.push({ i, ratio, label, t: `«${label}» تجاوز المستهدف: تحقق ${Math.round(100 * ratio)}%${lower ? ' (الأقل أفضل)' : ''}` }); }
    if (!k) return null;
    rows.sort((x, y) => Math.abs(y.ratio - 1) - Math.abs(x.ratio - 1));
    return { kind: budget ? 'budget' : 'target', plan: plan.name, actual: act.name, n: k, rows, good, score: Math.max(0, 100 - rows.reduce((t, r) => t + Math.min(25, 50 * Math.abs(r.ratio - 1) * (r.bad ? 1 : .5)), 0)) };
  }
  function table(snap){
    const S = snap.S || {}, A = snap.A || {}, n = S.n || 0, cols = S.cols || [], q = A.q || {}, cp = A.comp || {}, checks = S.checks || {};
    const use = cols.filter(c => !['id', 'pii', 'ignore'].includes(c.type)), scales = A.scales || cols.filter(c => c.type === 'scale');
    const dims = [], survey = scales.length >= 2 || cols.some(c => c.type === 'nps') || !!(checks.prob || checks.disclose);
    // completeness
    dims.push(dim('completeness', 'الاكتمال', q.cells ? 100 * (1 - q.missRate) : null, 1, 'ISO/IEC 25012 · الاكتمال',
      'الدرجة = 100 × (1 − نسبة الخلايا الفارغة في الأسئلة المغلقة)', [q.cells ? `${q.miss} خلية فارغة من ${q.cells} (${pcs(q.missRate)})` : 'لا توجد أسئلة مغلقة', n ? `${q.full} استجابة مكتملة من ${n}` : '']));
    // uniqueness
    const dupR = n ? (q.dup || 0) / n : null;
    dims.push(dim('uniqueness', 'التفرّد (عدم التكرار)', dupR == null ? null : 100 * (1 - Math.min(1, dupR / .10)), 1, 'ISO/IEC 25012 · الدقة والاتساق (التكرار)',
      'الدرجة = 100 × (1 − min(1، نسبة الصفوف المكررة ÷ 10%))', [n ? `${cnt(q.dup || 0, W_ROW)} تماماً (${pcs(dupR)})` : '']));
    // consistency
    let cells = 0, unm = 0, oor = 0, oorCells = 0;
    use.forEach(c => { const nn = c.raw ? c.raw.filter(v => v !== '').length : 0; cells += nn; unm += c.unmapped || 0;
      if (c.num && (c.type === 'scale' || c.type === 'nps')){ const lo = c.type === 'nps' ? 0 : c.lo, hi = c.type === 'nps' ? 10 : c.hi;
        for (const x of c.num){ if (x == null) continue; oorCells++; if (x < lo || x > hi || (c.type === 'scale' && x !== Math.round(x))) oor++; } } });
    const unR = cells ? unm / cells : 0, ooR = oorCells ? oor / oorCells : 0, stR = scales.length >= 5 && n ? (q.straight || 0) / n : null;
    const P1 = Math.min(50, 500 * unR), P2 = Math.min(25, 250 * ooR), P3 = stR == null ? 0 : Math.min(25, 125 * stR);
    dims.push(dim('consistency', 'الاتساق', cells ? 100 - P1 - P2 - P3 : null, 1, 'ISO/IEC 25012 · الاتساق',
      'الدرجة = 100 − min(50، 500×نسبة القيم غير المفهومة) − min(25، 250×نسبة القيم خارج المدى) − min(25، 125×نسبة الإجابة النمطية)',
      [`${unm} قيمة غير مفهومة (${pcs(unR)})`, `${oor} قيمة خارج مدى المقياس أو غير صحيحة (${pcs(ooR)})`, stR == null ? 'الإجابة النمطية لا تُقاس بأقل من 5 بنود مقياس' : `${q.straight} استجابة نمطية (${pcs(stR)})`]));
    // credibility
    const ig = integ('table', snap), sp = q.speed, spR = sp && q.dur ? sp.n / Math.max(1, q.dur.num ? q.dur.num.filter(x => x != null).length : n) : null;
    const credOK = sp || ig;
    dims.push(dim('credibility', 'المصداقية', credOK ? 100 - (spR == null ? 0 : Math.min(60, 300 * spR)) - (ig ? Math.min(40, flagPenalty(ig.flags)) : 0) : null, 1, 'ISO/IEC 25012 · المصداقية · ISO 20252 (التحقق من البيانات)',
      'الدرجة = 100 − min(60، 300×نسبة المتعجّلين) − min(40، Σ 2.5×خطورة² لإشارات السلامة)',
      [sp ? `${sp.n} متعجّل أقل من ثلث وسيط المدة (${pcs(spR)})` : 'لا يوجد عمود مدة إكمال لرصد المتعجّلين', ig ? `${cnt(ig.flags.length, W_FLAG)} من فحص السلامة` : 'وحدة فحص السلامة غير متاحة'], 1));
    // reliability
    const rel = A.rel, weakItems = rel && rel.rows ? rel.rows.filter(r => isFinite(r.rit) && r.rit < .3) : [];
    const RP = [[.5, 0], [.6, 40], [.7, 70], [.8, 85], [.9, 100]];
    dims.push(dim('reliability', 'ثبات القياس', rel ? pw(rel.alpha, RP) - Math.min(20, 5 * weakItems.length) : null, 1, 'ممارسة القياس النفسي (ألفا كرونباخ، ارتباط البند بالمجموع)',
      `الدرجة = تحويل خطي لألفا (${fmtPts(RP)}) − 5 لكل بند ارتباطه بالمجموع أقل من 0.3 (حتى 20)`,
      [rel ? `ألفا = ${fx(rel.alpha, 3)} على ${rel.k} بنود و${rel.n} استجابة` : 'لا توجد بنود مقياس كافية', weakItems.length ? `بنود ضعيفة الارتباط: ${weakItems.map(r => r.name).join('، ')}` : '', rel && rel.alpha > .95 ? 'ألفا أعلى من 0.95 قد تعني بنوداً مكررة المعنى' : '']));
    // planned vs actual (budgets, targets, schedules): only when both columns exist
    const VA = planActual(cols, n);
    if (VA) dims.push(dim('variance', VA.kind === 'budget' ? 'الالتزام بالموازنة' : 'تحقيق المستهدفات', VA.score, 1.5, 'COSO (أنشطة الرقابة والمتابعة) · ISO 21500 (ضبط التكلفة والأداء)',
      VA.kind === 'budget' ? 'الدرجة = 100 − Σ min(25، 50×|المصروف ÷ المعتمد − 1|) للصفوف التي يتجاوز انحرافها 10% (نصف الخصم لما صُرف دون المعتمد)' : 'الدرجة = 100 − Σ min(25، 50×|المحقق ÷ المستهدف − 1|) للمؤشرات الأسوأ من مستهدفها بأكثر من 10%',
      [`مقارنة «${VA.actual}» بـ «${VA.plan}» في ${VA.n} صف`, ...VA.rows.slice(0, 6).map(r => r.t), ...VA.good.slice(0, 3).map(r => r.t), VA.rows.length ? '' : 'لا انحراف سلبي يتجاوز 10%'], 1));
    // power
    const m = survey ? moe(n, S.pop) : null, MP = [[3, 100], [5, 85], [7, 70], [10, 50], [15, 25], [20, 0]];
    if (survey) dims.push(dim('power', 'القوة الإحصائية', m == null ? null : pw(100 * m, MP), 1, 'ISO 20252 · AAPOR (هامش الخطأ)',
      `هامش الخطأ = 1.96×√(0.25/n)${S.pop ? '×√((N−n)/(N−1))' : ''}؛ الدرجة تحويل خطي (${fmtPts(MP)} نقطة مئوية)`,
      [`n = ${n}`, m == null ? '' : `هامش الخطأ ±${fx(100 * m, 1)}% عند ثقة 95%`, S.pop ? `حجم المجتمع N = ${S.pop}` : 'حجم المجتمع غير محدد']));
    // disclosure
    const W = api('weighting'), weighted = !!(W && W.current && (() => { try { return W.current(); } catch (e) { return null; } })());
    if (survey) dims.push(dim('disclosure', 'الإفصاح المنهجي', 40 * !!checks.prob + 30 * !!checks.disclose + 30 * !!(weighted || checks.prob), .75, 'ISO 20252 · مبادرة الشفافية AAPOR',
      'الدرجة = 40 (نوع العينة مؤكد احتمالياً) + 30 (الإفصاح عن الأسئلة والطريقة مؤكد) + 30 (أوزان ترجيح مطبّقة أو عينة احتمالية)',
      [checks.prob ? 'العينة احتمالية مؤكدة' : 'نوع العينة غير مؤكد', checks.disclose ? 'الإفصاح المنهجي مؤكد' : 'الإفصاح المنهجي غير مؤكد', weighted ? 'أوزان ترجيح مطبّقة' : 'لا أوزان ترجيح']));
    // privacy
    const pii = cp.pii || [], tp = cp.tp || [], kan = cp.kan, kR = survey && kan && n ? kan.risk / n : 0, small = cp.small || [];
    dims.push(dim('privacy', 'الخصوصية', 100 - (pii.length ? 60 : 0) - (tp.length ? 15 : 0) - Math.min(25, 100 * kR) - Math.min(10, small.length), 1.5, 'ISO/IEC 29100 · ISO/IEC 20889 (إخفاء الهوية، k)',
      'الدرجة = 100 − 60 (أعمدة معرّفات مباشرة) − 15 (معرّفات داخل النصوص) − min(25، 100×نسبة السجلات في مجموعات k<5) − min(10، عدد الخلايا الصغيرة)',
      [pii.length ? `أعمدة معرّفات مباشرة: ${pii.map(p => p.name).join('، ')}` : 'لا أعمدة معرّفات مباشرة', tp.length ? `${tp.length} عمود نصي يحتوي بريداً أو رقماً` : '', kan ? `${kan.risk} سجل (${pcs(kR)}) في مجموعات أقل من 5، أصغرها ${kan.min}` : 'المعرّفات شبه المباشرة غير محددة', small.length ? `${small.length} خلية صغيرة (<5)` : ''], 2));
    const D_ = id => dims.find(d => d.id === id);
    const gaps = [];
    if (survey && !checks.prob) gaps.push({ t: 'نوع العينة غير مؤكد', e: 'أكّد في تبويب الامتثال إن كانت العينة احتمالية مع إطار معاينة موثّق، وإلا فلا تعمَّم النسب.', severity: 3 });
    if (survey && !S.pop) gaps.push({ t: 'حجم المجتمع غير محدد', e: 'هامش الخطأ محسوب دون تصحيح المجتمع المحدود.', severity: 1 });
    if (survey && !kan) gaps.push({ t: 'لم تُحدَّد معرّفات شبه مباشرة لفحص k', e: 'اخترها في تبويب الامتثال.', severity: 3 });
    const sevMax = ig ? Math.max(0, ...ig.flags.map(x => x.severity || 0)) : 0;
    const caps = [
      { when: pii.length > 0, max: 69, t: 'الملف يحتوي أعمدة معرّفات شخصية مباشرة', e: pii.map(p => p.name).join('، ') },
      { when: survey && kR > .1, max: 69, t: 'أكثر من 10% من السجلات قابلة لإعادة التعرّف (k<5)', e: pcs(kR) },
      { when: !!(VA && VA.rows.some(r => r.bad && Math.abs(r.ratio - 1) >= .5)), max: 69, t: 'انحراف سلبي عن المخطط بنسبة 50% أو أكثر', e: VA ? VA.rows.filter(r => r.bad && Math.abs(r.ratio - 1) >= .5).map(r => r.label).join('، ') : '' },
      { when: survey && n > 0 && n < 30, max: 54, t: 'حجم العينة أقل من 30', e: `n = ${n}` },
      { when: sevMax >= 5, max: 54, t: 'إشارة تلاعب حرجة من فحص السلامة', e: '' },
      { when: sevMax === 4, max: 69, t: 'إشارة تلاعب مرتفعة من فحص السلامة', e: '' }];
    const compliance = [
      compRow('ISO/IEC 25012', 'خصائص جودة البيانات: الاكتمال', 'اكتمال البيانات', D_('completeness')),
      compRow('ISO/IEC 25012', 'خصائص جودة البيانات: الاتساق والدقة', 'اتساق القيم وعدم تكرارها', { score: Math.min(D_('consistency').score ?? 100, D_('uniqueness').score ?? 100) }),
      compRow('ISO/IEC 25012', 'خصائص جودة البيانات: المصداقية', 'مصداقية الاستجابات', D_('credibility')),
      ...(VA ? [compRow('COSO', 'أنشطة الرقابة والمتابعة', VA.kind === 'budget' ? 'الصرف ضمن الموازنة المعتمدة' : 'تحقيق المؤشرات لمستهدفاتها', D_('variance'))] : []),
      ...(survey ? [compRow('ISO 20252:2019', 'التحقق من البيانات وتوثيق العينة والترجيح', 'الإفصاح عن العينة والترجيح', D_('disclosure')),
      compRow('مبادرة الشفافية (AAPOR)', 'عناصر الإفصاح المعياري', 'نشر الطريقة وهامش الخطأ', D_('power'), checks.disclose ? '' : 'الإفصاح غير مؤكد.')] : []),
      ...(survey ? [compRow('ISO/IEC 20889', 'تقنيات إخفاء الهوية بمعيار k', 'خطر إعادة التعرّف', kan ? { score: 100 - Math.min(100, 300 * kR) } : null)] : []),
      compRow('ISO/IEC 29100', 'مبادئ الخصوصية: تقليل البيانات', 'غياب المعرّفات المباشرة', { score: pii.length ? 0 : tp.length ? 60 : 100 })];
    const fp = hash(cols.map(c => c.name).join('|') + '#' + n + '#' + cols.map(c => (c.raw || [])[0]).join('|'));
    return build('table', S.title || S.name, dims, { caps, gaps, flags: ig ? ig.flags : [], compliance, size: n, fp });
  }

  /* ================= documents ================= */
  const CITE = /(?:المصدر|المصادر|المراجع|مرجع|وفقاً ل|وفقا ل|بحسب تقرير|حسب تقرير|according to|source:|\[\d+\]|et al\.|doi:|\(\s*[\p{L}]+[،,]?\s*\d{4}\s*\))/giu;
  const LABEL = /(تاريخ\s*(?:الإصدار|المراجعة|النفاذ|التحديث|الاعتماد)|الإصدار\s*(?:رقم\s*)?\d|النسخة\s*\d|version\s*\d|issue date|review date|revised|last updated)/i;
  function years(dates){ const ys = []; (dates || []).forEach(x => { const v = String(x.v || x); let m = v.match(/(?<!\d)(19|20)\d{2}(?!\d)/); if (m) ys.push(+m[0]); else if ((m = v.match(/(?<!\d)1[34]\d{2}(?=\s?هـ)/))) ys.push(Math.round(+m[0] * .970229 + 621.5643)); else if ((m = v.match(/\d{1,2}[-/]\d{1,2}[-/](\d{2})$/))) ys.push(2000 + +m[1]); }); return ys; }
  function numberingGaps(blocks){ let prev = null, gaps = 0; (blocks || []).forEach(b => { const t = String(b.text || '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632), m = t.match(/^\s*(\d{1,3})\s*[.)\-–]\s+/) || t.match(/^\s*(?:ال)?(?:مادة|بند|فقرة)\s*\(?(\d{1,3})\)?\s*[:.\-–)]/); if (!m) return; const k = +m[1]; if (prev != null && k > prev + 1) gaps++; prev = k; }); return gaps; }
  function levelSkips(heads){ let prev = 0, k = 0; (heads || []).forEach(h => { const l = h.level || 1; if (prev && l > prev + 1) k++; prev = l; }); return k; }
  const nfact = (DA, k) => ((DA.facts || {})[k] || []).reduce((a, y) => a + (y.n || 1), 0);

  // Arabic counted noun (same rule as arN in app.html, kept here so this module also runs alone in tests).
  const cnt = (n, f) => { n = Math.round(+n || 0); const a = Math.abs(n), m = a % 100; if (a === 2) return f[1]; return n + ' ' + (a === 1 ? f[0] : a === 0 || (m >= 3 && m <= 10) ? f[2] : m >= 11 ? (f[3] || f[0]) : f[0]); };
  const W_HEAD = ['عنوان', 'عنوانان', 'عناوين', 'عنواناً'], W_ROW = ['صف مكرر', 'صفّان مكرران', 'صفوف مكررة', 'صفاً مكرراً'], W_PARA = ['فقرة مكررة', 'فقرتان مكررتان', 'فقرات مكررة', 'فقرة مكررة'],
    W_GAP = ['فجوة في الترقيم', 'فجوتان في الترقيم', 'فجوات في الترقيم', 'فجوة في الترقيم'], W_CONF = ['تعارض', 'تعارضان', 'تعارضات', 'تعارضاً'], W_FLAG = ['إشارة', 'إشارتان', 'إشارات', 'إشارة'],
    W_OPEN = ['صلاحية أو استثناء مفتوح', 'صلاحيتان أو استثناءان مفتوحان', 'صلاحيات أو استثناءات مفتوحة', 'صلاحية أو استثناءً مفتوحاً'], W_VAGUE = ['عبارة مطاطة', 'عبارتان مطاطتان', 'عبارات مطاطة', 'عبارة مطاطة'],
    W_WEAK = ['صيغة استحباب', 'صيغتا استحباب', 'صيغ استحباب', 'صيغة استحباب'], W_SGAP = ['فجوة مذكورة في النص', 'فجوتان مذكورتان في النص', 'فجوات مذكورة في النص', 'فجوة مذكورة في النص'];
  function docDims(D, DA, now, ig){
    const dims = [], words = DA.words || 0, sents = DA.sents || [], paras = DA.paras || [], heads = DA.heads || (D.blocks || []).filter(b => b.t === 'h');
    // plain language
    const SP = [[20, 100], [25, 85], [30, 70], [40, 40], [55, 0]], PP = [[60, 100], [100, 80], [150, 55], [250, 20], [400, 0]];
    const avgS = sents.length ? words / sents.length : null, longR = sents.length ? (DA.long ? DA.long.length : sents.filter(s => s.w.length > 35).length) / sents.length : 0, avgP = paras.length ? words / paras.length : null;
    const plain = avgS == null ? null : avgP == null ? (.5 * pw(avgS, SP) + .25 * (100 - Math.min(100, 400 * longR))) / .75 : .5 * pw(avgS, SP) + .25 * (100 - Math.min(100, 400 * longR)) + .25 * pw(avgP, PP);
    dims.push(dim('plain', 'اللغة الواضحة', DA.scanned ? null : plain, 1, 'ISO 24495-1:2023 (مبادئ اللغة الواضحة: الجمل والفقرات والبنية)',
      `الدرجة = 0.5×طول الجملة (${fmtPts(SP)}) + 0.25×(100 − 400×نسبة الجمل الأطول من 35 كلمة) + 0.25×طول الفقرة (${fmtPts(PP)})`,
      [avgS == null ? 'لا جمل' : `متوسط الجملة ${fx(avgS)} كلمة`, `${pcs(longR)} من الجمل أطول من 35 كلمة`, avgP == null ? '' : `متوسط الفقرة ${fx(avgP, 0)} كلمة`, 'لا تقيس الآلة الوضوح الدلالي ولا ملاءمة الجمهور']));
    // structure
    const RP = [[300, 100], [500, 85], [800, 70], [1500, 40], [3000, 0]], ratio = words / Math.max(1, heads.length), skips = levelSkips(heads);
    let st = pw(ratio, RP); if (!heads.length) st = Math.min(st, words < 300 ? 60 : 15); st -= Math.min(24, 8 * skips);
    dims.push(dim('structure', 'البنية وسهولة التنقل', words ? st : null, 1, 'ISO 24495-1 (البنية) · WCAG 2.2 م.ن 2.4.6 و1.3.1',
      `الدرجة = تحويل خطي لعدد الكلمات لكل عنوان (${fmtPts(RP)})، بحد 15 بلا عناوين (60 للنص القصير)، − 8 لكل قفزة في مستوى العناوين (حتى 24)`,
      [`${cnt(heads.length, W_HEAD)} لـ ${words} كلمة (${fx(ratio, 0)} كلمة لكل عنوان)`, skips ? `${skips} قفزة في مستويات العناوين` : 'تسلسل مستويات العناوين سليم']));
    // evidence
    const txt = paras.map(b => b.text).join('\n'), cites = (txt.match(CITE) || []).length;
    const numCells = (D.tables || []).reduce((a, t) => a + (t.rows || []).flat().filter(c => /^\s*[\d.,%٪-]+\s*$/.test(String(c || ''))).length, 0);
    const figs = nfact(DA, 'نسب مئوية') + nfact(DA, 'مبالغ مالية') + numCells / 5, dates = nfact(DA, 'تواريخ');
    const ev = 40 * Math.min(1, figs / Math.max(1, words / 400)) + 25 * (dates > 0) + 35 * Math.min(1, cites / Math.max(1, words / 1500));
    // policies, regulations and procedures state rules, not claims: citing sources is not expected of them
    if (!(DA.sub && DA.sub.policy)) dims.push(dim('evidence', 'دعم الادعاءات بالأدلة', words ? ev : null, 1, 'ISO 24495-1 (المحتوى الموثوق) · ممارسة التوثيق العلمي',
      '40×min(1، الأرقام ÷ (الكلمات/400)) + 25 (وجود تواريخ) + 35×min(1، الإحالات ÷ (الكلمات/1500))',
      [`${fx(figs, 0)} رقم أو نسبة أو مبلغ`, `${dates} تاريخ`, `${cites} إحالة إلى مصدر`, 'وجود المصدر لا يعني صحته']));
    // currency
    const ys = years(DA.facts && DA.facts['تواريخ']).filter(y => y <= now + 1), hasLabel = LABEL.test(txt + '\n' + heads.map(h => h.text).join('\n'));
    const AP = [[1, 100], [2, 80], [3, 60], [5, 30], [8, 0]], newest = ys.length ? Math.max(...ys) : null, age = newest == null ? null : Math.max(0, now - newest);
    const cur = newest == null ? (hasLabel ? 40 : null) : .6 * pw(age, AP) + 40 * hasLabel;
    dims.push(dim('currency', 'الحداثة', cur, .75, 'ISO/IEC 25012 · الحداثة (Currentness)',
      `0.6×عمر أحدث تاريخ بالسنوات (${fmtPts(AP)}) + 40 إن ذُكر تاريخ إصدار أو مراجعة أو رقم نسخة`,
      [newest == null ? 'لا تاريخ قابل للقراءة في النص' : `أحدث سنة مذكورة ${newest} (عمرها ${age} سنة)`, hasLabel ? 'يذكر تاريخ إصدار أو مراجعة أو نسخة' : 'لا يذكر تاريخ إصدار أو مراجعة']));
    // consistency
    const ngap = numberingGaps(D.blocks), conf = ig ? ig.flags.filter(x => x.category === 'inconsistency').length : 0, dup = DA.dupP || 0;
    dims.push(dim('consistency', 'الاتساق الداخلي', words ? 100 - Math.min(40, 10 * dup) - Math.min(30, 10 * ngap) - Math.min(30, 10 * conf) : null, 1, 'ISO/IEC 25012 · الاتساق',
      '100 − min(40، 10×الفقرات المكررة) − min(30، 10×فجوات الترقيم) − min(30، 10×تعارضات الأرقام)',
      [cnt(dup, W_PARA), cnt(ngap, W_GAP), ig ? `${cnt(conf, W_CONF)} من فحص السلامة` : 'فحص تعارض الأرقام غير متاح']));
    // substance: what the text commits to (contradictions, open-ended authority, vague terms, missing elements, gaps it states)
    const S = DA.sub;
    if (S) dims.push(dim('substance', 'سلامة المضمون والضوابط', DA.scanned ? null : S.score, 1.5, 'ISO 37301 (أنظمة إدارة الامتثال) · COSO (الضوابط الرقابية) · ISO 24495-1 (الدقة)',
      '100 − min(40، 20×صلاحية مفتوحة) − min(30، 15×تعارض) − min(24، 4×عبارة مطاطة) − min(15، 5×صيغة استحباب) − min(30، 6×عنصر ناقص) − min(30، 6×فجوة مذكورة)',
      [cnt(S.nu, W_OPEN), `${cnt(S.conf.length, W_CONF)} محتمل`, cnt(S.nv, W_VAGUE), S.policy ? `${cnt(S.nw, W_WEAK)} في وثيقة تنظيمية` : '', S.missing.length ? `ناقص: ${S.missing.join('، ')}` : (S.policy ? 'العناصر الأساسية موجودة' : ''), cnt(S.gaps.length, W_SGAP), 'قواعد نصية؛ لا تغني عن مراجعة مختص']));
    // accessibility
    const imgs = D.images || [], tabs = D.tables || [], lang = (D.web && D.web.lang) || (D.meta && (D.meta.lang || D.meta.language)) || D.lang || '';
    const hdrOK = t => { const r = (t.rows || [])[0] || []; return r.length > 0 && r.every(c => String(c || '').trim() && !/^\s*[\d.,%٪-]+\s*$/.test(String(c))); };
    const acc = [
      { id: 'notscanned', t: 'نص قابل للقراءة (ليس مصوّراً)', status: DA.scanned ? 'fail' : 'pass', e: DA.scanned ? 'بلا طبقة نصية' : `${words} كلمة` },
      { id: 'headings', t: 'عناوين تنظم المحتوى (1.3.1، 2.4.6)', status: heads.length || words < 300 ? (skips ? 'warn' : 'pass') : 'fail', e: `${heads.length} عنوان` },
      { id: 'alt', t: 'نص بديل للصور (1.1.1)', status: !imgs.length ? 'na' : imgs.every(i => i.alt) ? 'pass' : imgs.some(i => i.alt) ? 'warn' : 'fail', e: imgs.length ? `${imgs.filter(i => i.alt).length} من ${imgs.length} صورة لها نص بديل` : 'لا صور مقروءة' },
      { id: 'lang', t: 'لغة المستند معلنة (3.1.1)', status: lang ? 'pass' : D.web ? 'fail' : 'na', e: lang ? `اللغة: ${lang}` : D.web ? 'لا سمة lang' : 'لا نقرأ اللغة المعلنة في هذا النوع' },
      { id: 'thead', t: 'صف عناوين في الجداول (1.3.1)', status: !tabs.length ? 'na' : tabs.every(hdrOK) ? 'pass' : tabs.some(hdrOK) ? 'warn' : 'fail', e: tabs.length ? `${tabs.filter(hdrOK).length} من ${tabs.length} جدول بصف عناوين ظاهر` : 'لا جداول' }];
    dims.push(dim('access', 'إتاحة الوصول', checksScore(acc), 1, 'WCAG 2.2 (فحوص مشتقة للمستندات)',
      'الدرجة = 100 × (الفحوص المستوفاة + 0.5×الجزئية) ÷ الفحوص المنطبقة', acc.map(c => `${c.t}: ${c.status === 'pass' ? 'مستوفى' : c.status === 'warn' ? 'جزئي' : c.status === 'fail' ? 'غير مستوفى' : 'لا ينطبق'} (${c.e})`)));
    // privacy
    const piiN = DA.piiN || 0, marks = DA.marks || [], author = D.meta && D.meta.Author;
    dims.push(dim('privacy', 'الخصوصية والسرية', 100 - (piiN ? 50 + Math.min(20, piiN) : 0) - (marks.length ? 15 : 0) - (author ? 10 : 0), 1.5, 'ISO/IEC 29100 · ISO/IEC 27001 الملحق أ 5.12 (تصنيف المعلومات)',
      '100 − (50 + min(20، عدد المعرّفات)) إن وُجدت معرّفات − 15 لعبارات السرية − 10 لاسم مؤلف في البيانات الوصفية',
      [piiN ? `${piiN} معرّف شخصي: ${Object.entries(DA.pii || {}).map(([k, r]) => `${k} ${r.reduce((a, y) => a + y.n, 0)}`).join('، ')}` : 'لا معرّفات بالأنماط المعروفة (الأسماء لا تُرصد)', marks.length ? `عبارات تصنيف: ${marks.map(m => m.v).join('، ')}` : '', author ? `حقل المؤلف: ${author}` : ''], 2));
    // integrity
    dims.push(dim('integrity', 'السلامة وعدم التلاعب', ig ? 100 - flagPenalty(ig.flags) : null, 1.25, 'مستوحى من ISO/IEC 27037 (سلامة الأدلة الرقمية)',
      '100 − Σ 2.5×خطورة² لكل إشارة من فحص السلامة', [ig ? `${cnt(ig.flags.length, W_FLAG)}: ${ig.flags.slice(0, 4).map(x => x.t).join('، ')}` : 'وحدة فحص السلامة غير متاحة', 'غياب الإشارات لا يثبت الأصالة'], 2));
    return { dims, acc, piiN, ys };
  }
  function docCompliance(dims){
    const g = id => dims.find(d => d.id === id);
    return [compRow('ISO 24495-1:2023', 'المبادئ: محتوى ملائم، سهل الإيجاد، مفهوم', 'لغة واضحة وجمل قصيرة', g('plain')),
      compRow('ISO 24495-1:2023', 'البنية والعناوين', 'بنية قابلة للتنقل', g('structure')),
      compRow('WCAG 2.2', 'المعايير 1.1.1 و1.3.1 و2.4.6 و3.1.1', 'فحوص الإتاحة القابلة للقياس', g('access')),
      compRow('ISO/IEC 25012', 'الحداثة والاتساق', 'حداثة المعلومات واتساقها', { score: Math.min(g('currency').score ?? 100, g('consistency').score ?? 100) }),
      ...(g('substance') ? [compRow('ISO 37301 · COSO', 'وضوح الالتزامات والضوابط', 'لا صلاحيات مفتوحة ولا تعارض ولا عناصر ناقصة', g('substance'))] : []),
      compRow('ISO/IEC 27001:2022', 'الملحق أ 5.12–5.13 (التصنيف والوسم)', 'وسم السرية وحماية المعرّفات', g('privacy')),
      compRow('ISO/IEC 27037', 'سلامة الأدلة الرقمية', 'غياب مؤشرات التلاعب', g('integrity'))];
  }
  function doc(snap, opt = {}){
    const D = snap.D || {}, DA = snap.DA || {}, now = opt.now || new Date().getFullYear(), ig = opt.integrity !== undefined ? opt.integrity : integ('doc', snap);
    const { dims, piiN } = docDims(D, DA, now, ig);
    const sevMax = ig ? Math.max(0, ...ig.flags.map(x => x.severity || 0)) : 0;
    const caps = [{ when: piiN > 0, max: 69, t: 'المستند يحتوي معرّفات شخصية مباشرة', e: `${piiN} معرّف` },
      { when: !!DA.scanned, max: 54, t: 'المستند مصوّر بلا طبقة نصية فتحليله ناقص', e: '' },
      { when: !!(DA.sub && (DA.sub.nu || DA.sub.conf.length)), max: 69, t: 'في الوثيقة صلاحية مفتوحة أو تعارض بين البنود', e: DA.sub ? `${cnt(DA.sub.nu, W_OPEN)} · ${cnt(DA.sub.conf.length, W_CONF)}` : '' },
      { when: !!(DA.sub && DA.sub.gaps.length >= 2), max: 69, t: 'الوثيقة نفسها تذكر فجوات لم تُعالج', e: DA.sub ? DA.sub.gaps.slice(0, 3).map(g => '«' + g.t.slice(0, 60) + '»').join('، ') : '' },
      { when: !!(DA.sub && DA.sub.missing.length >= 3), max: 84, t: 'عناصر أساسية ناقصة في الوثيقة', e: DA.sub ? DA.sub.missing.join('، ') : '' },
      { when: !!ig && ig.flags.filter(x => x.category === 'inconsistency' && (x.severity || 0) >= 3).length >= 2, max: 69, t: 'أكثر من تناقض في الأرقام', e: '' },
      { when: !!ig && ig.flags.some(x => x.category === 'inconsistency' && (x.severity || 0) >= 3), max: 84, t: 'تناقض في الأرقام', e: ig ? ig.flags.filter(x => x.category === 'inconsistency' && (x.severity || 0) >= 3).map(x => x.t).join('، ') : '' },
      { when: sevMax >= 5, max: 54, t: 'إشارة تلاعب حرجة من فحص السلامة', e: '' }, { when: sevMax === 4, max: 69, t: 'إشارة تلاعب مرتفعة من فحص السلامة', e: '' }];
    const txt = (DA.paras || []).map(b => b.text).join(' ');
    return build(opt.kind || 'doc', D.name, dims, { caps, flags: ig ? ig.flags : [], compliance: docCompliance(dims), size: DA.words || 0, fp: hash(txt.replace(/\s+/g, ' ').slice(0, 4000)) });
  }

  /* ================= web pages ================= */
  function web(page, opt = {}){
    let snap = opt.snap; if (!snap){ try { snap = typeof MB !== 'undefined' && MB.analyzeDocData ? MB.analyzeDocData(page) : null; } catch (e) { snap = null; } }
    snap = snap || { D: page, DA: { words: 0, sents: [], paras: [], heads: [], facts: {} } };
    const w = page.web || {}, ig = opt.integrity !== undefined ? opt.integrity : integ('doc', snap);
    const base = docDims(snap.D || page, snap.DA, opt.now || new Date().getFullYear(), ig);
    const dims = base.dims.filter(d => d.id !== 'access');
    const wa = checksScore(w.a11y), allA = (w.a11y || []).concat(base.acc.filter(c => c.id === 'alt' || c.id === 'lang'));
    dims.push(dim('wcag', 'إتاحة الوصول (الويب)', checksScore(allA), 1.25, 'WCAG 2.2 (فحوص آلية جزئية)', 'الدرجة = 100 × (المستوفى + 0.5×الجزئي) ÷ الفحوص المنطبقة',
      allA.map(c => `${c.t}: ${STW(c.status)}${c.e ? ` (${c.e})` : ''}`).concat(wa == null ? ['لا فحوص إتاحة من وحدة الويب'] : [])));
    dims.push(dim('seo', 'أساسيات محركات البحث', checksScore(w.seo) ?? (w.title || w.description ? 50 * !!w.title + 50 * !!w.description : null), .5, 'إرشادات محركات البحث العامة (ممارسة)',
      'الدرجة = 100 × (المستوفى + 0.5×الجزئي) ÷ الفحوص المنطبقة', (w.seo || []).map(c => `${c.t}: ${STW(c.status)}`).concat([w.title ? `العنوان: ${w.title}` : 'لا عنوان', w.description ? 'يوجد وصف' : 'لا وصف'])));
    const tr = w.trackers || [], pc = checksScore(w.privacy);
    dims.push(dim('webprivacy', 'خصوصية الزائر', (pc == null ? 100 : pc) - Math.min(40, 10 * tr.length), 1.5, 'ISO/IEC 29100 · مبادئ الموافقة على ملفات التعريف',
      '(نسبة فحوص الخصوصية المستوفاة × 100، أو 100 بلا فحوص) − min(40، 10×عدد المتتبعات)', [`${tr.length} متتبع${tr.length ? ': ' + tr.join('، ') : ''}`].concat((w.privacy || []).map(c => `${c.t}: ${STW(c.status)}`)), 2));
    const url = String(w.url || ''), https = /^https:/i.test(url), scripts = w.scripts || [];
    const hosts = new Set(scripts.map(s => { const m = String(s).match(/^(?:https?:)?\/\/([^/]+)/i); return m ? m[1].toLowerCase() : null; }).filter(Boolean));
    let own = ''; try { own = new URL(url).host.toLowerCase(); } catch (e) {} hosts.delete(own);
    const mixed = https ? scripts.concat((w.images || []).map(i => i.src)).filter(s => /^http:/i.test(String(s))).length : 0;
    const forms = Array.isArray(w.forms) ? w.forms : [], insecureForms = forms.filter(fm => /^http:/i.test(String(fm.action || '')) || (!https && fm.password)).length;
    const secC = (w.security || []).find(c => c.id === 'secret'), intC = (w.security || []).find(c => c.id === 'intranet'), leak = !!(secC && secC.status === 'fail'), intr = !!(intC && intC.status === 'warn');
    dims.push(dim('security', 'أمان الترميز', 100 - (leak ? 60 : 0) - (intr ? 10 : 0) - (url && !https ? 25 : 0) - Math.min(20, 10 * mixed) - Math.min(25, 25 * insecureForms) - Math.min(30, 5 * hosts.size), 1, 'مستوحى من OWASP ASVS (ضوابط النقل والتضمين)',
      '100 − 60 (مفتاح سري ظاهر) − 10 (روابط داخلية) − 25 (بلا HTTPS) − min(20، 10×موارد مختلطة) − 25 (نماذج ترسل بلا تشفير) − min(30، 5×نطاقات سكربت خارجية)',
      [leak ? secC.t : 'لا مفاتيح سرية ظاهرة', ...(intr ? [intC.t] : []), url ? (https ? 'HTTPS' : 'بلا HTTPS') : 'الرابط غير معروف', `${mixed} مورد مختلط`, `${insecureForms} نموذج غير مشفّر`, `${hosts.size} نطاق سكربت خارجي`], 1));
    const sevMax = ig ? Math.max(0, ...ig.flags.map(x => x.severity || 0)) : 0;
    const caps = [{ when: base.piiN > 0, max: 69, t: 'الصفحة تكشف معرّفات شخصية', e: '' }, { when: tr.length > 0 && (w.privacy || []).some(c => c.status === 'fail'), max: 69, t: 'متتبعات مع إخفاق فحص خصوصية (موافقة أو سياسة)', e: tr.join('، ') },
      { when: sevMax >= 5, max: 54, t: 'إشارة تلاعب حرجة', e: '' }, { when: leak, max: 54, t: 'مفتاح أو رمز سري ظاهر في مصدر الصفحة', e: secC ? secC.e : '' }];
    const comp = docCompliance(base.dims).filter(r => r.standard !== 'WCAG 2.2');
    comp.unshift(compRow('WCAG 2.2', 'فحوص آلية مشتقة (1.1.1، 1.3.1، 2.4.2، 3.1.1، 4.1.2)', 'إتاحة الصفحة', dims.find(d => d.id === 'wcag')));
    comp.push(compRow('OWASP ASVS', 'V9 الاتصالات، V14 الإعداد', 'أمان النقل والتضمين', dims.find(d => d.id === 'security')));
    return build('web', w.title || page.name || url, dims, { caps, flags: ig ? ig.flags : [], compliance: comp, size: (snap.DA && snap.DA.words) || 0, fp: hash(url || page.name || '') });
  }

  /* ================= images ================= */
  const EDIT_SW = /photoshop|gimp|lightroom|snapseed|picsart|canva|affinity|pixelmator|facetune|paint\.net|photopea/i;
  function image(info, opt = {}){
    info = info || {}; const m = info.metrics || {}, dims = [];
    const to255 = v => v == null ? null : v <= 1 ? v * 255 : v;
    const b = to255(m.brightness), c = to255(m.contrast), mp = info.width && info.height ? info.width * info.height / 1e6 : null;
    const SH = [[10, 0], [50, 40], [100, 70], [300, 100]], EX = [[0, 100], [50, 100], [80, 60], [110, 10], [128, 0]], CO = [[10, 0], [25, 40], [40, 75], [55, 100]], NO = [[2, 100], [5, 85], [10, 55], [20, 10]], RE = [[.1, 10], [.3, 40], [1, 75], [2, 100]];
    const parts = [['الحدة', pw(m.sharpness, SH), `تباين لابلاس ${fx(m.sharpness)}`], ['التعريض', b == null ? null : pw(Math.abs(b - 128), EX), `متوسط السطوع ${fx(b, 0)} من 255`],
      ['التباين', pw(c, CO), `الانحراف المعياري للإضاءة ${fx(c, 0)}`], ['الضجيج', pw(m.noise, NO), `تقدير الضجيج ${fx(m.noise)}`], ['الدقة', pw(mp, RE), mp ? `${info.width}×${info.height} (${fx(mp, 2)} ميغابكسل)` : '']].filter(p => p[1] != null);
    dims.push(dim('technical', 'الجودة التقنية', parts.length ? parts.reduce((a, p) => a + p[1], 0) / parts.length : null, 1, 'مستوحى من ISO 12233 (الدقة والحدة) وممارسات جودة الصورة',
      `متوسط الدرجات الفرعية المتاحة: الحدة (${fmtPts(SH)})، التعريض |سطوع−128| (${fmtPts(EX)})، التباين (${fmtPts(CO)})، الضجيج (${fmtPts(NO)})، الدقة بالميغابكسل (${fmtPts(RE)})`,
      parts.map(p => `${p[0]} ${fx(p[1], 0)}: ${p[2]}`).concat((info.issues || []).map(i => i.t))));
    const ocrT = info.ocr && info.ocr.text ? String(info.ocr.text).trim() : null;
    dims.push(dim('access', 'إتاحة الوصول', info.ocr ? (ocrT && ocrT.length >= 20 ? 60 : 100) - (mp != null && mp < .05 ? 20 : 0) : null, .75, 'WCAG 2.2 م.ن 1.1.1 و1.4.5 (صور النصوص)',
      '100، أو 60 إن احتوت الصورة نصاً (يتطلب بديلاً نصياً) − 20 للصور الصغيرة جداً', [info.ocr ? (ocrT && ocrT.length >= 20 ? `نص داخل الصورة (${ocrT.length} حرفاً) يحتاج بديلاً نصياً` : 'لا نص مهم داخل الصورة') : 'لم يُشغَّل التعرّف الضوئي', 'النص البديل يُكتب في المستند الذي يضم الصورة، ولا يُقاس هنا']));
    const ex = info.exif || {}, personal = ['Artist', 'Copyright', 'OwnerName', 'CameraOwnerName', 'BodySerialNumber', 'SerialNumber', 'XPAuthor'].filter(k => ex[k]);
    const ocrPII = ocrT && typeof textPII === 'function' ? textPII(ocrT) : ocrT ? /[\w.+-]+@[\w-]+\.[\w.]+|(?<!\d)\d{9,}(?!\d)/.test(ocrT) : false;
    dims.push(dim('privacy', 'الخصوصية', 100 - (info.gps ? 60 : 0) - (personal.length ? 15 : 0) - (ocrPII ? 30 : 0), 1.5, 'ISO/IEC 29100 · تقليل البيانات الوصفية',
      '100 − 60 (إحداثيات GPS) − 15 (حقول EXIF شخصية) − 30 (معرّفات في نص الصورة)', [info.gps ? `موقع GPS: ${fx(info.gps.lat, 4)}، ${fx(info.gps.lon, 4)}` : 'لا إحداثيات موقع', personal.length ? `حقول شخصية: ${personal.join('، ')}` : '', ocrPII ? 'نص الصورة يحتوي بريداً أو رقماً' : ''], 2));
    const ig = opt.integrity !== undefined ? opt.integrity : integ('image', info), sw = ex.Software && EDIT_SW.test(String(ex.Software));
    dims.push(dim('integrity', 'السلامة وعدم التلاعب', 100 - (info.ela && info.ela.suspicious ? 40 : 0) - (sw ? 20 : 0) - (ig ? Math.min(60, flagPenalty(ig.flags)) : 0), 1.25, 'مستوحى من ISO/IEC 27037 · تحليل مستوى الخطأ (ELA)',
      '100 − 40 (ELA مشبوه) − 20 (برنامج تحرير في EXIF) − min(60، Σ 2.5×خطورة² لإشارات السلامة)',
      [info.ela ? `ELA ${fx(info.ela.score, 2)}${info.ela.suspicious ? ' (مشبوه)' : ''}` : 'ELA غير متاح (ليس JPEG أو لم يُحسب)', sw ? `أثر تحرير: ${ex.Software}` : '', ig ? `${ig.flags.length} إشارة سلامة` : '', 'ELA مؤشر لا دليل'], 2));
    const caps = [{ when: !!info.gps, max: 69, t: 'الصورة تحمل موقعاً جغرافياً دقيقاً', e: '' }, { when: !!(info.ela && info.ela.suspicious), max: 69, t: 'تحليل مستوى الخطأ يشير إلى تعديل موضعي محتمل', e: '' }];
    const g = id => dims.find(d => d.id === id);
    const compliance = [compRow('ISO 12233', 'قياس الدقة والحدة', 'جودة تقنية كافية', g('technical')), compRow('WCAG 2.2', 'م.ن 1.1.1 و1.4.5', 'صور النصوص', g('access')),
      compRow('ISO/IEC 29100', 'تقليل البيانات', 'بيانات وصفية وموقع', g('privacy')), compRow('ISO/IEC 27037', 'سلامة الأدلة الرقمية', 'مؤشرات التلاعب', g('integrity'))];
    return build('image', info.name, dims, { caps, flags: ig ? ig.flags : [], compliance, size: 1, fp: info.phash || hash(String(info.name) + info.bytes) });
  }

  /* ================= corpus ================= */
  const hamming = (a, b) => { if (!a || !b || a.length !== b.length || !/^[0-9a-f]+$/i.test(a + b)) return 99; let d = 0; for (let i = 0; i < a.length; i++){ let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x){ d += x & 1; x >>= 1; } } return d; };
  function corpus(cards){
    cards = (cards || []).filter(c => c && isFinite(c.overall));
    const w = c => 1 + Math.log10(1 + Math.max(0, c.size || 0)), W = cards.reduce((a, c) => a + w(c), 0);
    const mean = W ? cards.reduce((a, c) => a + w(c) * c.overall, 0) / W : 0;
    const worst = cards.slice().sort((a, b) => a.overall - b.overall);
    // cross-file duplication: identical fingerprints, or perceptual hashes within 6 bits for images
    // Same pairs, in the same (i, j) order, as testing every pair: equal fingerprints by grouping, perceptual hashes only among images.
    const pij = [], byFp = new Map(), ims = [];
    cards.forEach((c, i) => { if (c.fp){ if (!byFp.has(c.fp)) byFp.set(c.fp, []); byFp.get(c.fp).push(i); } if (c.kind === 'image') ims.push(i); });
    byFp.forEach(g => { for (let x = 0; x < g.length; x++) for (let y = x + 1; y < g.length; y++) pij.push([g[x], g[y]]); });
    for (let x = 0; x < ims.length; x++) for (let y = x + 1; y < ims.length; y++){ const a = cards[ims[x]], b = cards[ims[y]]; if (!(a.fp && a.fp === b.fp) && hamming(a.fp, b.fp) <= 6) pij.push([ims[x], ims[y]]); }
    pij.sort((p, q) => p[0] - q[0] || p[1] - q[1]); const dupPairs = pij.map(([i, j]) => [cards[i].name, cards[j].name]);
    const kinds = {}; cards.forEach(c => kinds[c.kind] = (kinds[c.kind] || 0) + 1);
    const ids = [...new Set(cards.flatMap(c => c.dims.map(d => d.id)))], dims = [];
    ids.forEach(id => { const ds = cards.map(c => ({ c, d: c.dims.find(x => x.id === id) })).filter(x => x.d && x.d.score != null);
      const any = cards.map(c => c.dims.find(x => x.id === id)).find(Boolean);
      const sw = ds.reduce((a, x) => a + w(x.c), 0), sc = sw ? ds.reduce((a, x) => a + w(x.c) * x.d.score, 0) / sw : null, lo = ds.slice().sort((a, b) => a.d.score - b.d.score)[0];
      dims.push(dim(id, any.name, sc, any.weight, any.standard, 'متوسط مرجّح بحجم الملف (1 + log10(1 + الحجم)) لدرجات هذا البعد في الملفات', [`${ds.length} ملف`, lo ? `الأضعف: «${lo.c.name}» ${fx(lo.d.score, 0)}` : ''], any.crit)); });
    dims.push(dim('dedup', 'التفرّد بين الملفات', cards.length ? 100 * (1 - Math.min(1, dupPairs.length / cards.length / .2)) : null, 1, 'ISO/IEC 25012 · التكرار',
      '100 × (1 − min(1، أزواج الملفات المتطابقة ÷ عدد الملفات ÷ 20%))', [dupPairs.length ? `${dupPairs.length} زوج متطابق: ${dupPairs.slice(0, 4).map(p => `${p[0]} = ${p[1]}`).join('؛ ')}` : 'لا ملفات متطابقة']));
    const KN = { table: 'جداول', doc: 'مستندات', image: 'صور', web: 'صفحات ويب' };
    const caps = []; const capped = cards.filter(c => c.caps && c.caps.length);
    if (capped.length) caps.push({ when: true, max: Math.max(...capped.map(c => Math.min(...c.caps.map(x => x.max)))) , t: `${capped.length} ملف سُقّفت درجته بسبب إخفاق حرج (الأضعف: «${capped.sort((a, b) => a.overall - b.overall)[0].name}»)`, e: '' });
    const card = build('corpus', `${cards.length} ملف`, dims, { caps, flags: cards.flatMap(c => (c.manipulation || []).map(x => ({ ...x, t: `${c.name}: ${x.t}` }))),
      compliance: cards.flatMap(c => c.compliance.filter(r => r.status === 'fail').map(r => ({ ...r, t: `${c.name}: ${r.t}` }))), size: cards.reduce((a, c) => a + (c.size || 0), 0),
      gaps: Object.keys(KN).filter(k => !kinds[k]).length === 4 ? [] : [], weak: worst.filter(c => c.overall < THR).map(c => ({ t: `ملف ضعيف: «${c.name}» ${fx(c.overall, 0)} (${c.grade})`, e: c.summary.slice(1, 3).join(' '), severity: severity(c.overall, c.caps && c.caps.length ? 1 : 0) })) });
    // the corpus overall is the size-weighted mean (dimension means can mix kinds), then capped
    let ov = mean; card.capsChecked.forEach(c => { ov = Math.min(ov, c.max); }); card.uncapped = Math.round(mean * 10) / 10; card.overall = Math.round(ov * 10) / 10;
    Object.assign(card, grade(card.overall)); card.caps = card.capsChecked.filter(c => mean > c.max);
    // build() wrote cap lines against the dimension mean; the corpus overall is the size-weighted file mean, so rewrite them
    card.summary = card.summary.filter(x => !/^سُقّفت الدرجة/.test(x));
    card.summary[0] = `الدرجة الإجمالية ${fx(card.overall, 0)} من 100 (${card.grade} · ${card.gradeLabel})، متوسط مرجّح بالحجم لـ ${cards.length} ملف.`;
    card.caps.forEach((c, k) => card.summary.splice(1 + k, 0, `سُقّفت الدرجة عند ${c.max} (كانت ${fx(mean, 0)}) لأن: ${c.t}.`));
    card.worst = worst.map(c => ({ name: c.name, kind: c.kind, overall: c.overall, grade: c.grade }));
    card.coverageKinds = kinds; card.duplicates = dupPairs;
    card.summary.push(`الأنواع: ${Object.entries(kinds).map(([k, v]) => `${KN[k] || k} ${v}`).join('، ') || '—'}.`);
    if (worst[0]) card.summary.push(`الملف الأضعف: «${worst[0].name}» بدرجة ${fx(worst[0].overall, 0)}.`);
    return card;
  }

  /* ================= rendering ================= */
  const GC = g => g === 'A' || g === 'B' ? 'var(--good)' : g === 'C' ? 'var(--warn)' : 'var(--crit)';
  const STAT = { pass: ['ok', 'مستوفى'], warn: ['warn', 'جزئي'], fail: ['bad', 'غير مستوفى'], na: ['', 'لا ينطبق'] };
  const sp = s => `<span class="pill ${STAT[s][0]}">${STAT[s][1]}</span>`;
  const degPill = d => `<span class="pill ok score-deg">قوة ${d}/5 · ${DEG_L[d - 1]}</span>`;
  const sevPill = s => `<span class="pill ${s >= 4 ? 'bad' : 'warn'} score-deg">خطورة ${s}/5 · ${SEV_L[s - 1]}</span>`;
  const CSS = `<style>.score-top{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.score-gauge{width:150px;height:150px;flex:none}.score-sum{flex:1;min-width:200px;margin:0;padding-inline-start:18px}
.score-dim{border-top:1px solid var(--line);padding:8px 0}.score-dim summary{cursor:pointer;display:flex;flex-wrap:wrap;gap:8px;align-items:center;list-style:none}.score-dim summary::-webkit-details-marker{display:none}
.score-dim .score-nm{flex:1 1 140px;font-weight:600}.score-dim .meter{flex:1 1 140px;min-width:100px}.score-dim ul{margin:6px 0;padding-inline-start:18px}.score-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.score-list li{display:flex;flex-direction:column;gap:2px;border-inline-start:3px solid var(--line);padding-inline-start:10px}.score-list li>div{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.score-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}.score-mono{font-family:var(--mono);font-size:.8rem;overflow-wrap:anywhere}</style>`;
  function gauge(card){ const s = clamp(card.overall), c = GC(card.grade);
    return `<svg class="score-gauge" viewBox="0 0 120 120" role="img" aria-label="الدرجة الإجمالية ${fx(s, 0)} من 100، التقدير ${card.grade} ${E(card.gradeLabel)}">
<circle cx="60" cy="60" r="50" fill="none" stroke="var(--line)" stroke-width="12"/><circle cx="60" cy="60" r="50" fill="none" stroke="${c}" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="${fx(s, 1)} 100" transform="rotate(-90 60 60)"/>
<text x="60" y="60" text-anchor="middle" font-size="28" font-weight="700" fill="var(--ink)" direction="ltr">${fx(s, 0)}</text><text x="60" y="84" text-anchor="middle" font-size="13" fill="var(--ink2)">${card.grade} · ${E(card.gradeLabel)}</text></svg>`; }
  function render(card, o = {}){
    if (!card) return '';
    const open = o.open ? ' open' : '', list = (arr, pf, key) => arr.length ? `<ul class="score-list">${arr.map(x => `<li><div><b>${E(x.t)}</b>${pf(x[key])}</div>${x.e ? `<span class="muted small">${E(x.e)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">لا شيء.</p>';
    const dimH = card.dims.map(d => { const g = d.score == null ? null : grade(d.score);
      return `<details class="score-dim"${open}><summary><span class="score-nm">${E(d.name)}</span><span class="meter" aria-hidden="true"><div style="width:${d.score == null ? 0 : d.score}%;background:${g ? GC(g.grade) : 'var(--muted)'}"></div></span>
<span class="stat">${d.score == null ? 'لم يُقَس' : fx(d.score, 0) + ' / 100'}</span>${g ? `<span class="pill">${g.grade} · ${g.gradeLabel}</span>` : ''}<span class="muted small">الوزن ${fx(d.weight, 2)}</span></summary>
<div class="small"><div><b>المعيار:</b> ${E(d.standard)}</div><div><b>الصيغة:</b> <span class="score-mono">${E(d.method)}</span></div><ul>${d.evidence.map(e => `<li>${E(e)}</li>`).join('')}</ul></div></details>`; }).join('');
    const capH = (card.caps || []).length ? `<div class="small"><b>سقف الدرجة:</b> ${card.caps.map(c => `${E(c.t)}${c.e ? ` (${E(c.e)})` : ''} ← حدّ أعلى ${c.max}`).join('؛ ')}. الدرجة قبل السقف <span class="stat">${fx(card.uncapped, 0)}</span>.</div>` : '';
    const manip = (card.manipulation || []).length ? `<div class="sheet"><h3>مؤشرات التلاعب</h3>${list(card.manipulation, sevPill, 'severity')}<p class="muted small">مؤشرات آلية تحتاج تحققاً بشرياً، وليست حكماً بالتزوير.</p></div>` : '';
    const worst = card.worst ? `<div class="sheet"><h3>الملفات من الأضعف إلى الأقوى</h3><div class="scroll"><table><thead><tr><th>الملف</th><th>النوع</th><th class="n">الدرجة</th><th>التقدير</th></tr></thead><tbody>${card.worst.map(w => `<tr><td>${E(w.name)}</td><td>${E(w.kind)}</td><td class="n"><span class="num">${fx(w.overall, 0)}</span></td><td>${w.grade}</td></tr>`).join('')}</tbody></table></div></div>` : '';
    return `${CSS}<div class="sheet"><header><h2>${E(o.title || 'بطاقة الدرجات والمعايير')}</h2></header><div class="score-top">${gauge(card)}<ul class="score-sum">${card.summary.map(s => `<li>${E(s)}</li>`).join('')}</ul></div>${capH}
<p class="muted small">التقديرات: A ≥ 85 ممتاز، B ≥ 70 جيد، C ≥ 55 مقبول، D ≥ 40 ضعيف، E أقل من 40 حرج. الدرجة الإجمالية متوسط مرجّح للأبعاد المقيسة فقط، وتُسقَّف عند أي إخفاق حرج. القوة تبدأ من 70.</p></div>
<div class="sheet"><h3>الأبعاد (${card.dims.length})</h3><p class="muted small">افتح أي بعد لترى الصيغة والمعيار والأدلة.</p>${dimH}</div>
<div class="score-cols"><div class="sheet"><h3>نقاط القوة ودرجاتها</h3>${list(card.strengths, degPill, 'degree')}</div><div class="sheet"><h3>نقاط الضعف ودرجات خطورتها</h3>${list(card.weaknesses, sevPill, 'severity')}</div>
<div class="sheet"><h3>الفجوات والنواقص</h3>${list(card.gaps, sevPill, 'severity')}</div></div>${manip}${worst}
<div class="sheet"><h3>المطابقة الاسترشادية للمعايير</h3><div class="scroll"><table><thead><tr><th>المعيار</th><th>عائلة البنود</th><th>البند</th><th>الحالة</th></tr></thead><tbody>${card.compliance.map(r => `<tr><td>${E(r.standard)}</td><td>${E(r.clause)}</td><td>${E(r.t)}<br><span class="muted small">${E(r.e)}</span></td><td>${sp(r.status)}</td></tr>`).join('')}</tbody></table></div>
<p class="muted small">مستوحاة من المعايير المذكورة وتقيس ما يمكن قياسه آلياً فقط. ليست شهادة مطابقة ولا تدقيقاً معتمداً ولا رأياً قانونياً.</p></div>`;
  }
  const NOTE = '<p class="muted small" id="score-note">يفترض أن التحليل الآلي يعكس الملف كما رُفع، ويقيس مؤشرات قابلة للحساب فقط؛ لا يحكم على صحة المحتوى ولا يمنح شهادة مطابقة.</p>';
  function md(card){ const L = [`# ${card.name}`, '', ...card.summary.map(s => '- ' + s), '', '| البعد | الدرجة | الصيغة |', '|---|---|---|', ...card.dims.map(d => `| ${d.name} | ${d.score == null ? '—' : fx(d.score, 0)} | ${d.method.replace(/\|/g, '/')} |`), '',
    '## نقاط القوة', ...card.strengths.map(s => `- ${s.t} (قوة ${s.degree}/5)`), '', '## نقاط الضعف', ...card.weaknesses.map(s => `- ${s.t} (خطورة ${s.severity}/5)`), '', '## الفجوات', ...card.gaps.map(s => `- ${s.t} (خطورة ${s.severity}/5)`), '', '> استرشادي، وليس شهادة مطابقة.']; return L.join('\n'); }

  /* ================= module registration ================= */
  let openAll = false;
  const curTable = () => table({ S, A }), curDoc = () => doc({ D, DA });
  function tabHTML(card, p){ return `<div class="sheet noprint"><div class="row"><button id="${p}-open">${openAll ? 'اطوِ كل الأبعاد' : 'افتح كل الأبعاد'}</button><button id="${p}-json">نزّل البطاقة (JSON)</button><button id="${p}-md">نزّل الملخص نصاً منسّقاً (Markdown)</button></div>${NOTE}</div>${render(card, { open: openAll })}`; }
  function click(t, p, get){ const id = t.id;
    if (id === p + '-open'){ openAll = !openAll; render_(); return true; }
    if (id === p + '-json'){ saveFile('mostabeen-scorecard.json', JSON.stringify(get(), null, 2), 'application/json'); return true; }
    if (id === p + '-md'){ saveFile('mostabeen-scorecard.md', md(get()), 'text/markdown'); return true; } }
  const render_ = () => { if (typeof window !== 'undefined' && typeof window.render === 'function') window.render(); };
  if (typeof addModule === 'function'){
    addModule({ id: 'score', label: 'الدرجات والمعايير', mode: 'table', after: 'ins', render(){ return tabHTML(curTable(), 'score'); }, click(t){ return click(t, 'score', curTable); },
      report(){ const c = curTable(); return `<section><h2>الدرجات والمعايير</h2>${render(c)}</section>`; } });
    addModule({ id: 'dscore', label: 'الدرجات والمعايير', mode: 'doc', after: 'dins', render(){ return tabHTML(curDoc(), 'dscore'); }, click(t){ return click(t, 'dscore', curDoc); },
      report(){ const c = curDoc(); return `<section><h2>الدرجات والمعايير</h2>${render(c)}</section>`; } });
  }
  const SCORE = { table, doc, image, web, corpus, render, grade, degree, severity, md };
  SCORE.planActual = planActual;
  if (typeof MB !== 'undefined' && MB && MB.api) MB.api.score = SCORE;
  if (typeof module !== 'undefined' && module.exports) module.exports = { ...SCORE, pw, checksScore, flagPenalty, moe, years, numberingGaps, levelSkips, gapSeverity, THR };
})();
