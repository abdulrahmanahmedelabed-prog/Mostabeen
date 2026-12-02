// الترجيح: post-stratification weights by raking (iterative proportional fitting) on one to four categorical variables,
// optional weight trimming, Kish design effect, and weighted-versus-unweighted comparison tables.
// The numerical part is pure and exported for tests/weighting.test.js; reference values come from a numpy implementation.
(function(){
  const Z95 = 1.959963984540054, MAX_VARS = 4, MAX_CATS = 20, SHIFT = 3;

  /* ---------- raking ---------- */
  // codes: one array per variable holding a category index per row (-1 or null = missing).
  // targets: one array per variable holding the population share of each category (any positive scale; normalised here).
  // Rows missing any raking variable keep weight 1 and take no part in the fitting.
  // Categories with a target but no eligible row cannot be matched: they are dropped, the rest renormalised, and listed in `empty`.
  function rake(codes, targets, opts){
    const o = Object.assign({ maxIter: 100, tol: 1e-6, cap: null, maxTrimRounds: 20 }, opts || {});
    const n = codes.length ? codes[0].length : 0, V = codes.length;
    const elig = [];
    for (let i = 0; i < n; i++) if (codes.every(c => c[i] != null && c[i] >= 0)) elig.push(i);
    const ne = elig.length, w = new Array(n).fill(1), empty = [];
    const out = { w, n, nEligible: ne, nMissing: n - ne, iterations: 0, converged: false, maxDiff: NaN, empty, zeroed: 0, trimRounds: 0, trimmed: 0, capMet: true, margins: [] };
    if (!V || !ne) { out.error = 'none'; return out; }
    const tg = targets.map((t, v) => {
      const cnt = new Array(t.length).fill(0); for (const i of elig) cnt[codes[v][i]]++;
      let s = 0; t.forEach((x, k) => { if (cnt[k] > 0) s += Math.max(0, x); else if (x > 0) empty.push([v, k]); });
      return t.map((x, k) => cnt[k] > 0 && s > 0 ? Math.max(0, x) / s : 0);
    });
    if (tg.some(t => !t.some(x => x > 0))) { out.error = 'targets'; return out; }
    const margin = v => { const s = new Array(tg[v].length).fill(0); for (const i of elig) s[codes[v][i]] += w[i]; return s; };
    const fit = () => {
      let it = 0, diff = Infinity;
      while (it < o.maxIter) {
        it++;
        for (let v = 0; v < V; v++) {
          const s = margin(v), fac = s.map((x, k) => x > 0 ? tg[v][k] * ne / x : 0), c = codes[v];
          for (const i of elig) w[i] *= fac[c[i]];
        }
        diff = 0;
        for (let v = 0; v < V; v++) { const s = margin(v); let tot = 0; for (const x of s) tot += x; s.forEach((x, k) => { diff = Math.max(diff, Math.abs((tot > 0 ? x / tot : 0) - tg[v][k])); }); }
        if (diff < o.tol) break;
      }
      out.iterations += it; out.maxDiff = diff; out.converged = diff < o.tol;
    };
    fit();
    if (o.cap && o.cap > 1) {
      // Eligible weights have mean 1 after a fit, so the cap is a multiple of the mean weight. Cap, re-rake, repeat.
      for (let r = 0; r < o.maxTrimRounds; r++) {
        let over = 0; for (const i of elig) if (w[i] > o.cap * (1 + 1e-6)) over++;
        if (!over) break;
        if (!r) out.trimmed = over;
        for (const i of elig) if (w[i] > o.cap) w[i] = o.cap;
        out.trimRounds++; fit();
      }
      let mx = 0; for (const i of elig) mx = Math.max(mx, w[i]);
      out.capMet = mx <= o.cap * (1 + 1e-3);
    }
    let tot = 0; for (const x of w) tot += x;                       // mean 1 over all rows (already true up to rounding)
    if (tot > 0) for (let i = 0; i < n; i++) w[i] *= n / tot;
    for (const i of elig) if (w[i] === 0) out.zeroed++;
    out.margins = tg.map((t, v) => { const s = margin(v); let tt = 0; for (const x of s) tt += x; return t.map((x, k) => ({ target: x, achieved: tt > 0 ? s[k] / tt : 0 })); });
    return out;
  }

  /* ---------- weight diagnostics and weighted statistics ---------- */
  // Kish: deff = n·Σw² / (Σw)², n_eff = (Σw)² / Σw². CV uses the population standard deviation, so deff = 1 + CV².
  function weightStats(w){
    const n = w.length; let s = 0, s2 = 0, mn = Infinity, mx = -Infinity;
    for (const x of w) { s += x; s2 += x * x; if (x < mn) mn = x; if (x > mx) mx = x; }
    if (!n || !(s > 0)) return { n, min: NaN, max: NaN, mean: NaN, cv: NaN, deff: NaN, neff: NaN };
    const mean = s / n, deff = n * s2 / (s * s);
    return { n, min: mn, max: mx, mean, cv: Math.sqrt(Math.max(0, s2 / n - mean * mean)) / mean, deff, neff: n / deff };
  }
  // Weighted mean of the non-missing values with an approximate 95% interval: SE = s_w / sqrt(n_eff),
  // s_w² = Σw(x−m)²/Σw · n_eff/(n_eff−1), normal quantile. With equal weights this is the usual s/√n.
  function wMean(x, w){
    let s = 0, s2 = 0, sx = 0, n = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], a = w ? w[i] : 1; if (v == null || !(a > 0)) continue; s += a; s2 += a * a; sx += a * v; n++; }
    if (!(s > 0)) return { n: 0, mean: NaN, neff: NaN, se: NaN, lo: NaN, hi: NaN };
    const m = sx / s, neff = s * s / s2; let ss = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], a = w ? w[i] : 1; if (v == null || !(a > 0)) continue; ss += a * (v - m) * (v - m); }
    const se = neff > 1 ? Math.sqrt(ss / s * neff / (neff - 1) / neff) : NaN;
    return { n, mean: m, neff, se, lo: m - Z95 * se, hi: m + Z95 * se };
  }
  // Weighted share of the non-missing values that satisfy `pred`.
  function wShare(x, w, pred){
    let s = 0, h = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], a = w ? w[i] : 1; if (v == null || v === '') continue; s += a; if (pred(v)) h += a; }
    return s > 0 ? h / s : NaN;
  }
  // Net promoter score (−100…100) with a 95% interval on the effective sample size.
  function wNps(x, w){
    let s = 0, s2 = 0, p = 0, d = 0;
    for (let i = 0; i < x.length; i++) { const v = x[i], a = w ? w[i] : 1; if (v == null) continue; s += a; s2 += a * a; if (v >= 9) p += a; else if (v <= 6) d += a; }
    if (!(s > 0)) return { score: NaN, lo: NaN, hi: NaN, neff: NaN };
    p /= s; d /= s; const neff = s * s / s2, se = Math.sqrt(Math.max(0, p + d - (p - d) ** 2) / neff), sc = p - d;
    return { score: 100 * sc, p, d, neff, lo: Math.max(-100, 100 * (sc - Z95 * se)), hi: Math.min(100, 100 * (sc + Z95 * se)) };
  }
  // Categories of a column of strings ('' = missing), most frequent first.
  function categories(raw){
    const m = new Map(); let n = 0;
    for (const v of raw) { if (v === '' || v == null) continue; m.set(v, (m.get(v) || 0) + 1); n++; }
    const cats = [...m].sort((a, b) => b[1] - a[1]);
    return { cats: cats.map(c => c[0]), counts: cats.map(c => c[1]), n };
  }
  // Comparison rows. cols: [{name, type, raw, num, lo, hi}]. Differences are in percentage points for shares,
  // NPS points for NPS, and in the variable's own units for means (`pts` = difference as % of the value range).
  function compare(cols, w){
    const rows = [];
    for (const c of cols) {
      if (c.type === 'categorical') {
        const cg = categories(c.raw); if (!cg.n || cg.cats.length > MAX_CATS) continue;
        cg.cats.forEach(k => { const u = wShare(c.raw, null, v => v === k), g = wShare(c.raw, w, v => v === k);
          rows.push({ col: c.name, kind: 'cat', label: k, unw: 100 * u, wt: 100 * g, diff: 100 * (g - u), pts: 100 * (g - u) }); });
      } else if (c.type === 'scale' || c.type === 'numeric') {
        const u = wMean(c.num, null), g = wMean(c.num, w); if (!u.n) continue;
        let range = c.type === 'scale' ? c.hi - c.lo : 0;
        if (!(range > 0)) { let mn = Infinity, mx = -Infinity; for (const v of c.num) if (v != null) { if (v < mn) mn = v; if (v > mx) mx = v; } range = mx - mn; }
        rows.push({ col: c.name, kind: 'mean', label: '', unw: u.mean, wt: g.mean, diff: g.mean - u.mean, pts: range > 0 ? 100 * (g.mean - u.mean) / range : 0, lo: g.lo, hi: g.hi, ulo: u.lo, uhi: u.hi, n: u.n, neff: g.neff });
        if (c.type === 'scale') { const t = v => v >= c.hi - 1, a = wShare(c.num, null, t), b = wShare(c.num, w, t);
          rows.push({ col: c.name, kind: 'top2', label: '', unw: 100 * a, wt: 100 * b, diff: 100 * (b - a), pts: 100 * (b - a) }); }
      } else if (c.type === 'nps') {
        const u = wNps(c.num, null), g = wNps(c.num, w); if (!isFinite(u.score)) continue;
        rows.push({ col: c.name, kind: 'nps', label: '', unw: u.score, wt: g.score, diff: g.score - u.score, pts: g.score - u.score, lo: g.lo, hi: g.hi, ulo: u.lo, uhi: u.hi, neff: g.neff });
      }
    }
    rows.forEach(r => { r.flag = Math.abs(r.pts) > SHIFT; });
    return rows;
  }
  // Same neutralisation as the core csvCell: a leading = + - @ tab or CR is prefixed with an apostrophe unless the cell is a plain number.
  const csvCell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+([.,]\d+)?$/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const toCSV = rows => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\n');
  // Percent targets of one variable: valid when every entry is a number ≥ 0 and the sum is 100 ± 0.5.
  function checkTargets(p){
    let s = 0, bad = false; for (const x of p) { if (x == null || !isFinite(x) || x < 0) bad = true; else s += x; }
    return { sum: s, bad, ok: !bad && Math.abs(s - 100) <= 0.5 };
  }
  function normalise(p){ const v = p.map(x => x != null && isFinite(x) && x > 0 ? x : 0), s = v.reduce((a, b) => a + b, 0); return s > 0 ? v.map(x => 100 * x / s) : v; }

  /* ---------- UI ---------- */
  let sel = [], tg = {}, keys = {}, trim = false, cap = 5, res = null, stale = false;
  const candidates = () => byType('categorical').map(c => ({ c, g: categories(c.raw) })).filter(x => x.g.cats.length >= 2 && x.g.cats.length <= MAX_CATS);
  // Two decimals: with 20 categories, rounding each share to one decimal can push the sum outside 100 ± 0.5 and block the default targets.
  function prefillShares(counts){ const n = counts.reduce((a, b) => a + b, 0); return counts.map(k => Math.round(10000 * k / n) / 100); }
  const prefill = x => { tg[x.c.name] = prefillShares(x.g.counts); keys[x.c.name] = x.g.cats.join('\u0001'); };
  const num = (x, d = 2) => `<span class="num">${f(x, d)}</span>`;
  const signed = (x, d) => `<span class="num">${x > 0 && +x.toFixed(d) !== 0 ? '+' : ''}${f(x, d)}</span>`;

  function compute(){
    const cand = candidates().filter(x => sel.includes(x.c.name));
    if (!cand.length) { toast('اختر متغيراً واحداً على الأقل للترجيح'); return; }
    for (const x of cand) if (!checkTargets(tg[x.c.name]).ok) { toast('مجموع نسب المجتمع في «' + x.c.name + '» يجب أن يساوي 100'); return; }
    const codes = cand.map(x => { const ix = new Map(x.g.cats.map((k, i) => [k, i])); return x.c.raw.map(v => v === '' ? -1 : ix.get(v)); });
    const r = rake(codes, cand.map(x => tg[x.c.name]), { cap: trim && cap > 1 ? cap : null });
    if (r.error) { toast('تعذّر حساب الأوزان: لا توجد صفوف مكتملة في متغيرات الترجيح'); return; }
    res = { r, vars: cand.map(x => ({ name: x.c.name, cats: x.g.cats })), ws: weightStats(r.w), cap: trim && cap > 1 ? cap : null,
      rows: compare(S.cols.filter(c => ['categorical', 'scale', 'numeric', 'nps'].includes(c.type)), r.w) };
    stale = false;
  }

  function setup(){
    const cand = candidates();
    if (!cand.length) return '<p class="muted">لا يوجد متغير فئوي مناسب للترجيح (فئتان إلى ' + MAX_CATS + ' فئة). غيّر نوع العمود من تبويب «البيانات» إن لزم.</p>';
    const picks = cand.map(x => { const i = S.cols.indexOf(x.c), on = sel.includes(x.c.name);
      return `<label class="small" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="weighting-var-${i}" data-weighting-var="${i}"${on ? ' checked' : ''}${!on && sel.length >= MAX_VARS ? ' disabled' : ''}>${esc(x.c.name)}</label>`; }).join('');
    const blocks = cand.filter(x => sel.includes(x.c.name)).map(x => { const i = S.cols.indexOf(x.c), p = tg[x.c.name], ck = checkTargets(p), miss = S.n - x.g.n;
      return `<div style="margin-top:14px"><div class="row" style="justify-content:space-between"><b>${esc(x.c.name)}</b>
        <span class="row"><span class="pill ${ck.ok ? 'ok' : 'bad'}">المجموع <span class="num">${f(ck.sum, 1)}%</span></span>
        <button id="weighting-norm-${i}" data-weighting-norm="${i}">اضبط المجموع على 100</button><button id="weighting-same-${i}" data-weighting-same="${i}">أعد نسب العينة</button></span></div>
        ${ck.ok ? '' : `<p class="small" style="color:var(--crit)">${ck.bad ? 'أدخل أرقاماً غير سالبة في كل الخانات.' : 'يجب أن يكون مجموع نسب المجتمع 100 (بهامش ±0.5).'}</p>`}
        <div class="scroll"><table><thead><tr><th>الفئة</th><th class="n">العدد</th><th class="n">نسبة العينة</th><th>نسبة المجتمع %</th></tr></thead><tbody>
        ${x.g.cats.map((k, j) => `<tr><td>${esc(k)}</td><td class="n">${x.g.counts[j]}</td><td class="n">${f(100 * x.g.counts[j] / x.g.n, 1)}%</td>
          <td><input type="number" id="weighting-t-${i}-${j}" data-weighting-t="${i}:${j}" min="0" max="100" step="0.1" value="${p[j] == null || !isFinite(p[j]) ? '' : +p[j].toFixed(2)}" style="width:96px" aria-label="نسبة المجتمع للفئة ${esc(k)}"></td></tr>`).join('')}
        </tbody></table></div>${miss ? `<p class="muted small">${miss} صفاً بلا إجابة في هذا المتغير: تبقى أوزانها 1.</p>` : ''}</div>`; }).join('');
    return `<p class="small">اختر من متغير إلى ${MAX_VARS} متغيرات تعرف توزيعها في المجتمع (من إحصاء رسمي أو سجل المنشأة مثلاً)، ثم أدخل نسبة كل فئة في المجتمع.</p>
      <div class="row" style="margin-top:8px;gap:8px 16px">${picks}</div>${blocks}
      <div class="row" style="margin-top:14px"><label class="small" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="weighting-trim"${trim ? ' checked' : ''}>تقليم الأوزان الكبيرة عند</label>
        <input type="number" id="weighting-cap" min="1.5" max="20" step="0.5" value="${cap}" style="width:80px" aria-label="الحد الأعلى للوزن"${trim ? '' : ' disabled'}><span class="small muted">ضعف متوسط الوزن، ثم يُعاد الترجيح</span></div>
      <div class="row" style="margin-top:14px"><button class="primary" id="weighting-run"${sel.length ? '' : ' disabled'}>احسب الأوزان</button>${stale ? '<span class="pill warn">تغيّرت المدخلات، أعد الحساب</span>' : ''}</div>`;
  }

  function cmpTable(rows, head, withCI){
    return `<div class="scroll"><table><thead><tr><th>المتغير</th><th>${head}</th><th class="n">غير مرجّح</th><th class="n">مرجّح</th><th class="n">الفرق</th>${withCI ? '<th class="n">فترة الثقة 95% (مرجّح)</th>' : ''}<th></th></tr></thead><tbody>
      ${rows.map(r => { const pct = r.kind === 'cat' || r.kind === 'top2', d = pct ? 1 : r.kind === 'nps' ? 0 : 2, u = pct ? '%' : '';
        return `<tr><td>${esc(r.col)}</td><td>${r.kind === 'cat' ? esc(r.label) : r.kind === 'mean' ? 'المتوسط' : r.kind === 'top2' ? 'أعلى خيارين' : 'صافي نقاط الترويج'}</td>
        <td class="n">${f(r.unw, d)}${u}</td><td class="n">${f(r.wt, d)}${u}</td><td class="n">${signed(r.diff, d)}</td>${withCI ? `<td class="n">${r.lo == null ? '' : f(r.lo, d) + ' – ' + f(r.hi, d)}</td>` : ''}
        <td>${r.flag ? '<span class="pill warn">تحوّل واضح</span>' : ''}</td></tr>`; }).join('')}</tbody></table></div>`;
  }

  function results(){
    const { r, ws, vars, rows } = res, cats = rows.filter(x => x.kind === 'cat'), oth = rows.filter(x => x.kind !== 'cat'), nf = rows.filter(x => x.flag).length;
    const notes = [];
    if (!r.converged) notes.push(`لم يتقارب الترجيح خلال ${r.iterations} دورة (أكبر فرق باقٍ ${f(100 * r.maxDiff, 3)} نقطة مئوية). راجع النسب المدخلة أو ادمج الفئات الصغيرة.`);
    if (r.nMissing) notes.push(`${r.nMissing} صفاً ينقصه أحد متغيرات الترجيح: بقي وزنه 1 ولم يدخل في المطابقة.`);
    if (r.empty.length) notes.push('فئات لها نسبة في المجتمع ولا يمثّلها أي صف مكتمل، فأُسقطت ووُزّعت نسبتها على الباقي: ' + r.empty.map(([v, k]) => '«' + esc(vars[v].cats[k]) + '»').join('، ') + '.');
    if (r.zeroed) notes.push(`${r.zeroed} صفاً أخذ وزناً صفرياً لأن نسبة فئته في المجتمع صفر.`);
    if (res.cap) notes.push(r.trimRounds ? `قُلّم ${r.trimmed} وزناً تجاوز ${f(res.cap, 1)} في الجولة الأولى، وأُعيد الترجيح ${r.trimRounds} مرة.${r.capMet ? '' : ' تعذّر الجمع بين الحد الأعلى ونسب المجتمع تماماً، فبقي أكبر وزن فوق الحد.'}` : 'لم يتجاوز أي وزن الحد الأعلى، فلم يُقلَّم شيء.');
    if (ws.deff > 2) notes.push('أثر التصميم أكبر من 2: الأوزان شديدة التفاوت والدقة تنخفض كثيراً. فكّر في تقليم الأوزان أو دمج الفئات.');
    return `<div class="sheet"><header><h2>الأوزان</h2>${r.converged ? '<span class="pill ok">تقارب الترجيح</span>' : '<span class="pill bad">لم يتقارب</span>'}</header>
      <div class="tiles">
        <div class="tile"><span class="k">دورات المطابقة</span><span class="v">${r.iterations}</span><span class="s">أكبر فرق ${f(100 * r.maxDiff, 4)} نقطة</span></div>
        <div class="tile"><span class="k">أصغر وزن / أكبر وزن</span><span class="v">${f(ws.min)} / ${f(ws.max)}</span><span class="s">المتوسط 1</span></div>
        <div class="tile"><span class="k">معامل اختلاف الأوزان</span><span class="v">${f(ws.cv)}</span><span class="s">CV</span></div>
        <div class="tile"><span class="k">أثر التصميم (Kish)</span><span class="v">${f(ws.deff)}</span><span class="s">deff = 1 + CV²</span></div>
        <div class="tile"><span class="k">حجم العينة الفعّال</span><span class="v">${f(ws.neff, 0)}</span><span class="s">من ${ws.n} استجابة</span></div>
      </div>
      ${notes.length ? '<ul class="small" style="margin:12px 0 0;padding-inline-start:20px">' + notes.map(x => '<li>' + x + '</li>').join('') + '</ul>' : ''}
      <h3 style="margin-top:16px">مطابقة نسب المجتمع</h3>
      <div class="scroll"><table><thead><tr><th>المتغير</th><th>الفئة</th><th class="n">الهدف</th><th class="n">بعد الترجيح</th></tr></thead><tbody>
      ${vars.map((v, i) => v.cats.map((k, j) => `<tr><td>${esc(v.name)}</td><td>${esc(k)}</td><td class="n">${f(100 * r.margins[i][j].target, 1)}%</td><td class="n">${f(100 * r.margins[i][j].achieved, 1)}%</td></tr>`).join('')).join('')}</tbody></table></div>
      <p class="muted small" style="margin-top:8px">النسب محسوبة على الصفوف المكتملة في متغيرات الترجيح (<span class="num">${r.nEligible}</span> صفاً).</p>
      <div class="row" style="margin-top:12px"><button id="weighting-dl-data">نزّل البيانات مع عمود الوزن (CSV)</button><button id="weighting-dl-comp">نزّل جدول المقارنة (CSV)</button></div>
      <p class="muted small" style="margin-top:6px">ملف البيانات يستبعد أعمدة البيانات الشخصية، ويبقي عمود المعرّف إن وُجد لتتمكن من ربط الأوزان بملفك الأصلي.</p></div>
    <div class="sheet"><header><h2>المتوسطات والمؤشرات: قبل الترجيح وبعده</h2><span class="muted small">${nf ? nf + ' تحوّلاً يتجاوز ' + SHIFT + ' نقاط' : 'لا تحوّل يتجاوز ' + SHIFT + ' نقاط'}</span></header>
      ${oth.length ? cmpTable(oth, 'المؤشر', true) : '<p class="muted">لا توجد أعمدة مقياس أو أعمدة رقمية.</p>'}
      <p class="muted small" style="margin-top:8px">فترة الثقة تقريبية: الخطأ المعياري محسوب على حجم العينة الفعّال لكل متغير (n_eff = (Σw)² / Σw²) بالتوزيع الطبيعي، ولا تحسب أثر عدم اليقين في نسب المجتمع نفسها. «تحوّل واضح» يعني فرقاً يتجاوز ${SHIFT} نقاط مئوية في النسب، أو ${SHIFT} نقاط في صافي الترويج، أو ${SHIFT}% من مدى المقياس في المتوسطات.</p></div>
    <div class="sheet"><h2>توزيع الفئات: قبل الترجيح وبعده</h2>${cats.length ? cmpTable(cats, 'الفئة', false) : '<p class="muted">لا توجد أعمدة فئوية.</p>'}</div>`;
  }

  const caveat = `<div class="banner" style="margin-bottom:12px">الأوزان تصحّح تركيبة العينة في المتغيرات التي رجّحت عليها فقط. لا تعالج تحيّز عدم الاستجابة في صفات لم تُقَس، ولا تجعل عينة غير احتمالية عينة احتمالية.
    واختبارات الدلالة والنماذج في بقية تبويبات مستبين تبقى <b>غير مرجّحة</b>: الأوزان تظهر في هذا التبويب وفي الملف الذي تنزّله منه فقط.</div>`;

  function comparisonCSV(){
    const kind = { cat: 'نسبة الفئة %', mean: 'المتوسط', top2: 'أعلى خيارين %', nps: 'صافي نقاط الترويج' }, r6 = x => x == null || !isFinite(x) ? '' : +x.toFixed(4);
    return toCSV([['المتغير', 'المؤشر', 'الفئة', 'غير مرجّح', 'مرجّح', 'الفرق', 'حد الثقة الأدنى 95% (مرجّح)', 'حد الثقة الأعلى 95% (مرجّح)', 'تحوّل يتجاوز ' + SHIFT + ' نقاط']]
      .concat(res.rows.map(r => [r.col, kind[r.kind], r.label, r6(r.unw), r6(r.wt), r6(r.diff), r6(r.lo), r6(r.hi), r.flag ? 'نعم' : ''])));
  }
  function dataCSV(){
    const cols = S.cols.filter(c => !['pii', 'ignore'].includes(c.type)), clean = typeof scrub === 'function' ? scrub : x => x;
    let wn = 'الوزن'; while (cols.some(c => c.name === wn)) wn += '_';
    return toCSV([cols.map(c => c.name).concat(wn)].concat(Array.from({ length: S.n }, (_, i) => cols.map(c => c.num || c.type === 'id' ? c.raw[i] : clean(c.raw[i])).concat(+res.r.w[i].toFixed(6)))));
  }
  const touch = () => { if (res) { res = null; stale = true; } };

  addModule({
    id: 'weighting', label: 'الترجيح', mode: 'table', after: 'qual',
    render(){
      return `<div class="sheet"><header><h2>ترجيح العينة</h2><span class="muted small">مطابقة هوامش المجتمع بالتناسب التكراري (Raking)</span></header>${caveat}${setup()}
        <p class="muted small" style="margin-top:12px">الطريقة تفترض أن نسب المجتمع التي أدخلتها صحيحة، وأن المجيبين داخل كل فئة يشبهون غير المجيبين فيها. تطابق الهوامش المنفردة لكل متغير لا التقاطعات بينها. الحد: 100 دورة ودقة 0.000001.</p></div>
        ${res ? results() : ''}`;
    },
    click(t){
      const d = t.dataset;
      if (t.id === 'weighting-run') { compute(); render(); return true; }
      if (d.weightingNorm != null || d.weightingSame != null) {
        const c = S.cols[+(d.weightingNorm ?? d.weightingSame)]; if (!c || !tg[c.name]) return true;
        if (d.weightingNorm != null) { if (!(normalise(tg[c.name]).some(x => x > 0))) { toast('أدخل نسبة موجبة واحدة على الأقل'); return true; } tg[c.name] = normalise(tg[c.name]); }
        else prefill({ c, g: categories(c.raw) });
        touch(); render(); return true;
      }
      if (t.id === 'weighting-dl-data') { if (res) saveFile('mostabeen-weighted.csv', dataCSV(), 'text/csv'); return true; }
      if (t.id === 'weighting-dl-comp') { if (res) saveFile('mostabeen-weighting-comparison.csv', comparisonCSV(), 'text/csv'); return true; }
    },
    change(t){
      const d = t.dataset;
      if (d.weightingVar != null) {
        const c = S.cols[+d.weightingVar]; if (!c) return true;
        if (t.checked) { if (sel.length < MAX_VARS && !sel.includes(c.name)) { sel.push(c.name); prefill({ c, g: categories(c.raw) }); } }
        else sel = sel.filter(x => x !== c.name);
        touch(); render(); return true;
      }
      if (d.weightingT != null) {
        const [i, j] = d.weightingT.split(':').map(Number), c = S.cols[i]; if (!c || !tg[c.name]) return true;
        const v = t.value.trim() === '' ? null : Number(t.value); tg[c.name][j] = v;
        touch(); render(); return true;
      }
      if (t.id === 'weighting-trim') { trim = t.checked; touch(); render(); return true; }
      if (t.id === 'weighting-cap') { const v = Number(t.value); cap = isFinite(v) && v >= 1.5 ? Math.min(20, v) : 5; touch(); render(); return true; }
    },
    // The data or a column type changed: weights no longer describe the table. Keep targets only where the categories still match.
    onAnalyze(){
      const cand = new Map(candidates().map(x => [x.c.name, x]));
      sel = sel.filter(nm => cand.has(nm) && tg[nm] && keys[nm] === cand.get(nm).g.cats.join('\u0001'));
      Object.keys(tg).forEach(k => { if (!sel.includes(k)) { delete tg[k]; delete keys[k]; } });
      if (res) { res = null; stale = sel.length > 0; }
    },
    report(){
      if (!res) return '';
      const { r, ws, vars } = res;
      return `<section><h2>ترجيح العينة</h2><p>حُسبت أوزان بالتناسب التكراري (Raking) على: ${vars.map(v => '«' + esc(v.name) + '»').join('، ')}.
        <span class="stat">deff = ${f(ws.deff)}، n_eff = ${f(ws.neff, 0)} من ${ws.n}، أصغر وزن ${f(ws.min)}، أكبر وزن ${f(ws.max)}</span>${r.converged ? '' : ' (لم يتقارب الترجيح)'}.
        الأوزان تصحّح هذه المتغيرات فقط، ونتائج هذا التقرير واختبارات الدلالة فيه <b>غير مرجّحة</b>.</p></section>`;
    },
  });
  // Weights of the current table (mean 1, one per row of S, in row order), or null when none were computed for this table.
  if (typeof MB !== 'undefined' && MB.api) MB.api.weighting = { current: () => res && res.r && res.r.w.length === S.n ? res.r.w.slice() : null };
  if (typeof module !== 'undefined' && module.exports) module.exports = { prefillShares, rake, weightStats, wMean, wShare, wNps, categories, compare, csvCell, toCSV, checkTargets, normalise };
})();
