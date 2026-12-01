// الأوزان والأولويات: per-item performance, stated or derived importance (Johnson's relative weights), stated severity,
// a weighted performance index with a seeded respondent bootstrap, per-item risk, importance–performance analysis and a risk matrix.
// Stated weights are judgement; derived importance is correlational, not causal.
(function(){
  /* ================= pure numerics (exported for tests) ================= */
  const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));

  // mulberry32: small seeded PRNG, uniform in [0,1).
  function rng(seed){ let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // Pearson correlation matrix of the columns of M (complete rows).
  function corr(M){
    const n = M.length, p = M[0].length, mu = new Array(p).fill(0), R = zeros(p, p), sd = new Array(p);
    for (const r of M) for (let j = 0; j < p; j++) mu[j] += r[j] / n;
    for (const r of M) for (let j = 0; j < p; j++){ const d = r[j] - mu[j]; for (let k = j; k < p; k++) R[j][k] += d * (r[k] - mu[k]); }
    for (let j = 0; j < p; j++) sd[j] = Math.sqrt(R[j][j]);
    for (let j = 0; j < p; j++) for (let k = j; k < p; k++){ const v = j === k ? 1 : R[j][k] / (sd[j] * sd[k]); R[j][k] = R[k][j] = v; }
    return R;
  }

  // Symmetric eigen-decomposition (cyclic Jacobi). Returns {values, vectors} with vectors[k] the k-th eigenvector.
  function jacobi(A0){
    const n = A0.length, A = A0.map(r => r.slice()), V = zeros(n, n);
    for (let i = 0; i < n; i++) V[i][i] = 1;
    for (let sweep = 0; sweep < 100; sweep++){
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-24) break;
      for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++){
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++){ const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
        for (let k = 0; k < n; k++){ const a = A[p][k], b = A[q][k]; A[p][k] = c * a - s * b; A[q][k] = s * a + c * b; }
        for (let k = 0; k < n; k++){ const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
      }
    }
    const idx = A.map((_, i) => i).sort((a, b) => A[b][b] - A[a][a]);
    return { values: idx.map(i => A[i][i]), vectors: idx.map(i => V.map(r => r[i])) };
  }

  // Johnson's (2000) relative weights. X: rows of predictors (complete), y: outcome. Returns {raw, share, r2} or {err}.
  function relativeWeights(X, y){
    const n = X.length; if (!n) return { err: 'no data' };
    const p = X[0].length;
    if (n < p + 2) return { err: 'too few cases' };
    const R = corr(X.map((r, i) => [...r, y[i]]));
    if (R.some(r => r.some(v => !isFinite(v)))) return { err: 'constant variable' };
    const Rxx = R.slice(0, p).map(r => r.slice(0, p)), rxy = R.slice(0, p).map(r => r[p]);
    const { values, vectors } = jacobi(Rxx);
    if (values[values.length - 1] < 1e-10) return { err: 'singular' };
    // Lambda = V diag(sqrt d) V' ; beta = V diag(1/sqrt d) V' rxy
    const Lam = zeros(p, p), beta = new Array(p).fill(0);
    const proj = vectors.map(v => v.reduce((a, x, j) => a + x * rxy[j], 0));
    for (let k = 0; k < p; k++){ const s = Math.sqrt(values[k]), v = vectors[k];
      for (let i = 0; i < p; i++){ beta[i] += v[i] * proj[k] / s; for (let j = 0; j < p; j++) Lam[i][j] += v[i] * v[j] * s; } }
    const raw = Lam.map(r => r.reduce((a, l, k) => a + l * l * beta[k] * beta[k], 0));
    const r2 = raw.reduce((a, b) => a + b, 0);
    return { raw, share: raw.map(v => r2 > 0 ? v / r2 : 0), r2 };
  }

  // Map values to 1-5 by quintile of their (average) rank: lowest fifth -> 1, highest fifth -> 5.
  function quintile(vals){
    const n = vals.length, ord = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]), rk = new Array(n);
    for (let i = 0; i < n;){ let j = i; while (j + 1 < n && vals[ord[j + 1]] === vals[ord[i]]) j++; for (let k = i; k <= j; k++) rk[ord[k]] = (i + j) / 2; i = j + 1; }
    return rk.map(r => n === 1 ? 3 : 1 + Math.min(4, Math.floor(5 * (r + .5) / n)));
  }

  const wIndex = (w, p) => { let a = 0, b = 0; for (let j = 0; j < w.length; j++) if (isFinite(p[j])){ a += w[j] * p[j]; b += w[j]; } return b ? a / b : NaN; };

  // risk: severity x importance x (1-p), on 0-100 (100 = 5 x 5 x full gap)
  const riskScore = (sev, imp, p) => 100 * sev * imp * (1 - p) / 25;
  const BANDS = [[20, 'منخفض', 'ok'], [40, 'متوسط', 'mid'], [60, 'مرتفع', 'warn'], [Infinity, 'حرج', 'bad']];
  const band = r => BANDS.find(b => r < b[0]);

  // One bootstrap replicate: resample respondents with replacement, recompute each item's mean of normalised scores (0-1), then the index.
  // P: array of items, each a Float64Array over respondents with NaN for missing.
  function bootRep(P, w, n, rand, idx, sum, cnt){
    for (let i = 0; i < n; i++) idx[i] = Math.floor(rand() * n);
    const m = new Array(P.length);
    for (let j = 0; j < P.length; j++){ const col = P[j]; let s = 0, c = 0; for (let i = 0; i < n; i++){ const v = col[idx[i]]; if (v === v){ s += v; c++; } } m[j] = c ? s / c : NaN; }
    return wIndex(w, m);
  }
  const pct = (sorted, q) => { const h = (sorted.length - 1) * q, lo = Math.floor(h); return sorted[lo] + (h - lo) * ((sorted[lo + 1] ?? sorted[lo]) - sorted[lo]); };
  // Async percentile bootstrap; yields to the browser every few replicates. onProgress(done, B). cancelled() -> true aborts.
  async function bootstrap(P, w, { B = 1000, seed = 20261130, onProgress, cancelled, sync } = {}){
    const n = P.length ? P[0].length : 0, rand = rng(seed), idx = new Uint32Array(n), out = [];
    const per = Math.max(1, Math.floor(2e6 / Math.max(1, n * P.length)));
    let last = Date.now();
    for (let b = 0; b < B; b++){
      const v = bootRep(P, w, n, rand, idx); if (isFinite(v)) out.push(v);
      if (!sync && (b % per === per - 1) && Date.now() - last > 30){ if (onProgress) onProgress(b + 1, B); await new Promise(r => setTimeout(r, 0)); last = Date.now(); if (cancelled && cancelled()) return null; }
    }
    out.sort((a, b) => a - b);
    return { lo: pct(out, .025), hi: pct(out, .975), reps: out.length };
  }

  // Pasted list: "item<TAB|,|;>importance[<sep>severity]" per line. Returns [{name, imp, sev}].
  function parseList(text){
    const out = [];
    for (const line of String(text || '').split(/\r?\n/)){
      const s = line.trim(); if (!s) continue;
      const parts = s.split(/\t|;|\||,(?=\s*[0-9٠-٩.\-]*\s*(?:[,;\t|]|$))/).map(x => x.trim());
      if (parts.length < 2) continue;
      const num = x => { if (x == null || x === '') return null; const v = +String(x).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)); return isFinite(v) && v >= 1 && v <= 5 ? v : null; };
      const imp = num(parts[1]), sev = num(parts[2]);
      if (imp == null && sev == null) continue;
      out.push({ name: parts[0].replace(/^["']|["']$/g, ''), imp, sev });
    }
    return out;
  }
  const normName = s => String(s || '').normalize('NFKC').replace(/[ً-ٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();

  // IPA quadrant: x = performance, y = importance, split at the means.
  function quadrant(perf, imp, mp, mi){ const hiI = imp >= mi, hiP = perf >= mp;
    return hiI && hiP ? 'keep' : hiI ? 'fix' : hiP ? 'over' : 'low'; }
  const QUAD = { keep: ['حافظ على الأداء', 'var(--good)'], fix: ['أولوية للتحسين', 'var(--crit)'], low: ['أولوية منخفضة', 'var(--muted)'], over: ['إفراط محتمل', 'var(--warn)'] };

  /* ================= UI state (survives re-analysis) ================= */
  let userW = {};          // column name -> {imp, sev} entered by the user (table inputs or pasted list)
  let isrc = 'stated';     // importance source: 'stated' | 'derived'
  let outSel = 'auto';     // outcome for derived importance: 'auto' | 'mean' | column name
  let pasteText = '', pasteMsg = '';
  let cache = null, boot = null, bootTok = 0;

  const items = () => (typeof byType === 'function' ? byType('scale', 'nps') : []).filter(c => vals(c).length >= 2);
  const lohi = c => c.type === 'nps' ? [0, 10] : [c.lo ?? 1, c.hi ?? 5];

  function headerW(){
    try {
      const h = MB.api.collect && typeof MB.api.collect.headerWeights === 'function' ? MB.api.collect.headerWeights() : null;
      if (!h) return {};
      const out = {}, put = (name, o) => { if (!name || !o) return; const im = +o.importance, sv = +o.severity; out[normName(name)] = { imp: im >= 1 && im <= 5 ? im : null, sev: sv >= 1 && sv <= 5 ? sv : null }; };
      if (Array.isArray(h)) h.forEach(o => o && put(o.name || o.column || o.col, o));
      else if (typeof h === 'object') for (const k in h) put(k, h[k]);
      return out;
    } catch (e) { return {}; }
  }

  function outcomeOf(cs){
    const npsC = cs.find(c => c.type === 'nps' && A.nps && c.name === A.nps.name) || cs.find(c => c.type === 'nps');
    if (outSel === 'mean') return { kind: 'mean' };
    if (outSel !== 'auto'){ const c = cs.find(x => x.name === outSel); if (c) return { kind: 'col', col: c }; }
    return npsC ? { kind: 'col', col: npsC, auto: true } : { kind: 'mean', auto: true };
  }

  function derive(cs, P){
    const oc = outcomeOf(cs), preds = cs.filter(c => !(oc.kind === 'col' && c === oc.col)), pj = preds.map(c => cs.indexOf(c));
    if (preds.length < 2) return { oc, err: 'يحتاج اشتقاق الأهمية إلى بندين متنبئين على الأقل.' };
    const X = [], y = [], n = S.n;
    for (let i = 0; i < n; i++){
      const r = pj.map(j => P[j][i]); if (r.some(v => v !== v)) continue;
      let yv; if (oc.kind === 'col'){ yv = P[cs.indexOf(oc.col)][i]; if (yv !== yv) continue; } else yv = r.reduce((a, b) => a + b, 0) / r.length;
      X.push(r); y.push(yv);
    }
    let res = null, via = 'own';
    try { if (MB.api.models && typeof MB.api.models.relativeWeights === 'function'){ const o = MB.api.models.relativeWeights(X, y), raw = Array.isArray(o) ? o : o && (o.raw || o.weights || o.rw);
      if (Array.isArray(raw) && raw.length === preds.length && raw.every(v => isFinite(v))){ const r2 = raw.reduce((a, b) => a + b, 0); res = { raw, share: raw.map(v => r2 > 0 ? v / r2 : 0), r2 }; via = 'models'; } } } catch (e) { res = null; }
    if (!res) res = relativeWeights(X, y);
    if (res.err) return { oc, err: res.err === 'singular' ? 'مصفوفة الارتباط بين البنود منفردة (بنود مكررة أو مرتبطة تماماً)، فتعذّر حساب الأوزان النسبية.' : res.err === 'too few cases' ? `الاستجابات المكتملة (${X.length}) أقل مما يلزم لعدد البنود.` : 'أحد البنود ثابت لا تباين فيه.' };
    const q = quintile(res.raw), rho = preds.map((_, k) => { const ys = oc.kind === 'col' ? y : X.map((r, i) => (y[i] * r.length - r[k]) / (r.length - 1)); return ST.spearman(X.map(r => r[k]), ys).r; });
    const byName = {}; preds.forEach((c, k) => byName[c.name] = { raw: res.raw[k], share: res.share[k], level: q[k], rho: rho[k] });
    return { oc, n: X.length, r2: res.r2, via, byName };
  }

  function compute(){
    const cs = items(), key = [S.n, S.cols.length, isrc, outSel, JSON.stringify(userW), cs.map(c => c.name).join('\u0001')].join('|');
    if (cache && cache.key === key && cache.cols0 === S.cols) return cache.out;
    const out = (() => {
      if (!cs.length) return { err: 'لا توجد في هذا الملف بنود مقياس ترتيبي أو بند توصية (0–10) لحساب الأوزان.' };
      const P = cs.map(c => { const [lo, hi] = lohi(c), a = new Float64Array(S.n); for (let i = 0; i < S.n; i++){ const x = c.num[i]; a[i] = x == null ? NaN : Math.min(1, Math.max(0, (x - lo) / ((hi - lo) || 1))); } return a; });
      const hw = headerW(), der = isrc === 'derived' ? derive(cs, P) : null;
      const rows = cs.map((c, j) => {
        const xs = vals(c), [lo, hi] = lohi(c), mean = ST.mean(xs), top = xs.filter(x => c.type === 'nps' ? x >= 9 : x >= hi - 1).length / xs.length, p = Math.min(1, Math.max(0, (mean - lo) / ((hi - lo) || 1)));
        const u = userW[c.name] || {}, h = hw[normName(c.name)] || {}, d = der && der.byName ? der.byName[c.name] : null;
        let imp, impSrc;
        if (isrc === 'derived' && d){ imp = d.level; impSrc = 'derived'; }
        else if (u.imp != null){ imp = u.imp; impSrc = 'user'; } else if (h.imp != null){ imp = h.imp; impSrc = 'header'; } else { imp = 3; impSrc = isrc === 'derived' ? 'outcome' : 'default'; }
        let sev, sevSrc; if (u.sev != null){ sev = u.sev; sevSrc = 'user'; } else if (h.sev != null){ sev = h.sev; sevSrc = 'header'; } else { sev = 3; sevSrc = 'default'; }
        const risk = riskScore(sev, imp, p);
        return { j, c, name: c.name, n: xs.length, mean, top, p, imp, impSrc, sev, sevSrc, d, risk, band: band(risk) };
      });
      const w = rows.map(r => r.imp), pv = rows.map(r => r.p), index = 100 * wIndex(w, pv);
      const mp = ST.mean(rows.map(r => r.p)), mi = ST.mean(rows.map(r => r.imp));
      rows.forEach(r => r.quad = quadrant(r.p, r.imp, mp, mi));
      const rank = rows.slice().sort((a, b) => b.risk - a.risk || b.imp - a.imp || a.p - b.p); rank.forEach((r, i) => r.rank = i + 1);
      const bkey = [key, w.join(',')].join('#');
      return { rows, rank, P, w, index, mp, mi, der, hw: Object.keys(hw).length, bkey };
    })();
    cache = { key, cols0: S.cols, out };
    return out;
  }

  function startBoot(o){
    if (boot && boot.key === o.bkey) return;
    const tok = ++bootTok; boot = { key: o.bkey, done: 0, B: 1000, res: null };
    const isCur = () => typeof cur !== 'undefined' && cur === 'weights';
    setTimeout(() => {
      if (tok !== bootTok) return;
      bootstrap(o.P, o.w, { B: 1000, onProgress: (d, B) => { if (tok !== bootTok) return; boot.done = d; if (isCur() && !MB.quiet){ busy(`فترة الثقة بالمعاينة المعادة: ${d} من ${B}`); const el = document.getElementById('weights-ci'); if (el) el.textContent = `جارٍ الحساب… ${d} من ${B}`; } }, cancelled: () => tok !== bootTok })
        .then(r => { if (tok !== bootTok || !r) return; boot.res = r; boot.done = 1000; const b = document.getElementById('banner'); if (b && /المعاينة المعادة/.test(b.textContent)) b.hidden = true; if (isCur() && !MB.quiet) render(); })
        .catch(e => console.error('weights bootstrap', e));
    }, 0);
  }

  /* ================= rendering ================= */
  const SRC = { user: 'مُدخل', header: 'من العنوان', default: 'افتراضي', derived: 'مشتق', outcome: 'النتيجة' };
  const bandPill = b => `<span class="pill ${b[2] === 'mid' ? '' : b[2]}">${b[1]}</span>`;
  const sevLab = ['', 'طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'], impLab = ['', 'ضعيف جداً', 'ضعيف', 'متوسط', 'قوي', 'قوي جداً'];
  const LIMITS = 'الأوزان المُدخلة حكم بشري وليست قياساً، فاذكر من حدّدها وكيف. والأهمية المشتقة ارتباطية لا سببية: تقيس مقدار ما يشترك فيه البند مع النتيجة المختارة في هذه العينة، وتتأثر بالبنود المتنبئة الأخرى وبالارتباط بينها، ولا تعني أن تحسين البند سيرفع النتيجة. فترة الثقة تعكس تباين المستجيبين فقط وتثبّت الأوزان، فلا تشمل عدم اليقين في الأوزان المشتقة ولا في الأحكام المُدخلة.';
  const ASSUME = 'الأداء متوسط البند بعد تحويله إلى 0–100 (الحد الأدنى للمقياس = 0 والأعلى = 100). يعامل البنود الترتيبية كأنها فئوية المسافات، ويحسب كل بند على استجاباته المتاحة. الخطورة لا تُشتق من البيانات: قيمتها الافتراضية 3 لكل بند حتى تدخلها أنت.';

  function ipaChart(o, idp){
    const W = 560, H = 380, l = 46, r = 16, t = 16, b = 42, rows = o.rows;
    const xs = rows.map(x => 100 * x.p), x0 = Math.max(0, Math.floor((Math.min(...xs) - 5) / 10) * 10), x1 = Math.min(100, Math.ceil((Math.max(...xs) + 5) / 10) * 10) || 100;
    const X = v => l + (v - x0) / ((x1 - x0) || 1) * (W - l - r), Y = v => t + (5.4 - v) / 4.8 * (H - t - b);
    const mx = X(100 * o.mp), my = Y(o.mi), jitter = {};
    const pts = rows.map((x, i) => { const k = Math.round(x.p * 200) + ':' + x.imp; const off = (jitter[k] = (jitter[k] || 0) + 1) - 1; return { x, i, cx: X(100 * x.p), cy: Y(x.imp) - off * 9 }; });
    const tick = []; for (let v = x0; v <= x1; v += (x1 - x0 > 50 ? 20 : 10)) tick.push(v);
    const q = (k, x, y, a) => `<text x="${x}" y="${y}" text-anchor="${a}" fill="${QUAD[k][1]}" font-weight="600">${QUAD[k][0]}</text>`;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="تحليل الأهمية والأداء" style="width:100%;height:auto;direction:ltr;font-family:var(--body);font-size:13px">
      <rect x="${l}" y="${t}" width="${W - l - r}" height="${H - t - b}" fill="none" stroke="var(--line)"/>
      ${tick.map(v => `<line x1="${X(v)}" x2="${X(v)}" y1="${t}" y2="${H - b}" stroke="var(--line)" opacity=".5"/><text x="${X(v)}" y="${H - b + 16}" text-anchor="middle" fill="var(--muted)">${v}</text>`).join('')}
      ${[1, 2, 3, 4, 5].map(v => `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" opacity=".5"/><text x="${l - 8}" y="${Y(v) + 4}" text-anchor="end" fill="var(--muted)">${v}</text>`).join('')}
      <line x1="${mx}" x2="${mx}" y1="${t}" y2="${H - b}" stroke="var(--ink2)" stroke-dasharray="5 4"/><line x1="${l}" x2="${W - r}" y1="${my}" y2="${my}" stroke="var(--ink2)" stroke-dasharray="5 4"/>
      ${q('fix', l + 6, t + 16, 'start')}${q('keep', W - r - 6, t + 16, 'end')}${q('low', l + 6, H - b - 8, 'start')}${q('over', W - r - 6, H - b - 8, 'end')}
      ${pts.map(({ x, i, cx, cy }) => `<g data-tip="${esc(x.name)}: الأداء ${f(100 * x.p, 0)} · الأهمية ${x.imp} · ${QUAD[x.quad][0]}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${QUAD[x.quad][1]}" stroke="var(--surface)" stroke-width="1.5"><title>${esc(x.name)}: الأداء ${f(100 * x.p, 0)}، الأهمية ${x.imp}</title></circle><text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" fill="var(--surface)" font-size="10" font-weight="700">${i + 1}</text></g>`).join('')}
      <text x="${(l + W - r) / 2}" y="${H - 6}" text-anchor="middle" fill="var(--ink)">الأداء (0–100) ←</text>
      <text transform="translate(14 ${(t + H - b) / 2}) rotate(-90)" text-anchor="middle" fill="var(--ink)">الأهمية (1–5)</text>
    </svg>
    <p class="muted small">الخطان المتقطعان عند متوسط الأداء (<span class="num">${f(100 * o.mp, 0)}</span>) ومتوسط الأهمية (<span class="num">${f(o.mi, 2)}</span>). الأرقام داخل الدوائر أرقام البنود في الجدول، والبنود المتطابقة مُزاحة رأسياً قليلاً.</p>
    <div class="legend">${Object.keys(QUAD).map(k => `<span><i style="background:${QUAD[k][1]}"></i>${QUAD[k][0]}: <span class="num">${o.rows.filter(x => x.quad === k).length}</span></span>`).join('')}</div>`;
  }

  function heatMatrix(o){
    const gaps = ['0–20', '20–40', '40–60', '60–80', '80–100'], gi = p => Math.min(4, Math.floor(5 * (1 - p)));
    const cell = (s, g) => o.rows.filter(x => Math.round(x.sev) === s && gi(x.p) === g);
    return `<div class="scroll"><table><thead><tr><th>الخطورة \\ فجوة الأداء</th>${gaps.map(g => `<th class="n">${g}</th>`).join('')}</tr></thead><tbody>
      ${[5, 4, 3, 2, 1].map(s => `<tr><th style="text-align:start">${s} ${sevLab[s]}</th>${gaps.map((_, g) => { const its = cell(s, g), lvl = s * (g + .5) / 25;
        return `<td class="n" style="background:color-mix(in srgb,var(--crit) ${Math.round(lvl * 75)}%,var(--surface));color:${lvl > .5 ? 'var(--surface)' : 'var(--ink)'}" data-tip="${its.length ? esc(its.map(x => x.name).join('، ')) : 'لا بنود'}">${its.length ? its.map(x => x.j + 1).join('، ') : '·'}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div><p class="muted small">الفجوة = 100 − الأداء. الخلايا تذكر أرقام البنود، ولونها يشتد مع حاصل الخطورة × الفجوة. لا تدخل الأهمية في هذه المصفوفة، وتدخل في درجة الخطر.</p>`;
  }

  function itemTable(o, edit){
    const inp = (k, i, v, dis) => edit ? `<input type="number" min="1" max="5" step="1" id="weights-${k}-${i}" data-weights-${k}="${i}" value="${v}" ${dis ? 'disabled' : ''} style="width:4.2em" aria-label="${k === 'imp' ? 'الأهمية' : 'الخطورة'}">` : `<span class="num">${v}</span>`;
    const der = isrc === 'derived' && o.der && o.der.byName;
    return `<div class="scroll"><table><thead><tr><th class="n">#</th><th>البند</th><th class="n">n</th><th class="n">المتوسط</th><th class="n">أعلى خيارين</th><th class="n">الأداء 0–100</th>
      <th class="n">الأهمية</th>${der ? '<th class="n">الوزن النسبي</th><th class="n">ρ سبيرمان</th>' : ''}<th class="n">الخطورة</th><th class="n">الخطر 0–100</th><th>الفئة</th><th>الربع</th><th class="n">الأولوية</th></tr></thead><tbody>
      ${o.rows.map((x, i) => `<tr><td class="n">${i + 1}</td><td style="min-width:180px">${esc(x.name)}${x.c.type === 'nps' ? ' <span class="muted small">(0–10)</span>' : ''}</td><td class="n">${x.n}</td><td class="n">${f(x.mean)}</td><td class="n">${pc(x.top, 0)}</td><td class="n">${f(100 * x.p, 0)}</td>
        <td class="n">${inp('imp', i, x.imp, isrc === 'derived')} <span class="muted small">${SRC[x.impSrc]}</span></td>
        ${der ? `<td class="n">${x.d ? pc(x.d.share, 1) : '—'}</td><td class="n">${x.d ? f(x.d.rho) : '—'}</td>` : ''}
        <td class="n">${inp('sev', i, x.sev)} <span class="muted small">${SRC[x.sevSrc]}</span></td><td class="n">${f(x.risk, 0)}</td><td>${bandPill(x.band)}</td><td>${QUAD[x.quad][0]}</td><td class="n">${x.rank}</td></tr>`).join('')}
    </tbody></table></div>`;
  }

  const ciText = () => boot && boot.res ? `<span class="stat">95% CI [${f(boot.res.lo * 100, 1)}, ${f(boot.res.hi * 100, 1)}]</span>` : `<span id="weights-ci" class="muted small">جارٍ الحساب… ${boot ? boot.done : 0} من 1000</span>`;
  const thresholds = `حدود فئات الخطر (درجة 0–100 = 100 × الخطورة × الأهمية × (1 − الأداء) ÷ 25): منخفض أقل من 20، متوسط 20 إلى أقل من 40، مرتفع 40 إلى أقل من 60، حرج 60 فأكثر.`;

  function derivedNote(o){
    if (isrc !== 'derived' || !o.der) return '';
    const d = o.der, on = d.oc.kind === 'col' ? `«${esc(d.oc.col.name)}»` : 'متوسط البنود (الدرجة الكلية)';
    if (d.err) return `<p class="muted">${d.err} استُعملت الأهمية 3 لكل البنود.</p>`;
    return `<p>الأهمية مشتقة بالأوزان النسبية لجونسون لتنبؤ البنود بـ ${on}${d.oc.auto ? ' (اختيار تلقائي)' : ''} على <span class="num">${d.n}</span> استجابة مكتملة، <span class="stat">R² = ${f(d.r2, 3)}</span>، ثم حُوّلت إلى 1–5 بالخُمسيات (أدنى خُمس = 1). ${d.via === 'models' ? 'الحساب من وحدة النماذج.' : ''}
      ${d.oc.kind === 'mean' ? 'تنبيه: النتيجة هنا مكوّنة من البنود نفسها، فالوزن يقيس إسهام البند في الدرجة الكلية لا أثره في نتيجة مستقلة، وρ محسوب مع متوسط البنود الأخرى.' : `البند ${on} نفسه لا يأخذ أهمية مشتقة، فقيمته 3.`}</p>`;
  }

  function view(){
    if (S.mode !== 'table') return '';
    const o = compute();
    const head = `<div class="sheet"><header><h2>الأوزان والأولويات</h2><span class="muted small">أي البنود أهم وأخطر، وأين يجب البدء؟</span></header><p class="muted small">${ASSUME}</p>`;
    if (o.err) return head + `<p class="muted">${o.err}</p></div>`;
    startBoot(o);
    const cs = items(), opt = (v, t, c) => `<option value="${esc(v)}"${v === c ? ' selected' : ''}>${t}</option>`;
    const crit = o.rows.filter(x => x.band[1] === 'حرج').length, top3 = o.rank.slice(0, 3);
    return head + `
      <div class="row"><label for="weights-isrc">مصدر الأهمية</label><select id="weights-isrc">${opt('stated', 'مُدخلة (حكم)', isrc)}${opt('derived', 'مشتقة من البيانات (أوزان جونسون النسبية)', isrc)}</select>
        ${isrc === 'derived' ? `<label for="weights-out">النتيجة المتنبَّأ بها</label><select id="weights-out">${opt('auto', 'تلقائي (بند التوصية إن وُجد)', outSel)}${opt('mean', 'متوسط البنود', outSel)}${cs.map(c => opt(c.name, esc(c.name), outSel)).join('')}</select>` : ''}
        <button type="button" id="weights-reset">امسح الأوزان المُدخلة</button><button type="button" id="weights-csv">نزّل الجدول CSV</button></div>
      <p class="muted small">الخطورة: لا يوجد مصدر مشتق من البيانات لها، فقيمتها الافتراضية 3 (متوسط) حتى تدخلها في الجدول أو تلصقها أدناه. ${o.hw ? `وُجدت أوزان في عناوين الأعمدة لـ <span class="num">${o.hw}</span> من البنود واستُعملت حيث لم تُدخل قيمة.` : 'لم تُوجد أوزان في عناوين الأعمدة.'} القيم التي تدخلها تُحفظ باسم العمود وتبقى بعد إعادة التحليل في هذه الجلسة.</p>
      ${derivedNote(o)}
      <details${pasteMsg ? " open" : ""}><summary>الصق قائمة أوزان</summary><p class="muted small">سطر لكل بند: اسم البند ثم الأهمية ثم الخطورة (اختيارية)، مفصولة بعلامة جدولة أو فاصلة منقوطة أو فاصلة. القيم من 1 إلى 5، وتطابق الأسماء يتجاهل التشكيل والهمزات.</p>
        <textarea id="weights-paste" rows="4" style="width:100%" dir="auto">${esc(pasteText)}</textarea><div class="row"><button type="button" id="weights-apply">طبّق القائمة</button>${pasteMsg ? `<span class="muted small">${pasteMsg}</span>` : ''}</div></details>
    </div>
    <div class="tiles">
      <div class="tile"><span class="k">مؤشر الأداء الموزون</span><span class="v">${f(o.index, 1)}</span><span class="s">${ciText()}</span></div>
      <div class="tile"><span class="k">البنود</span><span class="v">${o.rows.length}</span><span class="s">مقياس وتوصية</span></div>
      <div class="tile"><span class="k">بنود في فئة حرج</span><span class="v">${crit}</span><span class="s">من ${o.rows.length}</span></div>
      <div class="tile"><span class="k">أولوية للتحسين</span><span class="v">${o.rows.filter(x => x.quad === 'fix').length}</span><span class="s">أهمية فوق المتوسط وأداء دونه</span></div>
    </div>
    <div class="sheet"><h2>القراءة</h2><p>مؤشر الأداء الموزون <span class="stat">${f(o.index, 1)}</span> من 100 (Σ الأهمية × الأداء ÷ Σ الأهمية)، ${ciText()}، بإعادة معاينة المستجيبين 1000 مرة بمولّد ثابت البذرة.
      أعلى البنود خطراً: ${top3.map(x => `«${esc(x.name)}» (<span class="num">${f(x.risk, 0)}</span>، ${x.band[1]})`).join('، ')}.</p>
      <p class="muted small">${thresholds}</p><p class="muted small">${LIMITS}</p></div>
    <div class="sheet"><h2>جدول البنود</h2>${itemTable(o, true)}<p class="muted small">أعلى خيارين لبند التوصية = 9 و10. الأولوية ترتيب البنود بدرجة الخطر تنازلياً (ثم الأهمية ثم الأداء الأدنى). الأهمية: 1 ${impLab[1]} … 5 ${impLab[5]}؛ الخطورة: 1 ${sevLab[1]} … 5 ${sevLab[5]}.</p></div>
    <div class="grid2">
      <div class="sheet"><h2>تحليل الأهمية والأداء</h2>${ipaChart(o)}</div>
      <div class="sheet"><h2>مصفوفة الخطر</h2>${heatMatrix(o)}</div>
    </div>`;
  }

  function csv(o){
    const q = v => '"' + String(v).replace(/"/g, '""') + '"', n = (v, d = 4) => isFinite(v) ? (+v).toFixed(d) : '';
    const L = [['البند', 'n', 'المتوسط', 'أعلى خيارين', 'الأداء 0-100', 'الأهمية', 'مصدر الأهمية', 'الخطورة', 'مصدر الخطورة', 'الخطر 0-100', 'الفئة', 'الربع', 'الأولوية'].map(q).join(',')];
    o.rows.forEach(x => L.push([q(x.name), x.n, n(x.mean), n(x.top), n(100 * x.p, 2), x.imp, q(SRC[x.impSrc]), x.sev, q(SRC[x.sevSrc]), n(x.risk, 2), q(x.band[1]), q(QUAD[x.quad][0]), x.rank].join(',')));
    L.push([q('مؤشر الأداء الموزون'), '', '', '', n(o.index, 2), '', '', '', '', boot && boot.res ? q(`95% CI ${n(boot.res.lo * 100, 2)}–${n(boot.res.hi * 100, 2)}`) : ''].join(','));
    return '﻿' + L.join('\r\n');
  }

  function current(){
    if (typeof S === 'undefined' || S.mode !== 'table') return null;
    const o = compute(); if (o.err) return null;
    return { items: o.rows.map(x => ({ name: x.name, importance: x.imp, severity: x.sev, performance: 100 * x.p, risk: x.risk, band: x.band[1] })),
      index: { value: o.index, lo: boot && boot.key === o.bkey && boot.res ? 100 * boot.res.lo : null, hi: boot && boot.key === o.bkey && boot.res ? 100 * boot.res.hi : null } };
  }

  function report(){
    const o = compute(); if (o.err) return '';
    return `<section><h2>الأوزان والأولويات</h2><p>مؤشر الأداء الموزون <span class="stat">${f(o.index, 1)}</span> من 100${boot && boot.res ? `، ${ciText()}` : ''}. مصدر الأهمية: ${isrc === 'derived' ? 'مشتقة (أوزان جونسون النسبية)' : 'مُدخلة'}.</p>
      ${derivedNote(o)}${itemTable(o, false)}${ipaChart(o)}<p class="muted small">${thresholds} ${LIMITS}</p></section>`;
  }

  if (typeof MB !== 'undefined') MB.api.weights = { current };

  addModule({
    id: 'weights', label: 'الأوزان والأولويات', mode: 'table', after: 'ins', render: view, report,
    onAnalyze(){ cache = null; bootTok++; boot = null; if (outSel !== 'auto' && outSel !== 'mean' && !S.cols.some(c => c.name === outSel)) outSel = 'auto'; },
    click(t){
      if (t.id === 'weights-reset'){ userW = {}; pasteMsg = ''; render(); return true; }
      if (t.id === 'weights-csv'){ const o = compute(); if (!o.err) saveFile('mostabeen-weights.csv', csv(o), 'text/csv;charset=utf-8'); return true; }
      if (t.id === 'weights-apply'){
        const ta = document.getElementById('weights-paste'); pasteText = ta ? ta.value : pasteText;
        const list = parseList(pasteText), cs = items(), map = {}; cs.forEach(c => map[normName(c.name)] = c.name);
        let hit = 0; const miss = [];
        list.forEach(e => { const nm = map[normName(e.name)]; if (!nm){ miss.push(e.name); return; } hit++; const u = userW[nm] = { ...(userW[nm] || {}) }; if (e.imp != null) u.imp = e.imp; if (e.sev != null) u.sev = e.sev; });
        pasteMsg = `طُبّق ${hit} من ${list.length} سطراً صالحاً.` + (miss.length ? ` لم تُطابَق: ${miss.slice(0, 5).map(esc).join('، ')}${miss.length > 5 ? '…' : ''}.` : '');
        if (list.length && isrc === 'derived' && list.some(e => e.imp != null)) pasteMsg += ' الأهمية المُلصقة تظهر عند اختيار المصدر «مُدخلة».';
        render(); return true;
      }
    },
    change(t){
      const d = t.dataset || {};
      if (d.weightsImp != null || d.weightsSev != null){
        const o = compute(); if (o.err) return true;
        const x = o.rows[+(d.weightsImp ?? d.weightsSev)]; if (!x) return true;
        let v = Math.round(+t.value); if (!isFinite(v) || t.value === ''){ render(); return true; } v = Math.min(5, Math.max(1, v));
        const u = userW[x.name] = { ...(userW[x.name] || {}) }; u[d.weightsImp != null ? 'imp' : 'sev'] = v; render(); return true;
      }
      if (t.id === 'weights-isrc'){ isrc = t.value === 'derived' ? 'derived' : 'stated'; render(); return true; }
      if (t.id === 'weights-out'){ outSel = t.value; render(); return true; }
      if (t.id === 'weights-paste'){ pasteText = t.value; return true; }
    },
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = { rng, corr, jacobi, relativeWeights, quintile, wIndex, riskScore, band, BANDS, bootstrap, parseList, normName, quadrant };
})();
