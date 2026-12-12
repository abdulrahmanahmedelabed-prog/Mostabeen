// التحليل العاملي الاستكشافي: Pearson correlations, KMO, Bartlett, eigenvalues (Jacobi), Kaiser + Horn's parallel analysis,
// principal components / principal-axis extraction, Kaiser-normalised varimax, Cronbach's alpha per factor.
// Ordinal items are treated as interval (Pearson, not polychoric). Exploratory only.
(function(){
  /* ================= pure numerics (exported for tests) ================= */
  const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));

  // Pearson correlation matrix of the columns of M (rows = cases, no missing values).
  // corr() on a row-major flat buffer: identical arithmetic, in the same order, without an array per row.
  function corrFlat(F, n, p){
    const mu = new Array(p).fill(0), sd = new Array(p).fill(0), R = zeros(p, p);
    for (let i = 0, o = 0; i < n; i++, o += p) for (let j = 0; j < p; j++) mu[j] += F[o + j] / n;
    for (let i = 0, o = 0; i < n; i++, o += p) for (let j = 0; j < p; j++){ const dj = F[o + j] - mu[j], Rj = R[j]; for (let k = j; k < p; k++) Rj[k] += dj * (F[o + k] - mu[k]); }
    for (let j = 0; j < p; j++) sd[j] = Math.sqrt(R[j][j]);
    for (let j = 0; j < p; j++) for (let k = j; k < p; k++){ const v = j === k ? 1 : R[j][k] / (sd[j] * sd[k]); R[j][k] = R[k][j] = v; }
    return R;
  }
  function corr(M){
    const n = M.length, p = M[0].length, mu = new Array(p).fill(0), sd = new Array(p).fill(0), R = zeros(p, p);
    for (const r of M) for (let j = 0; j < p; j++) mu[j] += r[j] / n;
    for (const r of M) for (let j = 0; j < p; j++){ const dj = r[j] - mu[j]; for (let k = j; k < p; k++) R[j][k] += dj * (r[k] - mu[k]); }
    for (let j = 0; j < p; j++) sd[j] = Math.sqrt(R[j][j]);
    for (let j = 0; j < p; j++) for (let k = j; k < p; k++){ const v = j === k ? 1 : R[j][k] / (sd[j] * sd[k]); R[j][k] = R[k][j] = v; }
    return R;
  }

  // Symmetric eigen-decomposition by cyclic Jacobi rotations. Values descending; vectors[j] is the j-th eigenvector.
  function jacobi(A0){
    const n = A0.length, A = A0.map(r => r.slice()), V = zeros(n, n);
    for (let i = 0; i < n; i++) V[i][i] = 1;
    for (let sweep = 0; sweep < 100; sweep++){
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-22) break;
      for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++){
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++){ const akp = A[k][p], akq = A[k][q]; A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++){ const apk = A[p][k], aqk = A[q][k]; A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++){ const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
      }
    }
    const ord = A.map((_, i) => i).sort((a, b) => A[b][b] - A[a][a]);
    return { values: ord.map(i => A[i][i]), vectors: ord.map(i => V.map(r => r[i])) };
  }

  // Gauss-Jordan inverse with partial pivoting; null when the matrix is (numerically) singular.
  function invert(A0){
    const n = A0.length, A = A0.map((r, i) => r.concat(Array.from({ length: n }, (_, j) => +(i === j))));
    for (let c = 0; c < n; c++){
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) < 1e-10) return null;
      [A[c], A[piv]] = [A[piv], A[c]];
      const d = A[c][c]; for (let k = 0; k < 2 * n; k++) A[c][k] /= d;
      for (let r = 0; r < n; r++) if (r !== c){ const m = A[r][c]; if (m) for (let k = 0; k < 2 * n; k++) A[r][k] -= m * A[c][k]; }
    }
    return A.map(r => r.slice(n));
  }

  // Kaiser-Meyer-Olkin sampling adequacy: overall and per item (MSA). Needs the inverse of R.
  function kmo(R, inv){
    inv = inv || invert(R); if (!inv) return null;
    const p = R.length, msa = []; let sr = 0, sq = 0;
    for (let i = 0; i < p; i++){
      let r2 = 0, q2 = 0;
      for (let j = 0; j < p; j++) if (j !== i){ const q = -inv[i][j] / Math.sqrt(inv[i][i] * inv[j][j]); r2 += R[i][j] ** 2; q2 += q * q; }
      msa.push(r2 / (r2 + q2)); sr += r2; sq += q2;
    }
    return { overall: sr / (sr + sq), msa };
  }

  // Bartlett's test of sphericity. `values` = eigenvalues of R (their product is det R).
  function bartlett(values, n){
    const p = values.length, df = p * (p - 1) / 2;
    if (values.some(v => v <= 1e-12)) return { chi2: Infinity, df, p: 0, singular: true };
    let ld = 0; for (const v of values) ld += Math.log(v);
    const chi2 = -(n - 1 - (2 * p + 5) / 6) * ld;
    return { chi2, df, p: ST.pChi(chi2, df), singular: false };
  }

  // Seeded generator (mulberry32) and standard normals (Box-Muller); Math.random is never used.
  function rng(seed){
    let a = seed >>> 0;
    const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    let spare = null;
    const normal = () => { if (spare != null){ const s = spare; spare = null; return s; } const r = Math.sqrt(-2 * Math.log(1 - u())), th = 2 * Math.PI * u(); spare = r * Math.sin(th); return r * Math.cos(th); };
    return { u, normal };
  }

  // Horn's parallel analysis: eigenvalues of correlation matrices of random normal data of the same size.
  function parallel(n, p, reps = 100, seed = 20240521, pct = .95){
    const g = rng(seed), all = Array.from({ length: p }, () => []);
    const F = new Float64Array(n * p);   // one flat buffer reused per repetition; same draws in the same order as rows of arrays
    for (let r = 0; r < reps; r++){
      for (let i = 0; i < F.length; i++) F[i] = g.normal();
      jacobi(corrFlat(F, n, p)).values.forEach((v, j) => all[j].push(v));
    }
    all.forEach(a => a.sort((x, y) => x - y));
    return { threshold: all.map(a => ST.q(a, pct)), mean: all.map(a => ST.mean(a)), reps, pct };
  }
  // Leading eigenvalues that beat the random-data threshold (stops at the first that does not).
  function countParallel(values, threshold){ let k = 0; while (k < values.length && values[k] > threshold[k]) k++; return k; }
  const countKaiser = values => values.filter(v => v > 1).length;

  // Loadings (p x k) from an eigen-decomposition: vector * sqrt(max(value, 0)).
  function loadingsFrom(eig, k){
    const p = eig.values.length, L = zeros(p, k);
    for (let j = 0; j < k; j++){ const s = Math.sqrt(Math.max(eig.values[j], 0)); for (let i = 0; i < p; i++) L[i][j] = eig.vectors[j][i] * s; }
    return L;
  }
  const communalities = L => L.map(r => r.reduce((a, b) => a + b * b, 0));
  function pca(R, k, eig){ return { loadings: loadingsFrom(eig || jacobi(R), k), iter: 0, converged: true }; }

  // Principal-axis factoring: start from squared multiple correlations, iterate the communalities on the diagonal.
  function paf(R, k, maxIter = 200, tol = 1e-6, inv){
    const p = R.length; inv = inv || invert(R);
    let h = inv ? inv.map((r, i) => 1 - 1 / r[i]) : R.map((r, i) => Math.max(...r.map((v, j) => j === i ? 0 : Math.abs(v))));
    let L = null, iter = 0, converged = false;
    while (iter < maxIter){
      iter++;
      const Rr = R.map((r, i) => r.map((v, j) => i === j ? h[i] : v));
      L = loadingsFrom(jacobi(Rr), k);
      const h2 = communalities(L); let d = 0; for (let i = 0; i < p; i++) d = Math.max(d, Math.abs(h2[i] - h[i]));
      h = h2; if (d < tol){ converged = true; break; }
      if (h.some(v => v > 1.5)) break;                      // diverging: stop instead of chasing an improper solution
    }
    return { loadings: L, iter, converged };
  }

  // Varimax by pairwise planar rotations, rows normalised to unit length first (Kaiser) and restored afterwards.
  function varimax(L0, normalize = true, maxIter = 500, eps = 1e-10){
    const p = L0.length, k = L0[0].length, w = L0.map(r => { const h = Math.sqrt(r.reduce((a, b) => a + b * b, 0)); return normalize && h > 1e-12 ? h : 1; });
    const L = L0.map((r, i) => r.map(v => v / w[i]));
    if (k > 1) for (let it = 0; it < maxIter; it++){
      let moved = 0;
      for (let a = 0; a < k - 1; a++) for (let b = a + 1; b < k; b++){
        let A = 0, B = 0, C = 0, D = 0;
        for (let i = 0; i < p; i++){ const x = L[i][a], y = L[i][b], u = x * x - y * y, v = 2 * x * y; A += u; B += v; C += u * u - v * v; D += 2 * u * v; }
        const phi = Math.atan2(D - 2 * A * B / p, C - (A * A - B * B) / p) / 4;
        if (Math.abs(phi) < eps) continue;
        moved = Math.max(moved, Math.abs(phi));
        const c = Math.cos(phi), s = Math.sin(phi);
        for (let i = 0; i < p; i++){ const x = L[i][a], y = L[i][b]; L[i][a] = c * x + s * y; L[i][b] = -s * x + c * y; }
      }
      if (moved < eps) break;
    }
    return L.map((r, i) => r.map(v => v * w[i]));
  }

  // Orders factors by the variance they carry and flips each so that its loadings sum to a positive number.
  function tidy(L){
    const k = L[0].length, ss = Array.from({ length: k }, (_, j) => L.reduce((a, r) => a + r[j] * r[j], 0)), ord = ss.map((_, j) => j).sort((a, b) => ss[b] - ss[a]);
    const sign = ord.map(j => L.reduce((a, r) => a + r[j], 0) < 0 ? -1 : 1);
    return L.map(r => ord.map((j, i) => r[j] * sign[i]));
  }

  // Full analysis of a complete-case matrix M. opts: method 'paf'|'pca', nf 'pa'|'kaiser'|number, rotate, reps, seed, pa (cached).
  function efa(M, opts = {}){
    const n = M.length, p = M[0].length, method = opts.method || 'paf';
    const R = corr(M), eig = jacobi(R), inv = invert(R);
    const pa = opts.pa || parallel(n, p, opts.reps || 100, opts.seed);
    const nKaiser = countKaiser(eig.values), nParallel = countParallel(eig.values, pa.threshold);
    const want = typeof opts.nf === 'number' ? opts.nf : opts.nf === 'kaiser' ? nKaiser : nParallel;
    const k = Math.max(1, Math.min(want, p - 1));
    const ext = method === 'pca' ? pca(R, k, eig) : paf(R, k, 200, 1e-6, inv);
    const rotated = opts.rotate !== false && k > 1;
    const L = tidy(rotated ? varimax(ext.loadings) : ext.loadings), h = communalities(L);
    const ss = Array.from({ length: k }, (_, j) => L.reduce((a, r) => a + r[j] * r[j], 0));
    let cum = 0; const prop = ss.map(v => v / p), cumul = prop.map(v => cum += v);
    const primary = L.map(r => { let b = 0; for (let j = 1; j < k; j++) if (Math.abs(r[j]) > Math.abs(r[b])) b = j; return b; });
    return { n, p, k, method, rotated, R, values: eig.values, kmo: kmo(R, inv), bartlett: bartlett(eig.values, n), pa, nKaiser, nParallel,
      loadings: L, comm: h, ss, prop, cumul, primary, iter: ext.iter, converged: ext.converged,
      heywood: h.map((v, i) => v >= .995 ? i : -1).filter(i => i >= 0),
      cross: L.map((r, i) => r.filter(v => Math.abs(v) >= .4).length > 1 ? i : -1).filter(i => i >= 0),
      weak: L.map((r, i) => r.every(v => Math.abs(v) < .4) ? i : -1).filter(i => i >= 0) };
  }

  // Cronbach's alpha of the items whose strongest loading (>= cut) is on each factor; negatively loading items are reversed first.
  function factorAlphas(M, res, cut = .4){
    const lo = M[0].map((_, j) => Math.min(...M.map(r => r[j]))), hi = M[0].map((_, j) => Math.max(...M.map(r => r[j])));
    return Array.from({ length: res.k }, (_, fj) => {
      const items = []; res.loadings.forEach((r, i) => { if (res.primary[i] === fj && Math.abs(r[fj]) >= cut) items.push(i); });
      const reversed = items.filter(i => res.loadings[i][fj] < 0);
      const alpha = items.length >= 2 ? ST.alpha(M.map(r => items.map(i => res.loadings[i][fj] < 0 ? lo[i] + hi[i] - r[i] : r[i]))) : NaN;
      return { items, reversed, alpha };
    });
  }

  /* ================= UI ================= */
  const MAX_ITEMS = 40;
  let sel = null, method = 'paf', nf = 'pa', rot = 'varimax', cache = null, paCache = null, paJob = null;
  if (typeof MB !== 'undefined' && MB.api) MB.api.factor = Object.assign(MB.api.factor || {}, { parallel: (n, p, reps, seed) => parallel(n, p, reps, seed) });

  const cands = () => byType('scale', 'numeric', 'nps').filter(c => !(A.q && c === A.q.dur));
  function selected(){
    const cs = cands();
    if (!sel){ const sc = cs.filter(c => c.type === 'scale'); sel = new Set((sc.length >= 3 ? sc : cs).slice(0, MAX_ITEMS).map(c => c.name)); }
    return cs.filter(c => sel.has(c.name));
  }
  const kmoLabel = v => v >= .9 ? 'ممتازة' : v >= .8 ? 'جيدة جداً' : v >= .7 ? 'جيدة' : v >= .6 ? 'مقبولة' : v >= .5 ? 'ضعيفة' : 'غير مقبولة';
  const nItems = n => n === 1 ? 'بنداً واحداً' : n === 2 ? 'بندين' : `<span class="num">${n}</span> ${n <= 10 ? 'بنود' : 'بنداً'}`;
  const alphaWord = a => !isFinite(a) ? '—' : a >= .9 ? 'ممتاز' : a >= .8 ? 'جيد' : a >= .7 ? 'مقبول' : a >= .6 ? 'ضعيف' : 'غير كافٍ';

  // Returns {err} or {res, cols, M, dropped, alphas, reps}; cached until the data or an option changes.
  function compute(){
    const picked = selected(), key = [S.n, method, nf, rot, picked.map(c => c.name).join('\u0001')].join('|');
    if (cache && cache.key === key && cache.cols0 === S.cols) return cache.out;
    const out = (() => {
      if (picked.length < 3) return { err: 'اختر ثلاثة بنود على الأقل لإجراء التحليل العاملي.' };
      let M = []; for (let i = 0; i < S.n; i++){ const r = picked.map(c => c.num[i]); if (r.every(x => x != null && isFinite(x))) M.push(r); }
      const constant = picked.filter((_, j) => M.length && M.every(r => r[j] === M[0][j])), cols = picked.filter(c => !constant.includes(c));
      if (constant.length) M = M.map(r => r.filter((_, j) => !constant.includes(picked[j])));
      if (cols.length < 3) return { err: 'بعد استبعاد البنود الثابتة (بلا تباين) بقي أقل من ثلاثة بنود.' };
      const p = cols.length;
      if (M.length < p + 2) return { err: `عدد الاستجابات المكتملة (${M.length}) لا يكفي لتحليل ${p} من البنود: نحتاج استجابات أكثر من عدد البنود.` };
      // keep the simulation fast on big tables: fewer repetitions, never fewer than 30
      const reps = Math.max(30, Math.min(100, Math.floor(2e8 / (M.length * p * p))));
      const pk = M.length + 'x' + p + 'x' + reps;
      if (!paCache || paCache.key !== pk){
        // big tables: the simulation runs in a worker of the core's pool and the tab re-renders when it is done
        if (M.length * p * reps > 2e7 && typeof MB !== 'undefined' && MB.workerCall && !(paJob && paJob.failed === pk)){
          if (!paJob || paJob.key !== pk){ const job = paJob = { key: pk }; MB.workerCall('factor.parallel', M.length, p, reps).then(pa => { if (paJob !== job) return; paJob = null; if (pa && pa.threshold){ paCache = { key: pk, pa }; cache = null; } else paJob = { key: null, failed: pk }; if (typeof cur !== 'undefined' && cur === 'factor' && typeof render === 'function') render(); }); }
          return { pending: true, reps }; }
        paCache = { key: pk, pa: parallel(M.length, p, reps) }; }
      const res = efa(M, { method, nf: /^\d+$/.test(nf) ? +nf : nf, rotate: rot === 'varimax', pa: paCache.pa });
      return { res, cols, M, constant, alphas: factorAlphas(M, res), reps };
    })();
    cache = { key, cols0: S.cols, out };
    return out;
  }

  function scree(res){
    const p = res.p, W = 560, H = 230, l = 38, r = 12, t = 12, b = 30, top = Math.max(res.values[0], res.pa.threshold[0], 1.2) * 1.08;
    const x = i => l + (p === 1 ? 0 : i * (W - l - r) / (p - 1)), y = v => t + (1 - Math.max(v, 0) / top) * (H - t - b);
    const path = a => a.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
    const step = top > 4 ? 2 : top > 2 ? 1 : .5, ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
    const every = Math.ceil(p / 12);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="منحنى القيم الذاتية مع عتبة التحليل الموازي" style="width:100%;height:auto;direction:ltr;font-family:var(--mono);font-size:13px">
      ${ticks.map(v => `<line x1="${l}" x2="${W - r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${l - 6}" y="${y(v) + 4}" text-anchor="end" fill="var(--muted)">${v % 1 ? v.toFixed(1) : v}</text>`).join('')}
      <line x1="${l}" x2="${W - r}" y1="${y(1)}" y2="${y(1)}" stroke="var(--muted)" stroke-dasharray="2 4"/>
      <path d="${path(res.pa.threshold)}" fill="none" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="6 4"/>
      <path d="${path(res.values)}" fill="none" stroke="var(--s1)" stroke-width="2"/>
      ${res.values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="${i < res.k ? 5 : 3.5}" fill="${i < res.k ? 'var(--s1)' : 'var(--surface)'}" stroke="var(--s1)" stroke-width="2"><title>${i + 1}: ${v.toFixed(3)}</title></circle>`).join('')}
      ${res.values.map((_, i) => i % every ? '' : `<text x="${x(i)}" y="${H - 10}" text-anchor="middle" fill="var(--muted)">${i + 1}</text>`).join('')}
    </svg>
    <div class="legend"><span><i style="background:var(--s1)"></i>القيمة الذاتية (الدوائر الممتلئة: العوامل المستخرجة)</span><span><i style="background:var(--ink2)"></i>الخط المتقطع: عتبة التحليل الموازي (المئين 95)</span><span><i style="background:var(--muted)"></i>الخط المنقّط: معيار كايزر = 1</span></div>`;
  }

  const rowOrder = res => res.loadings.map((_, i) => i).sort((a, b) => res.primary[a] - res.primary[b] || Math.abs(res.loadings[b][res.primary[b]]) - Math.abs(res.loadings[a][res.primary[a]]));
  const cell = v => { const a = Math.abs(v); return `<td class="n" style="${a < .3 ? 'color:var(--muted);opacity:.6' : a >= .4 ? 'font-weight:600' : ''}">${f(v, 2)}</td>`; };

  function loadingsTable(o){
    const { res, cols } = o, ks = res.loadings[0].map((_, j) => j);
    return `<div class="scroll"><table><thead><tr><th>البند</th>${ks.map(j => `<th class="n">العامل ${j + 1}</th>`).join('')}<th class="n">الشيوع h²</th><th class="n">MSA</th></tr></thead><tbody>
      ${rowOrder(res).map(i => `<tr><td>${esc(cols[i].name)}</td>${res.loadings[i].map(cell).join('')}<td class="n">${f(res.comm[i], 2)}</td><td class="n">${res.kmo ? f(res.kmo.msa[i], 2) : '—'}</td></tr>`).join('')}
      <tr><th>مجموع مربعات التشبعات</th>${res.ss.map(v => `<td class="n">${f(v, 2)}</td>`).join('')}<td></td><td></td></tr>
      <tr><th>نسبة التباين المفسَّر</th>${res.prop.map(v => `<td class="n">${pc(v)}</td>`).join('')}<td></td><td></td></tr>
      <tr><th>النسبة التراكمية</th>${res.cumul.map(v => `<td class="n">${pc(v)}</td>`).join('')}<td></td><td></td></tr>
    </tbody></table></div>`;
  }

  function warnings(o){
    const { res, cols, constant } = o, w = [], names = ix => ix.map(i => `«${esc(cols[i].name)}»`).join('، ');
    if (res.n < 100 || res.n < 5 * res.p) w.push(`حجم العينة صغير لهذا التحليل: <span class="num">${res.n}</span> استجابة مكتملة مقابل ${nItems(res.p)} (${f(res.n / res.p, 1)} لكل بند). يُنصح بمئة استجابة على الأقل وخمس استجابات لكل بند، والنتائج دون ذلك غير مستقرة.`);
    if (!res.kmo) w.push('مصفوفة الارتباط منفردة (بنود مكررة أو مرتبطة ارتباطاً تاماً)، فتعذّر حساب KMO. احذف البنود المكررة.');
    else { if (res.kmo.overall < .6) w.push(`قيمة KMO ${f(res.kmo.overall, 2)} أقل من 0.60: الارتباطات بين البنود لا تكفي لتحليل عاملي موثوق.`);
      const low = res.kmo.msa.map((v, i) => v < .5 ? i : -1).filter(i => i >= 0); if (low.length) w.push(`بنود كفاية معاينتها (MSA) أقل من 0.50، فكّر في حذفها: ${names(low)}.`); }
    if (!res.bartlett.singular && res.bartlett.p >= .05) w.push('اختبار بارتليت غير دال: لا دليل على أن البنود مترابطة، فلا معنى لاستخراج عوامل.');
    if (res.heywood.length) w.push(`حالة هيوود (شيوع يساوي 1 أو يتجاوزه) في: ${names(res.heywood)}. الحل غير سليم، جرّب عدداً أقل من العوامل أو احذف البند.`);
    if (!res.converged) w.push(`لم تستقر قيم الشيوع بعد ${res.iter} دورة، فالتشبعات تقريبية. جرّب عدداً أقل من العوامل.`);
    if (res.cross.length) w.push(`بنود تتشبع على أكثر من عامل (0.40 فأكثر): ${names(res.cross)}.`);
    if (res.weak.length) w.push(`بنود لا تتشبع على أي عامل بـ 0.40: ${names(res.weak)}.`);
    if (res.nKaiser !== res.nParallel) w.push(`معيار كايزر يقترح ${res.nKaiser} والتحليل الموازي يقترح ${res.nParallel}. معيار كايزر يميل إلى المبالغة في عدد العوامل، ولذلك نعتمد التحليل الموازي افتراضياً.`);
    if (res.nParallel === 0 && nf === 'pa') w.push('لم تتجاوز أي قيمة ذاتية عتبة التحليل الموازي، واستُخرج عامل واحد للعرض فقط.');
    if (constant.length) w.push(`استُبعدت بنود ثابتة لا تباين فيها: ${constant.map(c => `«${esc(c.name)}»`).join('، ')}.`);
    return w;
  }

  function interpretation(o){
    const { res, cols, alphas } = o, s = [];
    s.push(`حُلّلت ${nItems(res.p)} على <span class="num">${res.n}</span> استجابة مكتملة.`);
    if (res.kmo) s.push(`كفاية المعاينة ${kmoLabel(res.kmo.overall)} (KMO = <span class="num">${f(res.kmo.overall, 2)}</span>)`
      + (res.bartlett.singular ? '.' : res.bartlett.p < .05 ? '، واختبار بارتليت دال، أي أن البنود مترابطة بما يسمح بالتحليل.' : '، لكن اختبار بارتليت غير دال.'));
    s.push(`استُخرج ${res.k === 1 ? 'عامل واحد' : res.k === 2 ? 'عاملان' : `<span class="num">${res.k}</span> عوامل`} ${nf === 'pa' ? 'وفق التحليل الموازي' : nf === 'kaiser' ? 'وفق معيار كايزر' : 'بعدد حدّدته يدوياً'}، ${res.k === 1 ? 'يفسّر' : 'تفسّر مجتمعة'} <span class="num">${pc(res.cumul[res.k - 1])}</span> من التباين الكلي.`);
    alphas.forEach((a, j) => {
      if (!a.items.length){ s.push(`العامل ${j + 1} لا يتشبع عليه أي بند بـ 0.40 فأكثر.`); return; }
      const top = a.items.slice().sort((x, y) => Math.abs(res.loadings[y][j]) - Math.abs(res.loadings[x][j])).slice(0, 3).map(i => `«${esc(cols[i].name)}»`).join('، ');
      s.push(`العامل ${j + 1} (<span class="num">${pc(res.prop[j])}</span>) يجمع ${nItems(a.items.length)}${a.items.length > 3 ? ' أبرزها' : ':'} ${top}${a.items.length >= 2 ? `، واتساقه الداخلي ${alphaWord(a.alpha)} (α = <span class="num">${f(a.alpha, 2)}</span>)` : ''}.`);
    });
    if (res.k === 1) s.push('حلّ العامل الواحد يدعم التعامل مع البنود كمقياس واحد، إذا كانت التشبعات كلها مرتفعة.');
    s.push('تسمية العوامل قرار نظري يعود إليك: اقرأ البنود المتشبعة على كل عامل واسأل ما الذي يجمعها.');
    return s.join(' ');
  }

  function csv(o){
    const { res, cols } = o, q = v => '"' + String(v).replace(/"/g, '""') + '"', n = v => isFinite(v) ? v.toFixed(4) : '';
    const rows = [['البند', ...res.ss.map((_, j) => 'العامل ' + (j + 1)), 'الشيوع', 'MSA'].map(q).join(',')];
    rowOrder(res).forEach(i => rows.push([q(cols[i].name), ...res.loadings[i].map(n), n(res.comm[i]), res.kmo ? n(res.kmo.msa[i]) : ''].join(',')));
    rows.push([q('مجموع مربعات التشبعات'), ...res.ss.map(n)].join(','), [q('نسبة التباين'), ...res.prop.map(n)].join(','), [q('النسبة التراكمية'), ...res.cumul.map(n)].join(','));
    return '﻿' + rows.join('\r\n');
  }

  const ASSUME = 'تحليل استكشافي لا توكيدي: يقترح بنية ولا يختبر نموذجاً محدداً. يعامل البنود الترتيبية كأنها فئوية المسافات (ارتباط بيرسون لا الارتباط متعدد الفئات)، ويستبعد كل استجابة فيها قيمة مفقودة، ويفترض علاقات خطية بين البنود.';

  function view(){
    const cs = cands();
    if (cs.length < 3) return `<div class="sheet"><h2>التحليل العاملي الاستكشافي</h2><p class="muted">يحتاج هذا التحليل إلى ثلاثة بنود مقياس أو أعمدة رقمية على الأقل، والملف الحالي فيه ${cs.length}.</p></div>`;
    const picked = selected(), o = compute(), maxK = Math.min(Math.max(picked.length - 1, 1), 10);
    if (/^\d+$/.test(nf) && +nf > maxK) nf = String(maxK);
    const opt = (v, t, curv) => `<option value="${v}"${v === curv ? ' selected' : ''}>${t}</option>`;
    const head = `<div class="sheet"><header><h2>التحليل العاملي الاستكشافي</h2><span class="muted small">هل تتجمع البنود في أبعاد أقل؟</span></header>
      <p class="muted small">${ASSUME}</p>
      <div class="row">${cs.map((c, i) => `<label class="pill" style="cursor:pointer;white-space:normal"><input type="checkbox" id="factor-i-${i}" data-factor-item="${i}"${sel.has(c.name) ? ' checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>
      <div class="row"><button type="button" id="factor-scales">بنود المقياس فقط</button><button type="button" id="factor-all">كل الأعمدة الرقمية</button><span class="muted small">المختار: <span class="num">${picked.length}</span> (الحد الأقصى ${MAX_ITEMS})</span></div>
      <div class="row">
        <label for="factor-method">طريقة الاستخراج</label><select id="factor-method">${opt('paf', 'المحاور الأساسية (PAF)', method)}${opt('pca', 'المكونات الأساسية (PCA)', method)}</select>
        <label for="factor-nf">عدد العوامل</label><select id="factor-nf">${opt('pa', 'التحليل الموازي (مستحسن)', nf)}${opt('kaiser', 'معيار كايزر (قيمة ذاتية > 1)', nf)}${Array.from({ length: maxK }, (_, i) => opt(String(i + 1), 'يدوي: ' + (i + 1), nf)).join('')}</select>
        <label for="factor-rot">التدوير</label><select id="factor-rot">${opt('varimax', 'فاريماكس (متعامد)', rot)}${opt('none', 'بلا تدوير', rot)}</select>
      </div></div>`;
    if (o.pending) return head + `<div class="sheet"><p class="muted" id="factor-wait">جارٍ محاكاة التحليل الموازي (${o.reps} تكراراً) في الخلفية على جدول كبير… تظهر النتائج هنا تلقائياً.</p></div>`;
    if (o.err) return head + `<div class="sheet"><p class="muted">${o.err}</p></div>`;
    const { res, cols, alphas } = o, w = warnings(o), B = res.bartlett;
    return head + `
    <div class="tiles">
      <div class="tile"><span class="k">استجابات مكتملة</span><span class="v">${res.n}</span><span class="s">${f(res.n / res.p, 1)} لكل بند</span></div>
      <div class="tile"><span class="k">كفاية المعاينة KMO</span><span class="v">${res.kmo ? f(res.kmo.overall, 2) : '—'}</span><span class="s">${res.kmo ? kmoLabel(res.kmo.overall) : 'مصفوفة منفردة'}</span></div>
      <div class="tile"><span class="k">العوامل المستخرجة</span><span class="v">${res.k}</span><span class="s">موازي: ${res.nParallel} · كايزر: ${res.nKaiser}</span></div>
      <div class="tile"><span class="k">التباين المفسَّر</span><span class="v">${pc(res.cumul[res.k - 1])}</span><span class="s">تراكمي للعوامل المستخرجة</span></div>
    </div>
    <div class="sheet"><h2>القراءة</h2><p>${interpretation(o)}</p>
      <p>اختبار بارتليت للكروية: <span class="stat">${B.singular ? 'det(R) ≈ 0' : `χ²(${B.df}) = ${f(B.chi2, 2)}, ${pstr(B.p)}`}</span></p>
      ${w.length ? `<h3>تنبيهات</h3><ul class="clean">${w.map(x => `<li>${x}</li>`).join('')}</ul>` : '<p class="muted small">لا تنبيهات على هذا الحل.</p>'}</div>
    <div class="grid2">
      <div class="sheet"><h2>منحنى القيم الذاتية</h2>${scree(res)}
        <p class="muted small">التحليل الموازي: ${o.reps} عيّنة عشوائية طبيعية بالحجم نفسه، بمولّد أرقام ثابت البذرة، فالنتيجة تتكرر كما هي. يُستخرج العامل إذا تجاوزت قيمته الذاتية المئين 95 للبيانات العشوائية.</p></div>
      <div class="sheet"><h2>القيم الذاتية</h2><div class="scroll"><table><thead><tr><th class="n">المكوّن</th><th class="n">القيمة الذاتية</th><th class="n">التباين</th><th class="n">عتبة الموازي</th><th>القرار</th></tr></thead><tbody>
        ${res.values.map((v, i) => `<tr><td class="n">${i + 1}</td><td class="n">${f(v, 3)}</td><td class="n">${pc(v / res.p)}</td><td class="n">${f(res.pa.threshold[i], 3)}</td><td>${i < res.nParallel ? tag('ok', 'يتجاوز العتبة') : v > 1 ? tag('warn', 'كايزر فقط') : '<span class="muted">—</span>'}</td></tr>`).join('')}
      </tbody></table></div><p class="muted small">القيم الذاتية لمصفوفة الارتباط الكاملة (قبل الاستخراج).</p></div>
    </div>
    <div class="sheet"><header><h2>مصفوفة التشبعات${res.rotated ? ' بعد التدوير' : ''}</h2><button type="button" id="factor-csv">نزّل الجدول CSV</button></header>
      ${loadingsTable(o)}
      <p class="muted small">البنود مرتّبة بحسب العامل الأقوى تشبعاً. التشبعات الأقل من 0.30 باهتة، و0.40 فأكثر بخط عريض. ${res.method === 'paf' ? `المحاور الأساسية: ${res.iter} دورة${res.converged ? '' : ' دون استقرار'}، والنسب محسوبة من التباين الكلي للبنود.` : 'المكونات الأساسية تحلل التباين كله (المشترك والخاص)، فتشبعاتها أعلى قليلاً من التحليل العاملي.'}${res.rotated ? ' فاريماكس تدوير متعامد يفترض أن العوامل غير مترابطة، ولا يوفّر هذا القسم تدويراً مائلاً.' : ''}</p></div>
    <div class="sheet"><h2>ثبات كل عامل</h2><div class="scroll"><table><thead><tr><th>العامل</th><th class="n">عدد البنود</th><th class="n">ألفا كرونباخ</th><th>التقدير</th><th>البنود</th></tr></thead><tbody>
      ${alphas.map((a, j) => `<tr><td>العامل ${j + 1}</td><td class="n">${a.items.length}</td><td class="n">${f(a.alpha, 3)}</td><td>${a.items.length >= 2 ? alphaWord(a.alpha) : '<span class="muted">يحتاج بندين</span>'}</td><td style="min-width:240px">${a.items.map(i => esc(cols[i].name) + (a.reversed.includes(i) ? ' <span class="muted">(معكوس)</span>' : '')).join('، ') || '—'}</td></tr>`).join('')}
    </tbody></table></div><p class="muted small">يدخل البند في العامل الذي يتشبع عليه أكثر، بشرط 0.40 فأكثر. البند السالب التشبع يُعكس قبل حساب ألفا.</p></div>`;
  }

  function tag(k, t){ return `<span class="pill ${k}">${t}</span>`; }

  function report(){
    const cs = cands(); if (cs.length < 3) return '';
    const o = compute(); if (o.err || o.pending) return '';
    return `<section><h2>التحليل العاملي الاستكشافي</h2><p>${interpretation(o)}</p>${loadingsTable(o)}<p class="muted small">${ASSUME}</p></section>`;
  }

  addModule({
    id: 'factor', label: 'التحليل العاملي', mode: 'table', after: 'reli', render: view, report,
    onAnalyze(){ cache = null; if (sel){ const names = new Set(cands().map(c => c.name)); sel = new Set([...sel].filter(x => names.has(x))); if (!sel.size) sel = null; } },
    click(t){
      if (t.id === 'factor-scales' || t.id === 'factor-all'){
        const cs = cands().filter(c => t.id === 'factor-all' || c.type === 'scale');
        if (!cs.length){ toast('لا توجد بنود مقياس في هذا الملف'); return true; }
        if (cs.length > MAX_ITEMS) toast(`اختيرت أول ${MAX_ITEMS} بنداً فقط`);
        sel = new Set(cs.slice(0, MAX_ITEMS).map(c => c.name)); render(); return true;
      }
      if (t.id === 'factor-csv'){ const o = compute(); if (!o.err && !o.pending) saveFile('mostabeen-factor-loadings.csv', csv(o), 'text/csv;charset=utf-8'); return true; }
    },
    change(t){
      if (t.dataset && t.dataset.factorItem != null){
        const c = cands()[+t.dataset.factorItem]; if (!c) return true;
        if (t.checked && sel.size >= MAX_ITEMS){ toast(`الحد الأقصى ${MAX_ITEMS} بنداً`); t.checked = false; return true; }
        t.checked ? sel.add(c.name) : sel.delete(c.name); render(); return true;
      }
      if (t.id === 'factor-method'){ method = t.value; render(); return true; }
      if (t.id === 'factor-nf'){ nf = t.value; render(); return true; }
      if (t.id === 'factor-rot'){ rot = t.value; render(); return true; }
    },
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = { corr, jacobi, invert, kmo, bartlett, rng, parallel, countParallel, countKaiser, pca, paf, varimax, tidy, communalities, efa, factorAlphas };
})();
