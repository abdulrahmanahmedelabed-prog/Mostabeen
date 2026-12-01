// النماذج: multiple linear regression (OLS), binary logistic regression (IRLS), Brown–Forsythe test of equal variances,
// and post-hoc pairwise comparisons (Welch t / Mann–Whitney) with Holm adjustment.
// The numerical part is pure and exported for tests/models.test.js; reference values come from statsmodels and SciPy.
(function(){
  const Z95 = 1.959963984540054;

  /* ---------- small symmetric positive-definite solver ---------- */
  // Lower Cholesky factor of A, or null when a pivot is not safely positive (A singular or not positive definite).
  function cholesky(A, tol = 1e-10){
    const n = A.length, L = A.map(() => new Array(n).fill(0));
    for (let j = 0; j < n; j++) {
      let s = A[j][j];
      for (let k = 0; k < j; k++) s -= L[j][k] * L[j][k];
      if (!(s > tol * Math.max(1, Math.abs(A[j][j])))) return null;
      L[j][j] = Math.sqrt(s);
      for (let i = j + 1; i < n; i++) {
        let t = A[i][j];
        for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k];
        L[i][j] = t / L[j][j];
      }
    }
    return L;
  }
  function cholSolve(L, b){
    const n = L.length, y = new Array(n), x = new Array(n);
    for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
    return x;
  }
  // Inverse of a symmetric positive-definite matrix, or null.
  function spdInverse(A, tol){
    const L = cholesky(A, tol); if (!L) return null;
    const n = A.length, inv = A.map(() => new Array(n));
    for (let j = 0; j < n; j++) { const e = new Array(n).fill(0); e[j] = 1; const c = cholSolve(L, e); for (let i = 0; i < n; i++) inv[i][j] = c[i]; }
    return inv;
  }
  const gram = (X, w) => { const p = X[0].length, G = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let r = 0; r < X.length; r++) { const x = X[r], wr = w ? w[r] : 1; for (let i = 0; i < p; i++) { const a = wr * x[i]; for (let j = 0; j <= i; j++) G[i][j] += a * x[j]; } }
    for (let i = 0; i < p; i++) for (let j = 0; j < i; j++) G[j][i] = G[i][j];
    return G; };
  // Columns are brought to unit length so the pivot check means the same thing whatever the units of the data.
  function scaleCols(X){
    const p = X[0].length, c = new Array(p).fill(0);
    for (const x of X) for (let j = 0; j < p; j++) c[j] += x[j] * x[j];
    for (let j = 0; j < p; j++) c[j] = Math.sqrt(c[j]) || 1;
    return { Xs: X.map(x => x.map((v, j) => v / c[j])), c };
  }

  /* ---------- design matrix ---------- */
  // y: numbers or null. preds: [{name, kind:'num', x:[number|null]} | {name, kind:'cat', x:[string, '' = missing]}].
  // Listwise deletion, intercept first, categorical predictors dummy-coded against their most frequent level.
  function buildDesign(y, preds){
    const keep = [];
    for (let i = 0; i < y.length; i++) if (y[i] != null && preds.every(p => p.kind === 'cat' ? (p.x[i] != null && p.x[i] !== '') : p.x[i] != null)) keep.push(i);
    const cols = [{ label: 'intercept', pred: null }], vecs = [keep.map(() => 1)];
    for (const p of preds) {
      if (p.kind === 'cat') {
        const cnt = new Map(); keep.forEach(i => cnt.set(p.x[i], (cnt.get(p.x[i]) || 0) + 1));
        if (cnt.size < 2) return { error: 'constant', name: p.name, n: keep.length };
        const lv = [...cnt].sort((a, b) => b[1] - a[1]), ref = lv[0][0];
        for (const [l, k] of lv.slice(1)) { cols.push({ label: p.name, pred: p.name, level: l, ref, count: k }); vecs.push(keep.map(i => p.x[i] === l ? 1 : 0)); }
      } else {
        const v = keep.map(i => p.x[i]);
        if (v.length && v.every(a => a === v[0])) return { error: 'constant', name: p.name, n: keep.length };
        cols.push({ label: p.name, pred: p.name }); vecs.push(v);
      }
    }
    return { y: keep.map(i => y[i]), X: keep.map((_, r) => vecs.map(v => v[r])), cols, n: keep.length, dropped: y.length - keep.length, keep };
  }

  // Variance inflation factor of every non-intercept column (same definition as statsmodels' variance_inflation_factor with a constant).
  function vif(X){
    const p = X[0].length - 1, n = X.length; if (p < 1) return [];
    if (p === 1) return [1];
    const Z = [];
    for (let j = 1; j <= p; j++) { const v = X.map(r => r[j]), m = ST.mean(v); let ss = 0; for (const a of v) ss += (a - m) ** 2; const s = Math.sqrt(ss) || 1; Z.push(v.map(a => (a - m) / s)); }
    const R = Z.map(a => Z.map(b => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; }));
    const inv = spdInverse(R);
    return inv ? inv.map((r, i) => r[i]) : Z.map(() => Infinity);
  }

  /* ---------- OLS ---------- */
  // X includes the intercept as its first column. Returns {error} when the model cannot be estimated.
  function ols(y, X){
    const n = y.length, k = X[0].length;
    if (n < k + 1) return { error: 'small', n, k };
    const { Xs, c } = scaleCols(X), inv = spdInverse(gram(Xs));
    if (!inv) return { error: 'collinear', n, k };
    const xty = new Array(k).fill(0); for (let r = 0; r < n; r++) for (let j = 0; j < k; j++) xty[j] += Xs[r][j] * y[r];
    const b = inv.map((row, i) => row.reduce((s, v, j) => s + v * xty[j], 0) / c[i]);
    const my = ST.mean(y), fitted = X.map(x => x.reduce((s, v, j) => s + v * b[j], 0)), resid = y.map((v, i) => v - fitted[i]);
    let sse = 0, sst = 0; for (let i = 0; i < n; i++) { sse += resid[i] ** 2; sst += (y[i] - my) ** 2; }
    if (!(sst > 0)) return { error: 'constantY', n, k };
    const df = n - k, s2 = sse / df, tc = ST.tCrit(df), sdy = Math.sqrt(sst / (n - 1));
    const se = b.map((_, i) => Math.sqrt(s2 * inv[i][i]) / c[i]), vifs = vif(X);
    const coef = b.map((bi, i) => { const t = bi / se[i]; let beta = null;
      if (i > 0) { const v = X.map(r => r[i]); beta = bi * ST.sd(v) / sdy; }
      return { b: bi, se: se[i], t, p: se[i] > 0 ? ST.pT(t, df) : (bi === 0 ? 1 : 0), lo: bi - tc * se[i], hi: bi + tc * se[i], beta, vif: i > 0 ? vifs[i - 1] : null }; });
    const r2 = 1 - sse / sst, dfm = k - 1, F = dfm > 0 ? (r2 / dfm) / ((1 - r2) / df) : NaN;
    return { n, k, df, dfm, coef, r2, adjR2: 1 - (1 - r2) * (n - 1) / df, F, pF: dfm > 0 ? (r2 >= 1 ? 0 : ST.pF(F, dfm, df)) : NaN, rse: Math.sqrt(s2), fitted, resid };
  }

  /* ---------- relative importance: Johnson's (2000) relative weights ---------- */
  // Symmetric eigen-decomposition by cyclic Jacobi rotations: {values, V} with V[i][j] = component i of eigenvector j.
  function symEig(A0){
    const n = A0.length, A = A0.map(r => r.slice()), V = A.map((_, i) => A.map((__, j) => +(i === j)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-24) break;
      for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = A[p][k], b = A[q][k]; A[p][k] = c * a - s * b; A[q][k] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
      }
    }
    return { values: A.map((r, i) => r[i]), V };
  }
  // X: n x p predictors WITHOUT the intercept column, y: n numbers. Raw weights sum to R² of the OLS fit.
  // Returns {weights, rsq} or null when a predictor is constant or the predictors are (nearly) collinear.
  function relativeWeights(X, y){
    const n = y.length, p = X && X[0] ? X[0].length : 0; if (!p || n < p + 2) return null;
    const cols = []; for (let j = 0; j < p; j++) cols.push(X.map(r => r[j])); cols.push(y);
    const Z = cols.map(v => { let m = 0; for (const a of v) m += a / n; let ss = 0; for (const a of v) ss += (a - m) ** 2; const s = Math.sqrt(ss); return s > 1e-10 * (Math.abs(m) + 1) * Math.sqrt(n) ? v.map(a => (a - m) / s) : null; });
    if (Z.some(z => !z)) return null;
    const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
    const Rxx = Z.slice(0, p).map(a => Z.slice(0, p).map(b => dot(a, b))), rxy = Z.slice(0, p).map(a => dot(a, Z[p]));
    const { values, V } = symEig(Rxx);
    if (values.some(v => !(v > 1e-10))) return null;
    // Lambda = Rxx^(1/2); beta = Lambda^(-1) rxy = V diag(1/sqrt e) V' rxy
    const Lam = Rxx.map((_, i) => Rxx.map((__, j) => values.reduce((s, e, k) => s + V[i][k] * Math.sqrt(e) * V[j][k], 0)));
    const vr = values.map((e, k) => V.reduce((s, row, i) => s + row[k] * rxy[i], 0) / Math.sqrt(e));
    const beta = Rxx.map((_, i) => values.reduce((s, e, k) => s + V[i][k] * vr[k], 0));
    const weights = Lam.map(row => row.reduce((s, l, k) => s + l * l * beta[k] * beta[k], 0));
    return { weights, rsq: beta.reduce((s, b) => s + b * b, 0) };
  }
  if (typeof MB !== 'undefined' && MB) { MB.api = MB.api || {}; MB.api.models = { relativeWeights }; }

  /* ---------- binary logistic regression (Newton / IRLS) ---------- */
  // y is 0/1, X includes the intercept. Complete separation is detected exactly: a coefficient vector that classifies
  // every row correctly exists if and only if the maximum-likelihood estimate does not.
  function logit(y, X, maxIter = 60){
    const n = y.length, k = X[0].length, n1 = y.reduce((a, b) => a + b, 0), n0 = n - n1;
    if (!n1 || !n0) return { error: 'oneClass', n, k };
    if (n < k + 1) return { error: 'small', n, k };
    const { Xs, c } = scaleCols(X);
    if (!cholesky(gram(Xs))) return { error: 'collinear', n, k };
    const ll0 = n1 * Math.log(n1 / n) + n0 * Math.log(n0 / n);
    const llOf = eta => { let s = 0; for (let i = 0; i < n; i++) { const e = eta[i]; s += y[i] * e - (e > 0 ? e + Math.log1p(Math.exp(-e)) : Math.log1p(Math.exp(e))); } return s; };
    const etaOf = b => Xs.map(x => { let s = 0; for (let j = 0; j < k; j++) s += x[j] * b[j]; return s; });
    let b = new Array(k).fill(0), eta = etaOf(b), ll = llOf(eta), converged = false, separated = false, iter = 0, inv = null;
    for (; iter < maxIter; iter++) {
      const pr = eta.map(e => 1 / (1 + Math.exp(-e))), g = new Array(k).fill(0);
      for (let i = 0; i < n; i++) { const d = y[i] - pr[i]; for (let j = 0; j < k; j++) g[j] += Xs[i][j] * d; }
      const L = cholesky(gram(Xs, pr.map(q => q * (1 - q))), 1e-14); if (!L) break;
      const step = cholSolve(L, g); let t = 1, nb, ne, nl;
      for (let h = 0; h < 30; h++) { nb = b.map((v, j) => v + t * step[j]); ne = etaOf(nb); nl = llOf(ne); if (nl >= ll - 1e-12) break; t /= 2; }
      const gain = nl - ll; b = nb; eta = ne; ll = nl;
      if (y.every((v, i) => v ? eta[i] > 0 : eta[i] < 0)) { separated = true; break; }
      if (Math.abs(gain) < 1e-10 * (1 + Math.abs(ll)) && Math.max(...step.map(s => Math.abs(t * s))) < 1e-6 * (1 + Math.max(...b.map(Math.abs)))) { converged = true; iter++; break; }
    }
    if (separated) return { error: 'separation', n, k, n1, n0 };
    const pr = eta.map(e => 1 / (1 + Math.exp(-e)));
    inv = spdInverse(gram(Xs, pr.map(q => q * (1 - q))), 1e-14);
    if (!inv) return { error: 'unstable', n, k, n1, n0 };
    const coef = b.map((bs, i) => { const bi = bs / c[i], se = Math.sqrt(inv[i][i]) / c[i], z = bi / se;
      return { b: bi, se, z, p: ST.pChi(z * z, 1), or: Math.exp(bi), orLo: Math.exp(bi - Z95 * se), orHi: Math.exp(bi + Z95 * se), lo: bi - Z95 * se, hi: bi + Z95 * se }; });
    let hit = 0, tp = 0, tn = 0; for (let i = 0; i < n; i++) { const yh = pr[i] >= .5 ? 1 : 0; if (yh === y[i]) { hit++; yh ? tp++ : tn++; } }
    const lr = 2 * (ll - ll0), dfm = k - 1;
    // Fitted probabilities numerically at 0 or 1 without full separation: estimates exist but are not trustworthy.
    const quasi = !converged || eta.some(e => Math.abs(e) > 25);
    return { n, k, n1, n0, dfm, coef, ll, ll0, mcfadden: 1 - ll / ll0, lr, pLR: dfm > 0 ? ST.pChi(lr, dfm) : NaN, accuracy: hit / n, sens: tp / n1, spec: tn / n0,
      baseRate: Math.max(n1, n0) / n, converged, quasi, iter, prob: pr };
  }

  /* ---------- equal variances and post-hoc comparisons ---------- */
  const median = a => ST.q([...a].sort((x, y) => x - y), .5);
  // Brown–Forsythe: one-way ANOVA on absolute deviations from each group's median (Levene's test, median-centred).
  function brownForsythe(gs){
    const Z = gs.map(g => { const m = median(g); return g.map(x => Math.abs(x - m)); }), N = Z.reduce((s, g) => s + g.length, 0), k = Z.length;
    if (k < 2 || N - k < 1) return null;
    const gm = ST.mean(Z.flat()); let ssb = 0, ssw = 0;
    for (const g of Z) { const m = ST.mean(g); ssb += g.length * (m - gm) ** 2; for (const x of g) ssw += (x - m) ** 2; }
    if (!(ssw > 0)) return { W: ssb > 0 ? Infinity : NaN, df1: k - 1, df2: N - k, p: ssb > 0 ? 0 : NaN };
    const W = (ssb / (k - 1)) / (ssw / (N - k));
    return { W, df1: k - 1, df2: N - k, p: ST.pF(W, k - 1, N - k) };
  }
  // Mann–Whitney U of a against b: normal approximation with tie correction and continuity correction (SciPy's "asymptotic" method).
  function mannWhitney(a, b){
    const n1 = a.length, n2 = b.length, N = n1 + n2, { r, ties } = ST.rank(a.concat(b));
    let R1 = 0; for (let i = 0; i < n1; i++) R1 += r[i];
    const U = R1 - n1 * (n1 + 1) / 2, mu = n1 * n2 / 2; let T = 0; for (const t of ties) T += t ** 3 - t;
    const sd = Math.sqrt(n1 * n2 / 12 * ((N + 1) - T / (N * (N - 1))));
    if (!(sd > 0)) return { U, z: 0, p: 1, rb: 0 };
    const d = U - mu, z = (d - Math.sign(d) * .5) / sd;
    return { U, z: Math.abs(d) <= .5 ? 0 : z, p: Math.abs(d) <= .5 ? 1 : ST.pChi(z * z, 1), rb: 2 * U / (n1 * n2) - 1 };
  }
  // Holm step-down adjustment.
  function holm(ps){
    const m = ps.length, o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), adj = new Array(m); let mx = 0;
    o.forEach(([p, i], j) => { mx = Math.max(mx, Math.min(1, (m - j) * p)); adj[i] = mx; });
    return adj;
  }
  // groups: [[name, values], …]. method 'welch' (difference of means, CI) or 'mw' (difference of medians).
  function posthoc(groups, method){
    const rows = [];
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const [ga, a] = groups[i], [gb, b] = groups[j];
      if (method === 'mw') { const t = mannWhitney(a, b); rows.push({ a: ga, b: gb, n1: a.length, n2: b.length, diff: median(a) - median(b), stat: t.z, U: t.U, p: t.p, es: t.rb }); }
      else { const t = ST.welch(a, b), diff = ST.mean(a) - ST.mean(b), se = Math.sqrt(ST.vari(a) / a.length + ST.vari(b) / b.length), tc = se > 0 ? ST.tCrit(t.df) : NaN;
        rows.push({ a: ga, b: gb, n1: a.length, n2: b.length, diff, stat: t.t, df: t.df, p: t.p, es: t.d, lo: diff - tc * se, hi: diff + tc * se }); }
    }
    const adj = holm(rows.map(r => r.p)); rows.forEach((r, i) => r.padj = adj[i]);
    return rows;
  }

  /* ---------- interface ---------- */
  const NUM_T = ['numeric', 'scale', 'nps'];
  let mType = 'ols', mY = null, mPreds = null, mCut = null, mEvent = null, mRes = null, phG = null, phY = null;
  const levelsOf = c => { const m = new Map(); c.raw.forEach(v => { if (v !== '') m.set(v, (m.get(v) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]); };
  const numCols = () => S.cols.filter(c => NUM_T.includes(c.type) && c.num && new Set(vals(c)).size >= 2);
  const catCols = max => S.cols.filter(c => { if (c.type !== 'categorical') return false; const k = levelsOf(c).length; return k >= 2 && k <= max; });
  const byName = n => S.cols.find(c => c.name === n);
  const idx = c => S.cols.indexOf(c);
  const q = s => '«' + esc(s) + '»';
  const num = (x, d) => `<span class="num">${f(x, d)}</span>`;
  const td = (x, d) => `<td class="n" style="white-space:nowrap">${f(x, d)}</td>`;
  const opts = (cols, sel) => cols.map(c => `<option value="${idx(c)}"${c.name === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  const coefName = c => c.pred == null ? 'الثابت' : c.level != null ? `${esc(c.label)}: ${esc(c.level)} <span class="muted small">(مقابل ${esc(c.ref)})</span>` : esc(c.label);
  const coefText = c => c.level != null ? `${q(c.label)} = ${q(c.level)} مقارنةً بـ${q(c.ref)}` : q(c.label);
  const big = x => !isFinite(x) ? '—' : Math.abs(x) >= 1000 ? '> 999' : f(x, 2);

  function defaultCut(c){ const xs = [...new Set(vals(c))].sort((a, b) => a - b), md = median(vals(c)); return xs.find(v => v >= md && v > xs[0]) ?? xs[xs.length - 1]; }
  // Keeps the stored choices valid for the current table.
  function sync(){
    const nums = numCols(), outs = mType === 'ols' ? nums : catCols(2).concat(nums);
    if (!outs.some(c => c.name === mY)) { mY = (outs.find(c => c.type === 'nps') || outs[0] || {}).name || null; mCut = null; mEvent = null; mRes = null; }
    const pc_ = predCols();
    if (!mPreds) mPreds = new Set(pc_.filter(c => c.type !== 'scale').slice(0, 2).map(c => c.name));
    mPreds = new Set(pc_.filter(c => mPreds.has(c.name)).map(c => c.name));
    const y = byName(mY);
    if (mType === 'logit' && y) { if (y.num) { if (mCut == null || !isFinite(mCut)) mCut = defaultCut(y); } else { const lv = levelsOf(y).map(l => l[0]); if (!lv.includes(mEvent)) mEvent = lv[lv.length - 1]; } }
    const gs = catCols(10);
    if (!gs.some(c => c.name === phG)) phG = (gs[0] || {}).name || null;
    if (!nums.some(c => c.name === phY)) phY = (nums.find(c => c.type === 'numeric' && !/(مدة|مده|زمن|duration|seconds)/i.test(c.name)) || nums[0] || {}).name || null;
  }
  const predCols = () => catCols(12).concat(numCols()).filter(c => c.name !== mY);

  function runModel(){
    const y = byName(mY), P = predCols().filter(c => mPreds.has(c.name));
    if (!y) return { msg: 'لا يوجد متغير ناتج صالح.' };
    if (!P.length) return { msg: 'اختر متنبئاً واحداً على الأقل.' };
    let yv, event = null;
    if (mType === 'ols') yv = y.num;
    else if (y.num) { yv = y.num.map(v => v == null ? null : v >= mCut ? 1 : 0); event = { cut: mCut }; }
    else { yv = y.raw.map(v => v === '' ? null : v === mEvent ? 1 : 0); event = { level: mEvent, other: (levelsOf(y).find(l => l[0] !== mEvent) || [''])[0] }; }
    const D = buildDesign(yv, P.map(c => c.num ? { name: c.name, kind: 'num', x: c.num } : { name: c.name, kind: 'cat', x: c.raw }));
    const base = { type: mType, y: y.name, yOrd: y.type !== 'numeric', event, total: S.n, n: D.n, dropped: D.dropped, ordPreds: P.filter(c => c.type === 'scale' || c.type === 'nps').map(c => c.name) };
    if (D.error) return { ...base, msg: `المتنبئ ${q(D.name)} لا يتغيّر في الصفوف المكتملة (<span class="num">n = ${D.n}</span>)، فلا يمكن تقدير أثره. احذفه من النموذج.` };
    const fit = mType === 'ols' ? ols(D.y, D.X) : logit(D.y, D.X);
    if (fit.error) return { ...base, msg: ERR[fit.error](fit) };
    let rw = null;
    if (mType === 'ols' && D.cols.length > 2) {
      const w = relativeWeights(D.X.map(r => r.slice(1)), D.y);
      if (w && w.rsq > 0) {
        const by = new Map();
        D.cols.slice(1).forEach((c, i) => { const e = by.get(c.pred) || { name: c.pred, w: 0, k: 0 }; e.w += w.weights[i]; e.k++; by.set(c.pred, e); });
        rw = { rsq: w.rsq, items: [...by.values()].sort((a, b) => b.w - a.w) };
      }
    }
    return { ...base, cols: D.cols, fit, rw, vifs: mType === 'logit' ? vif(D.X) : fit.coef.slice(1).map(c => c.vif) };
  }
  const ERR = {
    small: r => `عدد الصفوف المكتملة (<span class="num">n = ${r.n}</span>) لا يكفي لتقدير <span class="num">${r.k}</span> معاملات. قلّل المتنبئات أو استخدم بيانات أكثر.`,
    collinear: () => 'تعذّر التقدير: بعض المتنبئات مترابطة ترابطاً خطياً تاماً (أحدها يُحسب تماماً من البقية). احذف المتنبئ المكرر ثم أعد المحاولة.',
    constantY: () => 'المتغير الناتج لا يتغيّر في الصفوف المكتملة، فلا يوجد تباين يُفسَّر.',
    oneClass: () => 'كل الصفوف المكتملة تقع في فئة واحدة من الناتج. غيّر نقطة القطع أو اختر ناتجاً آخر.',
    separation: () => 'فصل تام: المتنبئات المختارة تفصل فئتي الناتج دون أي خطأ، فلا توجد تقديرات محدودة للمعاملات. احذف المتنبئ المسبب للفصل أو ادمج الفئات الصغيرة.',
    unstable: () => 'تعذّر حساب الأخطاء المعيارية: التقديرات غير مستقرة عددياً (فصل شبه تام على الأرجح).'
  };

  function residPlot(fit){
    const W = 320, H = 170, pad = 10, n = fit.fitted.length, stepN = Math.max(1, Math.ceil(n / 800));
    let x0 = Infinity, x1 = -Infinity, m = 0;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, fit.fitted[i]); x1 = Math.max(x1, fit.fitted[i]); m = Math.max(m, Math.abs(fit.resid[i])); }
    if (!(x1 > x0) || !(m > 0)) return '';
    let pts = '';
    for (let i = 0; i < n; i += stepN) pts += `<circle cx="${(pad + (W - 2 * pad) * (fit.fitted[i] - x0) / (x1 - x0)).toFixed(1)}" cy="${(H / 2 - (H / 2 - pad) * fit.resid[i] / m).toFixed(1)}" r="2.2"/>`;
    return `<div><h3>البواقي مقابل القيم المتوقعة</h3>
     <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="رسم انتشار البواقي مقابل القيم المتوقعة" style="width:100%;max-width:460px;height:auto;display:block;direction:ltr">
      <line x1="${pad}" x2="${W - pad}" y1="${H / 2}" y2="${H / 2}" stroke="var(--muted)" stroke-dasharray="4 3"/><g fill="var(--s1)" fill-opacity=".45">${pts}</g></svg>
     <div class="haxis" style="max-width:460px"><span>${f(x0)}</span><span>القيمة المتوقعة</span><span>${f(x1)}</span></div>
     <p class="muted small">المحور الرأسي: البواقي من <span class="num">${f(-m)}</span> إلى <span class="num">${f(m)}</span>، والخط المتقطع عند الصفر. انتشار عشوائي متساوٍ حول الخط يدعم افتراضي الخطية وتجانس التباين؛ شكل القمع أو الانحناء يضعفهما.${stepN > 1 ? ' عُرضت عيّنة منتظمة من النقاط.' : ''}</p></div>`;
  }

  function nLine(r){ return `استُخدم <span class="num">${r.n}</span> صفاً مكتملاً من <span class="num">${r.total}</span>${r.dropped ? ` (استُبعد <span class="num">${r.dropped}</span> صفاً فيه قيمة مفقودة في أحد متغيرات النموذج)` : ''}.`; }
  function vifWarn(r){
    const bad = r.cols.slice(1).filter((c, i) => r.vifs[i] > 5);
    return bad.length ? `<p><span class="pill warn">يحتاج مراجعة</span> تضخم التباين (VIF) أعلى من 5 في: ${bad.map(coefText).join('، ')}. هذه المتنبئات متداخلة فيما بينها، فمعاملاتها وأخطاؤها المعيارية غير مستقرة.</p>` : '';
  }
  function sigList(r, word){
    const s = r.cols.map((c, i) => [c, r.fit.coef[i]]).slice(1).filter(x => x[1].p < .05);
    if (!s.length) return 'لا يظهر لأي متنبئ ارتباط دال إحصائياً بالناتج عند مستوى 0.05 بعد ضبط بقية المتنبئات.';
    return 'بعد ضبط بقية المتنبئات: ' + s.map(([c, k]) => word(c, k)).join('؛ ') + '.';
  }

  function olsHTML(r){
    const m = r.fit, rows = r.cols.map((c, i) => { const k = m.coef[i]; return `<tr><td>${coefName(c)}</td>${td(k.b, 3)}${td(k.se, 3)}${td(k.t)}<td class="n" style="white-space:nowrap">${pf(k.p)}</td><td class="n" style="white-space:nowrap">${f(k.lo, 3)} – ${f(k.hi, 3)}</td>${i ? td(k.beta, 3) : '<td class="n muted">—</td>'}${i ? `<td class="n" style="white-space:nowrap">${big(k.vif)}</td>` : '<td class="n muted">—</td>'}</tr>`; }).join('');
    const sent = sigList(r, (c, k) => c.level != null ? `متوسط ${q(r.y)} عند ${coefText(c)} ${k.b > 0 ? 'أعلى' : 'أقل'} بمقدار ${num(Math.abs(k.b))}` : `كل زيادة بمقدار وحدة في ${q(c.label)} يقابلها ${k.b > 0 ? 'ارتفاع' : 'انخفاض'} متوقع قدره ${num(Math.abs(k.b))} في ${q(r.y)}`);
    return `<p><span class="stat">R² = ${f(m.r2, 3)}, adj. R² = ${f(m.adjR2, 3)}, F(${m.dfm}, ${m.df}) = ${f(m.F)}, ${pstr(m.pF)}, RSE = ${f(m.rse, 3)}, n = ${m.n}</span></p>
     <p>يفسّر النموذج ${num(100 * m.r2, 1)}% من تباين ${q(r.y)} (المعدَّل: ${num(100 * m.adjR2, 1)}%)، ${m.pF < .05 ? 'وهو أفضل من نموذج بلا متنبئات بدلالة إحصائية' : 'ولا يختلف بدلالة إحصائية عن نموذج بلا متنبئات'}. ${sent}</p>
     <div class="scroll"><table><thead><tr><th>الحد</th><th class="n">B</th><th class="n">SE</th><th class="n">t</th><th class="n">p</th><th class="n">95% CI</th><th class="n">β</th><th class="n">VIF</th></tr></thead><tbody>${rows}</tbody></table></div>
     ${vifWarn(r)}${rwHTML(r)}${residPlot(m)}
     <p class="muted small">${nLine(r)} B معامل غير معياري بوحدات الناتج، وβ معامل معياري. المتغير الفئوي يُرمَّز بمتغيرات وهمية مقابل فئته الأكثر تكراراً.${r.yOrd || r.ordPreds.length ? ' عوملت المقاييس الترتيبية هنا كأنها رقمية متساوية المسافات، وهذا تقريب.' : ''}</p>
     <p class="muted small">الافتراضات: علاقة خطية، استقلال المشاهدات، تجانس تباين البواقي واعتدالها تقريباً. المعاملات تصف اقتراناً إحصائياً في هذه البيانات ولا تثبت علاقة سببية، والنموذج لا يختبر التفاعلات ولا العلاقات غير الخطية ولا يعالج القيم المتطرفة.</p>`;
  }
  function rwHTML(r){
    if (!r.rw) return r.cols.length > 2 ? '<p class="muted small">تعذّر حساب الأهمية النسبية: المتنبئات مترابطة ترابطاً شبه تام.</p>' : '';
    const t = r.rw.rsq, mx = Math.max(...r.rw.items.map(e => e.w), 1e-12), rows = r.rw.items.map(e => { const v = Math.max(0, Math.min(100, 100 * e.w / t)); return `<div class="brow"><div class="blab">${esc(e.name)}${e.k > 1 ? ` <span class="muted small">(${e.k} متغيرات وهمية)</span>` : ''}</div><div class="btrack"><div class="bfill" style="width:${Math.max(0, 100 * e.w / mx).toFixed(1)}%"></div></div><div class="bval"><span class="num">${f(v, 1)}%</span></div></div>`; }).join('');
    return `<div><h3>الأهمية النسبية للمتنبئات</h3>
     <p class="muted small">أوزان جونسون النسبية (Johnson, 2000): تقسّم R² = <span class="stat">${f(t, 3)}</span> على المتنبئات مع مراعاة ترابطها، ومجموعها 100%. تصف نصيب كل متنبئ من التباين المفسَّر في هذه البيانات، لا أثره السببي، وهي تقريب عند الترابط الشديد. وزن المتغير الفئوي مجموع أوزان متغيراته الوهمية، وهذا تقريب شائع.</p>
     <div class="bars">${rows}</div></div>`;
  }
  function logitHTML(r){
    const m = r.fit, ev = r.event.level != null ? `${q(r.y)} = ${q(r.event.level)} (مقابل ${q(r.event.other)})` : `${q(r.y)} ≥ <span class="num">${f(r.event.cut, Number.isInteger(r.event.cut) ? 0 : 2)}</span>`;
    const rows = r.cols.map((c, i) => { const k = m.coef[i]; return `<tr><td>${coefName(c)}</td>${td(k.b, 3)}${td(k.se, 3)}${td(k.z)}<td class="n" style="white-space:nowrap">${pf(k.p)}</td><td class="n" style="white-space:nowrap">${i ? big(k.or) : '—'}</td><td class="n" style="white-space:nowrap">${i ? big(k.orLo) + ' – ' + big(k.orHi) : '—'}</td><td class="n" style="white-space:nowrap">${i ? big(r.vifs[i - 1]) : '—'}</td></tr>`; }).join('');
    const sent = sigList(r, (c, k) => `${c.level != null ? coefText(c) + ' يقابله' : 'كل زيادة بمقدار وحدة في ' + q(c.label) + ' يقابلها'} ${k.or > 1 ? 'ارتفاع' : 'انخفاض'} في أرجحية الحدث (نسبة الأرجحية ${num(k.or)})`);
    const epv = Math.min(m.n1, m.n0) / Math.max(1, m.dfm);
    return `<p>الحدث المنمذَج: ${ev}. وقع في <span class="num">${m.n1}</span> صفاً من <span class="num">${m.n}</span> (${pc(m.n1 / m.n)}).</p>
     <p><span class="stat">McFadden R² = ${f(m.mcfadden, 3)}, LR χ²(${m.dfm}) = ${f(m.lr)}, ${pstr(m.pLR)}, n = ${m.n}</span></p>
     <p>${m.pLR < .05 ? 'النموذج أفضل من نموذج بلا متنبئات بدلالة إحصائية' : 'النموذج لا يختلف بدلالة إحصائية عن نموذج بلا متنبئات'}. يصنّف ${pc(m.accuracy)} من الصفوف تصنيفاً صحيحاً عند عتبة 0.5 (حساسية ${pc(m.sens)}، نوعية ${pc(m.spec)})، مقابل ${pc(m.baseRate)} لو خُمّنت الفئة الأكثر تكراراً دائماً. ${sent}</p>
     ${m.quasi ? '<p><span class="pill bad">غير مستوفى</span> التقديرات غير مستقرة: بعض الاحتمالات المتوقعة تكاد تساوي 0 أو 1 (فصل شبه تام على الأرجح) أو لم تتقارب الخوارزمية. لا تعتمد على المعاملات ولا على نسب الأرجحية أدناه.</p>' : ''}
     ${epv < 10 ? `<p><span class="pill warn">يحتاج مراجعة</span> عدد حالات الفئة الأقل لكل معامل هو <span class="num">${f(epv, 1)}</span> (أقل من 10)، فالتقديرات قد تكون متحيّزة وفترات الثقة واسعة.</p>` : ''}
     <div class="scroll"><table><thead><tr><th>الحد</th><th class="n">B</th><th class="n">SE</th><th class="n">z</th><th class="n">p</th><th class="n">OR</th><th class="n">95% CI (OR)</th><th class="n">VIF</th></tr></thead><tbody>${rows}</tbody></table></div>
     ${vifWarn(r)}
     <p class="muted small">${nLine(r)} OR نسبة الأرجحية: أكبر من 1 تعني أرجحية أعلى للحدث، وهي ليست نسبة احتمالات. اختبار المعاملات اختبار والد (z)، وتقاربت الخوارزمية بعد <span class="num">${m.iter}</span> دورات. دقة التصنيف محسوبة على البيانات نفسها التي قُدّر منها النموذج، فهي متفائلة.${r.ordPreds.length ? ' عوملت المقاييس الترتيبية كمتنبئات رقمية متساوية المسافات، وهذا تقريب.' : ''}</p>
     <p class="muted small">الافتراضات: استقلال المشاهدات وعلاقة خطية بين المتنبئات الرقمية ولوغاريتم الأرجحية. النتائج اقتران إحصائي لا يثبت علاقة سببية، وتحويل ناتج رقمي إلى فئتين يضيّع جزءاً من المعلومات.</p>`;
  }
  const modelHTML = r => r.msg ? `<p>${r.msg}</p>` : r.type === 'ols' ? olsHTML(r) : logitHTML(r);

  function modelSheet(){
    const nums = numCols(), outs = mType === 'ols' ? nums : catCols(2).concat(nums), y = byName(mY), preds = predCols();
    if (!outs.length) return `<div class="sheet"><h2>نموذج انحدار</h2><p class="muted">لا يوجد في الجدول عمود رقمي أو مقياس يصلح ناتجاً لنموذج انحدار.</p></div>`;
    let extra = '';
    if (mType === 'logit' && y) extra = y.num
      ? `<label for="models-cut">الحدث: القيمة ≥</label><input type="number" id="models-cut" step="any" value="${mCut}" style="width:100px">`
      : `<label for="models-event">الحدث</label><select id="models-event">${levelsOf(y).map(([l]) => `<option value="${esc(l)}"${l === mEvent ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    return `<div class="sheet"><h2>نموذج انحدار</h2>
     <p class="muted small">يقدّر ارتباط عدة متنبئات بناتج واحد في آن واحد، فيُظهر ما يبقى من ارتباط كل متنبئ بعد ضبط البقية. الحذف صفّي: يُستبعد كل صف فيه قيمة مفقودة في أي متغير مختار.</p>
     <div class="row"><label for="models-type">نوع النموذج</label><select id="models-type"><option value="ols"${mType === 'ols' ? ' selected' : ''}>انحدار خطي متعدد (ناتج رقمي)</option><option value="logit"${mType === 'logit' ? ' selected' : ''}>انحدار لوجستي ثنائي (ناتج من فئتين)</option></select></div>
     <div class="row"><label for="models-y">الناتج</label><select id="models-y">${opts(outs, mY)}</select>${extra}</div>
     <div><div class="small" id="models-plab">المتنبئات</div><div class="row" role="group" aria-labelledby="models-plab" style="gap:6px">${preds.length ? preds.map(c => `<label class="pill" style="cursor:pointer;white-space:normal" for="models-p-${idx(c)}"><input type="checkbox" id="models-p-${idx(c)}" data-models-pred="${idx(c)}"${mPreds.has(c.name) ? ' checked' : ''}> ${esc(c.name)} <span class="muted">${c.num ? 'رقمي' : 'فئوي'}</span></label>`).join('') : '<span class="muted">لا توجد أعمدة تصلح متنبئات.</span>'}</div></div>
     <div class="row"><button class="primary" id="models-run">قدّر النموذج</button><span class="muted small" id="models-count">عدد المتنبئات المختارة: <span class="num">${mPreds.size}</span></span></div>
     <div id="models-out" style="display:flex;flex-direction:column;gap:12px">${mRes ? modelHTML(mRes) : '<p class="muted">اختر الناتج والمتنبئات ثم اضغط «قدّر النموذج».</p>'}</div></div>`;
  }

  function groupsOf(g, y){ const m = new Map(); for (let i = 0; i < S.n; i++) { const a = g.raw[i], v = y.num[i]; if (a === '' || v == null) continue; if (!m.has(a)) m.set(a, []); m.get(a).push(v); } return [...m]; }
  function posthocSheet(){
    const gs = catCols(10), ys = numCols(), g = byName(phG), y = byName(phY);
    if (!g || !y) return `<div class="sheet"><h2>مقارنة المجموعات زوجاً زوجاً</h2><p class="muted">نحتاج عموداً فئوياً (من 2 إلى 10 فئات) وعموداً رقمياً أو مقياساً.</p></div>`;
    const all = groupsOf(g, y), use = all.filter(x => x[1].length >= 3).sort((a, b) => b[1].length - a[1].length), skipped = all.length - use.length, mw = y.type === 'scale';
    let body;
    if (use.length < 2) body = '<p class="muted">نحتاج مجموعتين على الأقل في كل منهما 3 مشاهدات.</p>';
    else {
      const bf = brownForsythe(use.map(x => x[1])), rows = posthoc(use, mw ? 'mw' : 'welch'), sig = rows.filter(r => r.padj < .05);
      const desc = use.map(([n, v]) => { const d = ST.desc(v); return `<tr><td>${esc(n)}</td><td class="n" style="white-space:nowrap">${d.n}</td>${td(d.mean)}${td(d.median)}${td(d.sd)}</tr>`; }).join('');
      const bfTxt = !bf || !isFinite(bf.p) ? '<p class="muted">تعذّر حساب اختبار تجانس التباين: لا يوجد تباين داخل المجموعات.</p>'
        : `<p><span class="stat">Brown–Forsythe F(${bf.df1}, ${bf.df2}) = ${f(bf.W)}, ${pstr(bf.p)}</span></p><p>${bf.p < .05 ? 'تباين المجموعات غير متجانس بدلالة إحصائية، فالاختبارات التي تفترض تساوي التباين (مثل تحليل التباين التقليدي) غير مناسبة هنا.' : 'لا دليل على اختلاف تباين المجموعات. عدم الدلالة لا يثبت التساوي، خاصة مع مجموعات صغيرة.'}${mw ? '' : ' المقارنات أدناه تستخدم اختبار ت لويلش الذي لا يفترض تساوي التباين.'}</p>`;
      const tr = rows.slice().sort((a, b) => a.padj - b.padj || a.p - b.p).map(r => `<tr><td>${esc(r.a)} − ${esc(r.b)}</td><td class="n" style="white-space:nowrap">${r.n1} / ${r.n2}</td>${td(r.diff)}${mw ? '' : `<td class="n" style="white-space:nowrap">${f(r.lo)} – ${f(r.hi)}</td>`}${td(r.stat)}<td class="n" style="white-space:nowrap">${pf(r.p)}</td><td class="n" style="white-space:nowrap">${pf(r.padj)}</td>${td(r.es)}</tr>`).join('');
      body = `<div class="scroll"><table><thead><tr><th>المجموعة</th><th class="n">n</th><th class="n">المتوسط</th><th class="n">الوسيط</th><th class="n">الانحراف</th></tr></thead><tbody>${desc}</tbody></table></div>
       <h3>تجانس التباين</h3>${bfTxt}
       <h3>المقارنات الزوجية</h3>
       <p>${sig.length ? `عدد المقارنات <span class="num">${rows.length}</span>، والدال منها إحصائياً بعد تصحيح هولم <span class="num">${sig.length}</span>: ${sig.slice().sort((a, b) => a.padj - b.padj).slice(0, 4).map(r => `${q(r.a)} ${r.diff > 0 || (r.diff === 0 && r.stat > 0) ? 'أعلى من' : 'أقل من'} ${q(r.b)}`).join('، ')}${sig.length > 4 ? ' وغيرها' : ''}.` : `لا فرق دال إحصائياً بين أي مجموعتين بعد تصحيح هولم (عدد المقارنات <span class="num">${rows.length}</span>).`}</p>
       <div class="scroll"><table><thead><tr><th>المقارنة</th><th class="n">n</th><th class="n">${mw ? 'فرق الوسيطين' : 'فرق المتوسطين'}</th>${mw ? '' : '<th class="n">95% CI</th>'}<th class="n">${mw ? 'z' : 't'}</th><th class="n">p</th><th class="n">p (Holm)</th><th class="n">${mw ? 'r' : 'd'}</th></tr></thead><tbody>${tr}</tbody></table></div>
       <p class="muted small">${mw ? 'الناتج مقياس ترتيبي، فاستُخدم اختبار مان–ويتني لكل زوج بالتقريب الطبيعي مع تصحيح التعادلات وتصحيح الاتصال (وليس القيمة الدقيقة)، وr هو معامل الارتباط الثنائي للرتب. فرق الوسيطين وصفي وقد يساوي صفراً مع أن التوزيعين مختلفان.' : 'استُخدم اختبار ت لويلش لكل زوج، وd هو حجم الأثر لكوهين، وفترة الثقة للفرق غير مصححة للمقارنات المتعددة.'} تصحيح هولم يضبط احتمال الخطأ من النوع الأول عبر كل المقارنات. هذه ليست طريقة غيمز–هاول أو توكي، والنتائج فروق وصفية بين المجموعات لا تثبت سببية.${skipped ? ` استُبعدت <span class="num">${skipped}</span> فئة فيها أقل من 3 مشاهدات.` : ''}</p>`;
    }
    return `<div class="sheet"><h2>مقارنة المجموعات زوجاً زوجاً</h2>
     <p class="muted small">بعد اختبار عام يدل على فرق بين المجموعات (تحليل التباين أو كروسكال–واليس في تبويب العلاقات)، تبيّن هذه المقارنات أي المجموعات تختلف عن أيّها، مع اختبار براون–فورسايث لتجانس التباين.</p>
     <div class="row"><label for="models-phg">المجموعات</label><select id="models-phg">${opts(gs, phG)}</select><label for="models-phy">الناتج</label><select id="models-phy">${opts(ys, phY)}</select></div>
     ${body}</div>`;
  }

  function html(){ sync(); return modelSheet() + posthocSheet(); }
  function refresh(){
    const p = document.getElementById('p-models'); if (!p) return;
    const act = document.activeElement && document.activeElement.id; p.innerHTML = html();
    if (act) { const e = document.getElementById(act); if (e) e.focus({ preventScroll: true }); }
  }

  addModule({
    id: 'models', label: 'النماذج', mode: 'table', after: 'rel',
    render: html,
    onAnalyze(){ mRes = null; },
    click(t){
      if (t.id !== 'models-run') return false;
      sync(); mRes = runModel(); refresh(); return true;
    },
    change(t){
      const id = t.id || '';
      if (t.dataset && t.dataset.modelsPred != null) {
        const c = S.cols[+t.dataset.modelsPred]; if (!c) return true;
        t.checked ? mPreds.add(c.name) : mPreds.delete(c.name); mRes = null; refresh(); return true;
      }
      if (!id.startsWith('models-')) return false;
      const col = () => (S.cols[+t.value] || {}).name || null;
      if (id === 'models-type') { mType = t.value === 'logit' ? 'logit' : 'ols'; mCut = null; mEvent = null; mRes = null; }
      else if (id === 'models-y') { mY = col(); mCut = null; mEvent = null; mRes = null; }
      else if (id === 'models-cut') { const v = parseFloat(t.value); mCut = isFinite(v) ? v : null; mRes = null; }
      else if (id === 'models-event') { mEvent = t.value; mRes = null; }
      else if (id === 'models-phg') phG = col();
      else if (id === 'models-phy') phY = col();
      else return false;
      refresh(); return true;
    },
    report(){ return mRes && !mRes.msg ? `<section><h2>${mRes.type === 'ols' ? 'نموذج الانحدار الخطي' : 'نموذج الانحدار اللوجستي'}: ${esc(mRes.y)}</h2>${modelHTML(mRes)}</section>` : ''; }
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = { relativeWeights, symEig, cholesky, cholSolve, spdInverse, buildDesign, vif, ols, logit, brownForsythe, mannWhitney, holm, posthoc };
})();
