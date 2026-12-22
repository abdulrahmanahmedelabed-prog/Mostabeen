// النزاهة وكشف التلاعب: statistical and structural signals of fabricated, tampered, duplicated or hidden content.
// Tables: Benford first/second digit (chi-square + MAD, Nigrini 2012 bands), last-digit uniformity, heaping (Whipple),
// duplicate / near-duplicate response vectors, identical open text, straight-lining, zig-zag, out-of-range values,
// robust outliers (modified z, Iglewicz & Hoaglin 1993), duration anomalies, too-regular timestamps, inliers (Mahalanobis).
// Documents: PDF incremental updates, dates, producer, active content, annotations; DOCX/PPTX tracked changes, comments,
// hidden text, core properties, external relationships, embedded objects, macros; invisible / bidi characters, homoglyphs,
// numeric consistency (percentages, total rows, repeated quantities, impossible dates). Images: EXIF + ELA (from MB.api.image).
// Corpus: near-duplicate documents (shingle Jaccard / MinHash), copied 25-word passages, same image under different names.
// Every flag is a signal for investigation, never proof.
(function(){
  const NOTE = 'هذه إشارة تستدعي التحقق وليست دليلاً على التلاعب.';
  const SEV = ['', 'طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'];
  const CAT = { fabrication: 'اختلاق محتمل', tampering: 'تعديل محتمل', duplication: 'تكرار', 'hidden-content': 'محتوى مخفي', inconsistency: 'عدم اتساق', security: 'أمان' };
  const mk = (id, t, severity, category, o, extra) => Object.assign({ id, t, severity, category, standard: o.b,
    e: `المقيس: ${o.m}. العتبة: ${o.th}. الأساس: ${o.b}. ${NOTE}`, measured: o.m, threshold: o.th }, extra || {});
  const chk = (id, t, status, e) => ({ id, t, status, e });
  const r4 = x => (Math.round(x * 1e4) / 1e4).toString();
  const pct = x => (100 * x).toFixed(1) + '%';
  const pS = p => p < .001 ? '< 0.001' : p.toFixed(3);
  const STX = () => (typeof ST !== 'undefined' ? ST : global.ST);

  /* ================= digit tests ================= */
  function digits(x){ x = Math.abs(+x); if (!isFinite(x) || x === 0) return null; const s = x.toExponential(12); return [+s[0], +s[2]]; }
  const B1 = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));
  const B2 = Array.from({ length: 10 }, (_, d) => { let s = 0; for (let a = 1; a <= 9; a++) s += Math.log10(1 + 1 / (10 * a + d)); return s; });
  function conform1(mad){ return mad <= .006 ? 'توافق وثيق' : mad <= .012 ? 'توافق مقبول' : mad <= .015 ? 'توافق هامشي' : 'عدم توافق'; }
  function conform2(mad){ return mad <= .008 ? 'توافق وثيق' : mad <= .010 ? 'توافق مقبول' : mad <= .012 ? 'توافق هامشي' : 'عدم توافق'; }
  function digitTest(counts, exp){
    const n = counts.reduce((a, b) => a + b, 0); let chi = 0, mad = 0;
    counts.forEach((o, i) => { const e = n * exp[i]; chi += (o - e) ** 2 / e; mad += Math.abs(o / n - exp[i]); });
    const df = counts.length - 1; return { n, chi, df, p: STX().pChi(chi, df), mad: mad / counts.length, obs: counts.map(o => o / n), exp };
  }
  function benford1(xs){ const c = new Array(9).fill(0); for (const x of xs){ const d = digits(x); if (d) c[d[0] - 1]++; } const r = digitTest(c, B1); r.band = conform1(r.mad); return r; }
  function benford2(xs){ const c = new Array(10).fill(0); for (const x of xs){ if (Math.abs(x) < 10) continue; const d = digits(x); if (d) c[d[1]]++; } const r = digitTest(c, B2); r.band = conform2(r.mad); return r; }
  function lastDigit(xs){ const c = new Array(10).fill(0); for (const x of xs) if (Number.isInteger(x) && Math.abs(x) >= 100) c[Math.abs(x) % 10]++; return digitTest(c, new Array(10).fill(.1)); }
  // Share of integers ending in 0 or 5; Whipple-type index = 100 * share / 0.2; one-sided binomial z test.
  function heaping(xs){ const v = xs.filter(x => Number.isInteger(x) && Math.abs(x) >= 10), n = v.length; if (!n) return null;
    const k = v.filter(x => Math.abs(x) % 5 === 0).length, s = k / n, z = (k - .2 * n) / Math.sqrt(n * .16);
    return { n, k, share: s, whipple: 100 * s / .2, z, p: z > 0 ? STX().pChi(z * z, 1) / 2 : 1 - STX().pChi(z * z, 1) / 2 }; }
  function holm(ps){ const m = ps.length, o = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), adj = new Array(m); let mx = 0;
    o.forEach(([p, i], j) => { mx = Math.max(mx, Math.min(1, (m - j) * p)); adj[i] = mx; }); return adj; }
  function modZ(xs){ const s = [...xs].sort((a, b) => a - b), med = STX().q(s, .5), dev = xs.map(x => Math.abs(x - med)).sort((a, b) => a - b), mad = STX().q(dev, .5);
    return { med, mad, z: mad > 0 ? xs.map(x => .6745 * (x - med) / mad) : null }; }
  function invert(A0){ const n = A0.length, A = A0.map((r, i) => r.concat(Array.from({ length: n }, (_, j) => +(i === j))));
    for (let c = 0; c < n; c++){ let pv = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[pv][c])) pv = r; if (Math.abs(A[pv][c]) < 1e-10) return null;
      [A[c], A[pv]] = [A[pv], A[c]]; const d = A[c][c]; for (let k = 0; k < 2 * n; k++) A[c][k] /= d;
      for (let r = 0; r < n; r++) if (r !== c){ const m = A[r][c]; if (m) for (let k = 0; k < 2 * n; k++) A[r][k] -= m * A[c][k]; } }
    return A.map(r => r.slice(n)); }
  // Squared Mahalanobis distances of complete rows (M: rows x k).
  function mahal(M){ const n = M.length, k = M[0].length, mu = new Array(k).fill(0); M.forEach(r => r.forEach((x, j) => mu[j] += x / n));
    const C = Array.from({ length: k }, () => new Array(k).fill(0)); M.forEach(r => { for (let a = 0; a < k; a++) for (let b = a; b < k; b++) C[a][b] += (r[a] - mu[a]) * (r[b] - mu[b]) / (n - 1); });
    for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) C[a][b] = C[b][a]; const I = invert(C); if (!I) return null;
    return { mu, sd: C.map((r, j) => Math.sqrt(r[j])), d2: M.map(r => { const d = r.map((x, j) => x - mu[j]); let s = 0; for (let a = 0; a < k; a++){ let t = 0; for (let b = 0; b < k; b++) t += I[a][b] * d[b]; s += d[a] * t; } return s; }) }; }
  // Clusters of rows whose vectors differ in at most one position: masked keys make this O(n·k) instead of O(n²).
  // Each value is first coded as one character per column (an injective code), so the k "all but one" keys per row are
  // short strings: same partition as joining the raw values, several times faster on 100k rows.
  function encodeRows(V){ const dict = [], out = new Array(V.length);
    for (let i = 0; i < V.length; i++){ const v = V[i]; if (!v){ out[i] = null; continue; } let s = '';
      for (let j = 0; j < v.length; j++){ const d = dict[j] || (dict[j] = new Map()); let c = d.get(v[j]); if (c === undefined){ if (d.size >= 0xD000) return null; c = String.fromCharCode(0x100 + d.size); d.set(v[j], c); } s += c; }
      out[i] = s; } return out; }
  function nearDupClusters(V){ const E = encodeRows(V); if (E) return nearDupEnc(V, E); return nearDupPlain(V); }
  function nearDupEnc(V, E){ const n = V.length, par = Array.from({ length: n }, (_, i) => i), find = i => { while (par[i] !== i){ par[i] = par[par[i]]; i = par[i]; } return i; };
    const seen = new Map(), join = (key, i) => { const j = seen.get(key); if (j == null) seen.set(key, i); else par[find(i)] = find(j); };
    const exactPair = new Map(); let exact = 0;
    E.forEach((s, i) => { if (s == null) return; if (exactPair.has(s)) exact++; else exactPair.set(s, i); join('F' + s, i);
      for (let j = 0; j < s.length; j++) join(j + ':' + s.slice(0, j) + '*' + s.slice(j + 1), i); });
    const g = new Map(); E.forEach((s, i) => { if (s == null) return; const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(i); });
    return { exact, clusters: [...g.values()].filter(c => c.length > 1).sort((a, b) => b.length - a.length) }; }
  function nearDupPlain(V){ const n = V.length, par = Array.from({ length: n }, (_, i) => i), find = i => { while (par[i] !== i){ par[i] = par[par[i]]; i = par[i]; } return i; };
    const seen = new Map(), join = (key, i) => { const j = seen.get(key); if (j == null) seen.set(key, i); else par[find(i)] = find(j); };
    const exactPair = new Map(); let exact = 0;
    V.forEach((v, i) => { if (!v) return; const full = v.join('\u0001'); if (exactPair.has(full)) exact++; else exactPair.set(full, i); join('F' + full, i);
      for (let j = 0; j < v.length; j++){ const c = v.slice(); c[j] = '*'; join(j + ':' + c.join('\u0001'), i); } });
    const g = new Map(); V.forEach((v, i) => { if (!v) return; const r = find(i); if (!g.has(r)) g.set(r, []); g.get(r).push(i); });
    return { exact, clusters: [...g.values()].filter(c => c.length > 1).sort((a, b) => b.length - a.length) }; }
  function zigzag(xs){ if (xs.length < 6) return false; const d = xs.slice(1).map((x, i) => x - xs[i]); if (d.some(x => x === 0)) return false;
    if (d.every((x, i) => i === 0 || Math.sign(x) !== Math.sign(d[i - 1])) && d.every(x => Math.abs(x) >= 2)) return true;            // 1,5,1,5 / 2,4,2,4…
    for (const per of [2, 3, 4]) if (xs.length >= 2 * per + 1 && new Set(xs.slice(0, per)).size === per && xs.every((x, i) => x === xs[i % per])) return true; // repeating 1,2,3,1,2,3
    return false; }
  const parseStamp = s => { s = String(s).trim(); if (!s) return null; if (/^\d{5}(\.\d+)?$/.test(s)){ const x = +s; return x > 30000 && x < 70000 ? (x - 25569) * 864e5 : null; }
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/); if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/); if (m) return Date.UTC(+m[3], m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); return null; };
  const normTxt = s => String(s || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآا]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  /* ================= table ================= */
  const NOT_BENFORD = /(عمر|سن|age|year|سنة|عام|هاتف|جوال|phone|mobile|رمز|code|zip|بريدي|رقم|id\b|معرف|معرّف)/i;
  function tableScan(cols, n, opt){
    opt = opt || {}; const flags = [], checks = [], digitRows = [];
    const num = cols.filter(c => c.type === 'numeric' && c.num), scales = cols.filter(c => c.type === 'scale' && c.num), nps = cols.filter(c => c.type === 'nps' && c.num);
    const dur = cols.find(c => c.type === 'numeric' && /(مدة|مده|زمن|duration|time taken|seconds)/i.test(c.name));
    /* digit tests */
    const cand = num.filter(c => !NOT_BENFORD.test(c.name)).map(c => ({ c, xs: c.num.filter(x => x != null && x > 0) })).filter(o => { if (o.xs.length < 100) return false; let mn = Infinity, mx = 0; for (const x of o.xs){ if (x < mn) mn = x; if (x > mx) mx = x; } return mx / mn >= 100 && new Set(o.xs).size >= 20; });
    if (!cand.length) checks.push(chk('benford', 'اختبار بنفورد للخانة الأولى والثانية', 'na', 'لا يوجد عمود مبالغ أو أعداد فيه 100 قيمة موجبة على الأقل تمتد على رتبتين عشريتين (نسبة الأكبر إلى الأصغر ≥ 100). قانون بنفورد لا ينطبق على المقاييس المحدودة والأعمار والرموز.'));
    else {
      const t1 = cand.map(o => benford1(o.xs)), t2 = cand.map(o => benford2(o.xs)), a1 = holm(t1.map(t => t.p)), a2 = holm(t2.map(t => t.p));
      cand.forEach((o, i) => { const r = t1[i], s = t2[i]; digitRows.push({ col: o.c.name, first: r, second: s, p1: a1[i], p2: a2[i] });
        if (a1[i] < .05 && r.mad > .012) flags.push(mk('benford1-' + i, `توزيع الخانة الأولى في «${o.c.name}» يبتعد عن قانون بنفورد`, r.mad > .015 ? 3 : 2, 'fabrication',
          { m: `n = ${r.n}، χ² = ${r.chi.toFixed(2)} (د.ح 8)، p بعد تصحيح هولم = ${pS(a1[i])}، MAD = ${r4(r.mad)} (${r.band})`, th: 'p مصحح < 0.05 وMAD > 0.012 (نطاقات نيغريني: 0.006 / 0.012 / 0.015)', b: 'قانون بنفورد (Benford 1938)؛ نطاقات المطابقة لنيغريني (Nigrini 2012)' }, { col: o.c.name }));
        if (s.n >= 100 && a2[i] < .05 && s.mad > .010) flags.push(mk('benford2-' + i, `توزيع الخانة الثانية في «${o.c.name}» يبتعد عن قانون بنفورد`, 2, 'fabrication',
          { m: `n = ${s.n}، χ² = ${s.chi.toFixed(2)} (د.ح 9)، p مصحح = ${pS(a2[i])}، MAD = ${r4(s.mad)} (${s.band})`, th: 'p مصحح < 0.05 وMAD > 0.010 (نطاقات نيغريني للخانة الثانية: 0.008 / 0.010 / 0.012)', b: 'نطاقات المطابقة للخانة الثانية (Nigrini 2012)' }, { col: o.c.name })); });
      checks.push(chk('benford', 'اختبار بنفورد للخانة الأولى والثانية', flags.some(x => /^benford/.test(x.id)) ? 'warn' : 'pass', `${cand.length} عمود مؤهل؛ تصحيح هولم عبر الأعمدة.`));
    }
    /* last digit + heaping on integer-valued columns */
    const intCols = num.filter(c => c !== dur).map(c => ({ c, xs: c.num.filter(x => x != null && Number.isInteger(x) && Math.abs(x) >= 10) })).filter(o => o.xs.length >= 100);
    if (!intCols.length) checks.push(chk('lastdigit', 'تجانس الخانة الأخيرة والتقريب (التكدّس)', 'na', 'لا يوجد عمود رقمي صحيح فيه 100 قيمة ≥ 10 على الأقل.'));
    else {
      const ld = intCols.map(o => lastDigit(o.xs)), ldOk = ld.map(t => t.n >= 100), hp = intCols.map(o => heaping(o.xs)), al = holm(ld.map(t => t.p)), ah = holm(hp.map(t => t.p)); let w = 0;
      intCols.forEach((o, i) => { if (ldOk[i] && al[i] < .05){ w++; flags.push(mk('lastdigit-' + i, `الخانة الأخيرة في «${o.c.name}» غير متجانسة`, 2, 'fabrication', { m: `n = ${ld[i].n}، χ² = ${ld[i].chi.toFixed(2)} (د.ح 9)، p مصحح = ${pS(al[i])}`, th: 'p مصحح بهولم < 0.05 مقابل توزيع منتظم 10% (أعداد صحيحة ≥ 100)', b: 'اختبار الخانة الأخيرة (Nigrini 2012؛ Beber & Scacco 2012)' }, { col: o.c.name })); }
        if (ah[i] < .05 && hp[i].whipple > 125){ w++; flags.push(mk('heap-' + i, `تقريب مفرط إلى 0 أو 5 في «${o.c.name}»`, hp[i].whipple > 175 ? 3 : 2, 'fabrication', { m: `${pct(hp[i].share)} من ${hp[i].n} قيمة تنتهي بـ0 أو 5 (المتوقع 20%)، مؤشر ويبل = ${hp[i].whipple.toFixed(0)}، p مصحح = ${pS(ah[i])}`, th: 'مؤشر ويبل > 125 وp مصحح < 0.05', b: 'مؤشر ويبل (الأمم المتحدة، تقييم جودة بيانات العمر)' }, { col: o.c.name })); } });
      checks.push(chk('lastdigit', 'تجانس الخانة الأخيرة والتقريب (التكدّس)', w ? 'warn' : 'pass', `${intCols.length} عمود صحيح القيم.`));
    }
    /* response vectors */
    const items = scales.concat(nps), rowsIdx = Array.from({ length: n }, (_, i) => i);
    const straight = [], zz = [];
    if (scales.length >= 5){ rowsIdx.forEach(i => { const xs = scales.map(c => c.num[i]).filter(x => x != null); if (xs.length >= 5 && xs.every(x => x === xs[0])) straight.push(i); else if (zigzag(xs)) zz.push(i); });
      const sh = straight.length / n; if (straight.length) flags.push(mk('straight', `إجابات بخط مستقيم (القيمة نفسها لكل البنود) في ${straight.length} استجابة`, sh > .1 ? 3 : sh > .03 ? 2 : 1, 'fabrication',
        { m: `${straight.length} من ${n} (${pct(sh)}) على ${scales.length} بنداً ترتيبياً`, th: '5 بنود مجابة على الأقل كلها بالقيمة نفسها', b: 'رصد الإجابات غير المكترثة (Meade & Craig 2012)؛ ISO 20252:2019 (تحقق جودة بيانات المسوح)' }, { rows: straight }));
      if (zz.length) flags.push(mk('zigzag', `نمط متعرج أو دوري في ${zz.length} استجابة`, zz.length / n > .03 ? 2 : 1, 'fabrication',
        { m: `${zz.length} من ${n}`, th: '6 بنود على الأقل بتناوب بفرق ≥ 2 كل خطوة أو تكرار دوري (1،2،3،1،2،3)', b: 'أنماط الإجابة غير المكترثة (Meade & Craig 2012)' }, { rows: zz }));
      checks.push(chk('patterns', 'الخط المستقيم والنمط المتعرج', straight.length || zz.length ? 'warn' : 'pass', `${scales.length} بنداً ترتيبياً.`));
    } else checks.push(chk('patterns', 'الخط المستقيم والنمط المتعرج', 'na', 'يلزم 5 بنود ترتيبية على الأقل.'));
    const vecCols = cols.filter(c => !['id', 'pii', 'ignore', 'text'].includes(c.type) && c !== dur);
    if (vecCols.length >= 5){ const V = rowsIdx.map(i => { const v = vecCols.map(c => c.raw[i]); return v.filter(x => x !== '').length >= .8 * v.length ? v : null; });
      const ex = nearDupClusters(V).exact; let exRows = [], seen = new Map(); V.forEach((v, i) => { if (!v) return; const k = v.join('\u0001'); if (seen.has(k)) exRows.push([seen.get(k) + 1, i + 1]); else seen.set(k, i); });
      if (ex) flags.push(mk('dupexact', `${ex} استجابة مطابقة تماماً لاستجابة أخرى`, ex / n > .02 ? 3 : 2, 'duplication', { m: `${ex} تكرار على ${vecCols.length} عموداً (بلا المعرفات والبيانات الشخصية والمدة)`, th: 'تطابق كل القيم المجابة', b: 'ISO 20252:2019؛ نسبة التطابق القصوى بين الاستجابات (Kuriakose & Robbins 2016)' }, { pairs: exRows.slice(0, 50) }));
      checks.push(chk('dupexact', 'الاستجابات المكررة تماماً', ex ? 'fail' : 'pass', `${vecCols.length} عموداً.`)); }
    if (items.length >= 10){ const stS = new Set(straight), V = rowsIdx.map(i => { if (stS.has(i)) return null; const v = items.map(c => c.num[i] == null ? '' : String(c.num[i])); return v.filter(x => x !== '').length >= .8 * v.length ? v : null; });
      const r = nearDupClusters(V), inC = r.clusters.reduce((a, c) => a + c.length, 0);
      if (r.clusters.length) flags.push(mk('neardup', `${r.clusters.length} مجموعة من الاستجابات شبه المتطابقة (تختلف في بند واحد على الأكثر)`, inC / n > .05 ? 3 : 2, 'duplication',
        { m: `${inC} استجابة في ${r.clusters.length} مجموعة، أكبرها ${r.clusters[0].length}، على ${items.length} بنداً (بلا الخط المستقيم)`, th: 'مسافة هامنغ ≤ 1 على 10 بنود على الأقل', b: 'نسبة التطابق القصوى بين الاستجابات (Kuriakose & Robbins 2016)' }, { clusters: r.clusters.slice(0, 20).map(c => c.map(i => i + 1)) }));
      checks.push(chk('neardup', 'الاستجابات شبه المتطابقة', r.clusters.length ? 'warn' : 'pass', `${items.length} بنداً. قد تتطابق إجابات صادقة بالصدفة إذا كانت الإجابات متركزة.`));
    } else checks.push(chk('neardup', 'الاستجابات شبه المتطابقة', 'na', `يلزم 10 بنود ترتيبية أو رقمية على الأقل (المتاح ${items.length}).`));
    /* identical open text */
    const tcols = cols.filter(c => c.type === 'text'); let tg = [];
    tcols.forEach(c => { const m = new Map(); c.raw.forEach((v, i) => { const k = normTxt(v); if (k.length >= 20 && k.split(' ').length >= 4){ if (!m.has(k)) m.set(k, []); m.get(k).push(i + 1); } });
      m.forEach((rs, k) => { if (rs.length > 1) tg.push({ col: c.name, text: String(c.raw[rs[0] - 1]).slice(0, 120), rows: rs }); }); });
    if (tg.length){ const mx = Math.max(...tg.map(g => g.rows.length)); flags.push(mk('sametext', `${tg.length} نص مفتوح مكرر حرفياً عند أكثر من مستجيب`, mx >= 5 ? 3 : 2, 'duplication', { m: `${tg.reduce((a, g) => a + g.rows.length, 0)} إجابة في ${tg.length} مجموعة، أكبرها ${mx}`, th: 'نص من 4 كلمات و20 حرفاً على الأقل متطابق بعد التطبيع', b: 'ممارسات كشف الاستجابات المختلقة (Pew Research 2020؛ ISO 20252)' }, { groups: tg.slice(0, 20) })); }
    checks.push(chk('sametext', 'النصوص المفتوحة المتطابقة', tcols.length ? (tg.length ? 'warn' : 'pass') : 'na', tcols.length ? `${tcols.length} عمود نصي.` : 'لا توجد أعمدة نص مفتوح.'));
    /* out of range */
    const oor = [];
    scales.forEach(c => c.num.forEach((x, i) => { if (x != null && (x < (c.lo ?? 1) || x > (c.hi ?? 5))) oor.push([c.name, i + 1, x]); }));
    nps.forEach(c => c.num.forEach((x, i) => { if (x != null && (x < 0 || x > 10)) oor.push([c.name, i + 1, x]); }));
    num.forEach(c => { const lim = /(عمر|age)/i.test(c.name) ? [0, 120] : /(%|نسبة|percent)/i.test(c.name) ? [0, 100] : /(عدد|count|سنوات|خبرة|مدة|duration|seconds|كمية)/i.test(c.name) ? [0, Infinity] : null;
      if (lim) c.num.forEach((x, i) => { if (x != null && (x < lim[0] || x > lim[1])) oor.push([c.name, i + 1, x]); }); });
    if (oor.length) flags.push(mk('range', `${oor.length} قيمة مستحيلة أو خارج المدى`, 3, 'inconsistency', { m: `${oor.length} خلية`, th: 'مقياس ليكرت خارج نقاطه، NPS خارج 0–10، عمر خارج 0–120، نسبة خارج 0–100، عدد أو مدة سالبة', b: 'ISO 8000-8 (جودة البيانات: الصحة النحوية والدلالية)' }, { cells: oor.slice(0, 50) }));
    checks.push(chk('range', 'القيم المستحيلة وخارج المدى', oor.length ? 'fail' : 'pass', 'المدى يُستنتج من نوع العمود واسمه فقط.'));
    /* robust outliers */
    let ol = 0;
    num.concat(nps).forEach(c => { const idx = [], xs = []; c.num.forEach((x, i) => { if (x != null){ idx.push(i); xs.push(x); } }); if (xs.length < 20) return; const r = modZ(xs); if (!r.z) return;
      const hit = idx.filter((_, k) => Math.abs(r.z[k]) > 3.5); if (!hit.length) return; ol++;
      flags.push(mk('outlier-' + ol, `${hit.length} قيمة متطرفة في «${c.name}»`, hit.length / xs.length > .05 ? 2 : 1, 'inconsistency', { m: `${hit.length} من ${xs.length}؛ الوسيط ${+r.med.toFixed(3)}، MAD = ${+r.mad.toFixed(3)}`, th: '|z المعدّل| > 3.5', b: 'الدرجة المعيارية المعدّلة (Iglewicz & Hoaglin 1993)' }, { col: c.name, rows: hit.slice(0, 50).map(i => i + 1) })); });
    checks.push(chk('outliers', 'القيم المتطرفة (z المعدّل)', ol ? 'warn' : 'pass', 'الأعمدة الرقمية وNPS ذات 20 قيمة فأكثر وتشتت غير صفري.'));
    /* duration */
    if (dur){ const xs = dur.num.filter(x => x != null), s = [...xs].sort((a, b) => a - b), med = STX().q(s, .5), fast = [], slow = [];
      dur.num.forEach((x, i) => { if (x == null) return; if (x < med / 3) fast.push(i + 1); else if (x > med * 10) slow.push(i + 1); });
      if (fast.length) flags.push(mk('speed', `${fast.length} استجابة سريعة جداً`, fast.length / xs.length > .05 ? 3 : 2, 'fabrication', { m: `${fast.length} من ${xs.length}؛ وسيط المدة ${f0(med)}`, th: 'أقل من ثلث الوسيط', b: 'المستجيبون المتعجّلون (Greszki, Meyer & Schoen 2015)' }, { rows: fast }));
      if (slow.length) flags.push(mk('slow', `${slow.length} استجابة طويلة جداً`, 1, 'inconsistency', { m: `${slow.length} من ${xs.length}`, th: 'أكثر من 10 أضعاف الوسيط (انقطاع أو استئناف)', b: 'مؤشرات مدة الإجابة (Leiner 2019)' }, { rows: slow }));
      checks.push(chk('duration', 'شذوذ مدة الإجابة', fast.length ? 'warn' : 'pass', `عمود «${dur.name}».`)); }
    else checks.push(chk('duration', 'شذوذ مدة الإجابة', 'na', 'لا يوجد عمود مدة إجابة.'));
    /* timestamps */
    const tc = cols.find(c => /(وقت|تاريخ|طابع|timestamp|time|date|submitted|start|end|بدء|انتهاء|إرسال)/i.test(c.name) && c !== dur && c.type !== 'scale');
    if (tc){ const ts = tc.raw.map(parseStamp).filter(x => x != null).sort((a, b) => a - b);
      if (ts.length >= 20){ const d = ts.slice(1).map((x, i) => (x - ts[i]) / 1000), nz = d.filter(x => x > 0), cnt = new Map(); nz.forEach(x => cnt.set(x, (cnt.get(x) || 0) + 1));
        const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0] || [0, 0], share = nz.length ? top[1] / nz.length : 0, m = STX().mean(nz), cv = nz.length > 2 ? STX().sd(nz) / m : NaN, same = d.filter(x => x === 0).length / d.length;
        if (share >= .5 && nz.length >= 10 || cv < .1) flags.push(mk('regular', `أوقات الإرسال في «${tc.name}» منتظمة على نحو غير طبيعي`, 3, 'fabrication', { m: `${pct(share)} من الفواصل تساوي ${top[0]} ث؛ معامل الاختلاف للفواصل ${isFinite(cv) ? cv.toFixed(3) : '—'}`, th: 'فاصل واحد يتكرر في ≥ 50% من الفواصل أو معامل اختلاف < 0.1 (الإرسال البشري يتبع عملية عشوائية)', b: 'نموذج بواسون لأوقات الوصول؛ أدلة الكشف عن الإدخال الآلي' }));
        if (same >= .2) flags.push(mk('sametime', `${pct(same)} من الاستجابات تحمل الوقت نفسه`, 2, 'duplication', { m: `${pct(same)} فواصل صفرية`, th: '≥ 20%', b: 'قد يدل على استيراد دفعي أو إدخال آلي' }));
        checks.push(chk('timestamps', 'انتظام أوقات الإرسال', flags.some(x => x.id === 'regular' || x.id === 'sametime') ? 'warn' : 'pass', `${ts.length} وقتاً مقروءاً في «${tc.name}».`));
      } else checks.push(chk('timestamps', 'انتظام أوقات الإرسال', 'na', `تعذّرت قراءة 20 وقتاً على الأقل في «${tc.name}».`)); }
    else checks.push(chk('timestamps', 'انتظام أوقات الإرسال', 'na', 'لا يوجد عمود وقت أو تاريخ.'));
    /* inliers */
    if (scales.length >= 3){ const rows = [], M = []; rowsIdx.forEach(i => { const r = scales.map(c => c.num[i]); if (r.every(x => x != null)){ rows.push(i); M.push(r); } });
      const res = M.length >= Math.max(30, 5 * scales.length) ? mahal(M) : null;
      if (res){ const k = scales.length, hit = []; res.d2.forEach((d, j) => { const lo = STX().gammp(k / 2, d / 2); if (lo < .001 && M[j].every((x, a) => Math.abs(x - res.mu[a]) < res.sd[a])) hit.push(rows[j] + 1); });
        if (hit.length) flags.push(mk('inlier', `${hit.length} استجابة قريبة من المتوسط على كل البنود على نحو غير معتاد`, hit.length / M.length > .03 ? 2 : 1, 'fabrication', { m: `${hit.length} من ${M.length} حالة كاملة على ${k} بنداً`, th: 'P(χ²_k ≤ D²) < 0.001 مع |انحراف| < انحراف معياري واحد في كل بند', b: 'مسافة ماهالانوبيس؛ استجابات قريبة من المتوسط بشكل مريب في كشف البيانات المختلقة (Blasius & Thiessen 2012)' }, { rows: hit }));
        checks.push(chk('inlier', 'استجابات قريبة من المتوسط بشكل مريب (مسافة ماهالانوبيس الصغيرة)', hit.length ? 'warn' : 'pass', `${M.length} حالة كاملة.`)); }
      else checks.push(chk('inlier', 'استجابات قريبة من المتوسط بشكل مريب', 'na', 'حالات كاملة غير كافية أو مصفوفة تغاير منفردة.')); }
    else checks.push(chk('inlier', 'استجابات قريبة من المتوسط بشكل مريب', 'na', 'يلزم 3 بنود ترتيبية على الأقل.'));
    return { flags: flags.sort((a, b) => b.severity - a.severity), checks, digits: digitRows };
  }
  const f0 = x => Number.isFinite(x) ? (+x.toFixed(1)).toString() : '—';

  /* ================= text ================= */
  const INV = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
  const PF = /[\uFB50-\uFDFF\uFE70-\uFEFC]/g;
  function textScan(blocks){
    const flags = [], checks = [], inv = { bidi: [], zw: [], marks: [] }, homo = [], pfLoc = []; let pfN = 0;
    const where = b => b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?');
    blocks.forEach(b => { const s = b.text || ''; let m; INV.lastIndex = 0;
      while ((m = INV.exec(s))){ const c = m[0].charCodeAt(0), cp = 'U+' + c.toString(16).toUpperCase().padStart(4, '0'), item = { cp, at: where(b) };
        if ((c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069)) inv.bidi.push(item); else if (c === 0x200B || c === 0xFEFF) inv.zw.push(item); else inv.marks.push(item); }
      const p = s.match(PF); if (p){ pfN += p.length; if (pfLoc.length < 10) pfLoc.push(where(b)); }
      for (const w of s.match(/[\p{L}\p{M}]{2,}/gu) || []){ const sc = (/\p{Script=Latin}/u.test(w) ? 1 : 0) + (/\p{Script=Cyrillic}/u.test(w) ? 1 : 0) + (/\p{Script=Greek}/u.test(w) ? 1 : 0); if (sc >= 2 && homo.length < 200) homo.push({ w, at: where(b) }); } });
    const lst = a => [...new Set(a.slice(0, 8).map(x => x.cp + ' (' + x.at + ')'))].join('، ');
    if (inv.bidi.length) flags.push(mk('bidi', `${inv.bidi.length} محرف تحكم بالاتجاه (تجاوز أو عزل)`, 3, 'hidden-content', { m: lst(inv.bidi), th: 'أي محرف من U+202A–202E أو U+2066–2069', b: 'اعتبارات أمان يونيكود (Unicode TR#36)؛ ثغرة «المصدر الطروادي» CVE-2021-42574' }, { at: inv.bidi.slice(0, 50) }));
    if (inv.zw.length) flags.push(mk('zw', `${inv.zw.length} محرف عرض صفري غير مرئي`, 2, 'hidden-content', { m: lst(inv.zw), th: 'U+200B أو U+FEFF داخل النص', b: 'Unicode TR#36 (مخاطر المحارف غير المرئية)؛ تُستعمل لإفساد البحث أو لتمرير نص منسوخ' }, { at: inv.zw.slice(0, 50) }));
    if (inv.marks.length) flags.push(mk('marks', `${inv.marks.length} علامة اتجاه أو وصل غير مرئية`, 1, 'hidden-content', { m: lst(inv.marks), th: 'U+200C–200F', b: 'Unicode TR#9؛ كثيراً ما تكون مشروعة في النص المختلط العربي واللاتيني' }, { at: inv.marks.slice(0, 50) }));
    if (homo.length) flags.push(mk('homoglyph', `${homo.length} كلمة تخلط حروفاً لاتينية وسيريلية أو يونانية`, 3, 'tampering', { m: homo.slice(0, 8).map(x => `«${x.w}» (${x.at})`).join('، '), th: 'حرفان من نظامي كتابة مختلفين أو أكثر داخل كلمة واحدة', b: 'الحروف المتشابهة من أنظمة كتابة مختلطة (Unicode TR#39)' }, { words: homo.slice(0, 50) }));
    if (pfN) flags.push(mk('presform', `${pfN} حرفاً عربياً بأشكال العرض`, 1, 'hidden-content', { m: `${pfN} محرفاً، منها في ${pfLoc.join('، ')}`, th: 'U+FB50–FDFF أو U+FE70–FEFC', b: 'Unicode §9.2: أشكال العرض للتوافق فقط؛ شائعة في نصوص PDF القديمة، وتعطّل البحث والمطابقة' }));
    checks.push(chk('invisible', 'المحارف غير المرئية ومحارف الاتجاه', inv.bidi.length ? 'fail' : inv.zw.length || inv.marks.length ? 'warn' : 'pass', 'فحص كل نص الوثيقة المستخرج.'));
    checks.push(chk('homoglyph', 'الكلمات المختلطة الأنظمة (حروف متشابهة الشكل)', homo.length ? 'fail' : 'pass', 'لاتيني/سيريلي/يوناني داخل كلمة واحدة.'));
    checks.push(chk('presform', 'أشكال العرض العربية', pfN ? 'warn' : 'pass', ''));
    return { flags, checks };
  }

  /* ================= numeric consistency ================= */
  const toN = s => { s = String(s == null ? '' : s).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776).replace(/[٬,\s\u00A0]/g, '').replace('٫', '.').replace(/[%٪]$/, '').replace(/^[(]?([\-−]?[\d.]+)[)]?$/, '$1').replace('−', '-');
    return /^-?\d+(\.\d+)?$/.test(s) ? +s : null; };
  const isPct = s => /[%٪]\s*$/.test(String(s || '').trim());
  const TOTAL_RX = /^(ال)?(مجموع|إجمالي|اجمالي|الإجمالي|المجموع الكلي|المجموع العام|الاجمالي)|^(grand\s+)?total|^sum$/i;
  const decs = x => { const s = String(x); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
  function numericScan(doc, now){
    const flags = [], checks = [], totals = [], pcts = []; now = now || Date.now();
    (doc.tables || []).forEach((t, ti) => { const rows = (t.rows || []).map(r => (r || []).map(c => String(c == null ? '' : c).trim())); if (rows.length < 3) return;
      const w = Math.max(...rows.map(r => r.length)); let start = 1;
      rows.forEach((r, ri) => { if (ri === 0) return; const lab = r.slice(0, 2).find(x => x && toN(x) == null) || '';
        if (TOTAL_RX.test(lab.trim())){ for (let j = 0; j < w; j++){ const tot = toN(r[j]); if (tot == null) continue; const part = rows.slice(start, ri).map(x => x[j]).filter(x => toN(x) != null);
            if (part.length < 2) continue; const vs = part.map(toN), s = vs.reduce((a, b) => a + b, 0), unit = Math.pow(10, -Math.max(decs(r[j] && toN(r[j])), ...vs.map(decs)));
            const pc = isPct(r[j]) || part.every(isPct), tol = Math.max(pc ? 1.5 : unit * part.length / 2, Math.abs(tot) * .001);
            if (Math.abs(s - tot) > tol) totals.push({ table: ti + 1, row: ri + 1, col: (rows[0][j] || ('عمود ' + (j + 1))), total: tot, sum: +s.toFixed(6), at: t.at }); }
          start = ri + 1; } });
      for (let j = 0; j < w; j++){ const body = rows.slice(1).filter(r => !TOTAL_RX.test((r.slice(0, 2).find(x => x && toN(x) == null) || '').trim())).map(r => r[j]).filter(Boolean);
        if (body.length >= 3 && body.filter(isPct).length >= .8 * body.length){ const s = body.map(toN).filter(x => x != null).reduce((a, b) => a + b, 0); if (s >= 50 && s <= 150 && Math.abs(s - 100) > 3) pcts.push({ where: `جدول ${ti + 1}، «${rows[0][j] || ('عمود ' + (j + 1))}»`, sum: +s.toFixed(2), n: body.length }); } } });
    // per sentence: a paragraph often mixes unrelated percentages, a sentence that lists a distribution does not
    (doc.blocks || []).forEach(b => String(b.text || '').split(/(?<=[.!?؟])\s+|\n+/).forEach(sen => { // groups of percentages close together (a listed distribution)
      const all = [...sen.matchAll(/[\d٠-٩]+(?:[.٫][\d٠-٩]+)?\s*[%٪]/g)], groups = []; let g = [];
      all.forEach((m, k) => { if (g.length && m.index - (all[k - 1].index + all[k - 1][0].length) > 30){ groups.push(g); g = []; } g.push(m[0]); }); if (g.length) groups.push(g);
      groups.forEach(ps => { if (ps.length >= 3){ const s = ps.map(toN).reduce((a, x) => a + (x || 0), 0); if (s >= 80 && s <= 120 && Math.abs(s - 100) > 3) pcts.push({ where: b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?'), sum: +s.toFixed(2), n: ps.length }); } }); }));
    if (totals.length) flags.push(mk('totals', `${totals.length} صف مجموع لا يساوي مجموع عموده`, 3, 'inconsistency', { m: totals.slice(0, 6).map(x => `جدول ${x.table} صف ${x.row} «${x.col}»: المذكور ${x.total} والمحسوب ${x.sum}`).join('؛ '), th: 'فرق أكبر من نصف وحدة التقريب لكل قيمة أو 0.1% (1.5 نقطة للنسب)', b: 'ISO 8000-8 (الاتساق الداخلي)؛ إجراءات التدقيق التحليلي ISA 520' }, { items: totals }));
    checks.push(chk('totals', 'صفوف المجموع مقابل مجموع الأعمدة', totals.length ? 'fail' : (doc.tables || []).length ? 'pass' : 'na', 'يُعرَف صف المجموع بكلمة «المجموع» أو «الإجمالي» (أو مقابلها الإنجليزي) في أول خليتين.'));
    { let run = []; const flush = () => { if (run.length >= 3){ const s = run.reduce((a, x) => a + x.v, 0); if (s >= 50 && s <= 150 && Math.abs(s - 100) > 3) pcts.push({ where: run[0].at + ' وما بعدها (قائمة)', sum: +s.toFixed(2), n: run.length }); } run = []; };
      (doc.blocks || []).forEach(b => { const t = String(b.text || ''), ps = t.match(/[\d٠-٩]+(?:[.٫][\d٠-٩]+)?\s*[%٪]/g);
        if (ps && ps.length === 1 && t.replace(ps[0], '').trim().split(/\s+/).length <= 6) run.push({ v: toN(ps[0]) || 0, at: b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?') }); else flush(); }); flush(); }
    if (pcts.length) flags.push(mk('pctsum', `${pcts.length} مجموعة نسب مئوية لا يقترب مجموعها من 100%`, 3, 'inconsistency', { m: pcts.slice(0, 6).map(x => `${x.where}: ${x.n} نسب مجموعها ${x.sum}%`).join('؛ '), th: 'المجموع بين 50 و150 ويبعد أكثر من 3 نقاط عن 100 (80–120 في الفقرات)', b: 'الاتساق الحسابي؛ قد يكون مشروعاً إذا كانت الفئات غير متنافية' }, { items: pcts }));
    checks.push(chk('pctsum', 'مجاميع النسب المئوية', pcts.length ? 'warn' : 'pass', ''));
    /* same labelled quantity, different values */
    const LQ = /((?:عدد|إجمالي|اجمالي|مجموع|نسبة|مبلغ|قيمة|ميزانية|حجم|total|number of)\s+[\u0600-\u06FFa-zA-Z]+(?:\s+[\u0600-\u06FFa-zA-Z]+)?)\s*(?:[:=]|هو|هي|بلغ|بلغت|يبلغ|تبلغ)?\s*([\d٠-٩][\d٠-٩.,٬٫]*\s*[%٪]?)/gi;
    const qm = new Map(); (doc.blocks || []).forEach(b => { let m; LQ.lastIndex = 0; while ((m = LQ.exec(b.text || ''))){ const k = normTxt(m[1]), v = toN(m[2].trim()); if (v == null || (v >= 1900 && v <= 2100 && Number.isInteger(v))) continue;
      if (!qm.has(k)) qm.set(k, { label: m[1], vals: new Map() }); const e = qm.get(k); if (!e.vals.has(v)) e.vals.set(v, b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?')); } });
    const LQ2 = /([\u0600-\u06FF]{3,})\s+(?:البالغ|البالغة|المقدر|المقدرة)\s+(عدد|قيمت|نسبت|مبلغ)(?:ها|هم|ه)\s+([\d٠-٩][\d٠-٩.,٬٫]*)/g, LQK = { 'عدد': 'عدد', 'قيمت': 'قيمة', 'نسبت': 'نسبة', 'مبلغ': 'مبلغ' };
    (doc.blocks || []).forEach(b => { let m; LQ2.lastIndex = 0; while ((m = LQ2.exec(b.text || ''))){ const label = LQK[m[2]] + ' ' + m[1], k = normTxt(label), v = toN(m[3]); if (v == null) continue;
      if (!qm.has(k)) qm.set(k, { label, vals: new Map() }); const e = qm.get(k); if (!e.vals.has(v)) e.vals.set(v, b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?')); } });
    const qd = [...qm.values()].filter(e => e.vals.size > 1);
    if (qd.length) flags.push(mk('samequant', `${qd.length} كمية مسمّاة وردت بقيم مختلفة`, 3, 'inconsistency', { m: qd.slice(0, 6).map(e => `«${e.label}»: ${[...e.vals].map(([v, w]) => v + ' (' + w + ')').join(' / ')}`).join('؛ '), th: 'التسمية نفسها بعد التطبيع متبوعة بعددين مختلفين', b: 'الاتساق الداخلي (ISO 8000-8)؛ قد يكون الاختلاف مشروعاً لسنوات أو فئات مختلفة' }, { items: qd.slice(0, 30).map(e => ({ label: e.label, values: [...e.vals.keys()] })) }));
    checks.push(chk('samequant', 'الكمية نفسها بقيم مختلفة', qd.length ? 'warn' : 'pass', 'رصد بأنماط نصية؛ لا يفهم السياق.'));
    /* dates */
    const bad = [], fut = [], DIM = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
    (doc.blocks || []).forEach(b => { const s = (b.text || '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632); const at = b.page ? 'ص ' + b.page : 'فقرة ' + (b.i || '?');
      const test = (y, mo, d, raw) => { if (y < 1700){ if (mo < 1 || mo > 12 || d < 1 || d > 30) bad.push({ raw, at }); return; } if (mo < 1 || mo > 12 || d < 1 || d > DIM(y, mo)) bad.push({ raw, at }); else if (Date.UTC(y, mo - 1, d) > now + 864e5) fut.push({ raw, at }); };
      let m; const r1 = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, r2 = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g;
      while ((m = r1.exec(s))) test(+m[1], +m[2], +m[3], m[0]); while ((m = r2.exec(s))) test(+m[3], +m[2], +m[1], m[0]); });
    if (bad.length) flags.push(mk('baddate', `${bad.length} تاريخ مستحيل`, 3, 'inconsistency', { m: bad.slice(0, 8).map(x => `${x.raw} (${x.at})`).join('، '), th: 'شهر خارج 1–12 أو يوم يتجاوز أيام الشهر (بصيغة يوم/شهر/سنة أو سنة-شهر-يوم)', b: 'ISO 8601؛ قد يكون التاريخ بصيغة شهر/يوم الأمريكية' }, { items: bad.slice(0, 50) }));
    if (fut.length) flags.push(mk('futdate', `${fut.length} تاريخ في المستقبل`, 1, 'inconsistency', { m: fut.slice(0, 8).map(x => `${x.raw} (${x.at})`).join('، '), th: 'بعد تاريخ اليوم', b: 'مشروع في الخطط والمواعيد النهائية؛ مريب في وقائع ماضية' }, { items: fut.slice(0, 50) }));
    checks.push(chk('dates', 'التواريخ المستحيلة والمستقبلية', bad.length ? 'fail' : fut.length ? 'warn' : 'pass', 'التواريخ الرقمية الكاملة فقط؛ السنوات قبل 1700 تُعامل هجرية.'));
    return { flags, checks };
  }

  /* ================= PDF ================= */
  const latin1 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 65536) s += String.fromCharCode.apply(null, u8.subarray(i, i + 65536)); return s; };
  function pdfStr(raw){ if (raw == null) return null; let bytes;
    if (raw[0] === '<'){ const h = raw.slice(1, -1).replace(/\s/g, ''); bytes = []; for (let i = 0; i < h.length; i += 2) bytes.push(parseInt(h.substr(i, 2).padEnd(2, '0'), 16)); }
    else { const s = raw.slice(1, -1); bytes = []; for (let i = 0; i < s.length; i++){ let c = s[i]; if (c === '\\'){ const nx = s[++i]; const map = { n: 10, r: 13, t: 9, b: 8, f: 12 }; if (map[nx] != null) bytes.push(map[nx]); else if (/[0-7]/.test(nx)){ let o = nx; while (o.length < 3 && /[0-7]/.test(s[i + 1])) o += s[++i]; bytes.push(parseInt(o, 8) & 255); } else if (nx === '\n' || nx === '\r'){} else bytes.push(nx.charCodeAt(0)); } else bytes.push(c.charCodeAt(0)); } }
    if (bytes[0] === 0xFE && bytes[1] === 0xFF){ let o = ''; for (let i = 2; i + 1 < bytes.length; i += 2) o += String.fromCharCode(bytes[i] << 8 | bytes[i + 1]); return o; }
    return String.fromCharCode(...bytes); }
  const STRRX = '(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)';
  function allKey(s, key){ const rx = new RegExp('/' + key + '\\s*' + STRRX, 'g'), out = []; let m; while ((m = rx.exec(s))) out.push(pdfStr(m[1])); return out; }
  function pdfDate(s){ if (!s) return null; const m = String(s).match(/(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+\-])?(\d{2})?'?(\d{2})?/); if (!m) return null;
    let t = Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0); if (m[7] === '+' || m[7] === '-') t -= (m[7] === '+' ? 1 : -1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) * 6e4; return t; }
  const isoDate = s => { if (!s) return null; const t = Date.parse(s); return isNaN(t) ? null : t; };
  const EDITORS = /(ilovepdf|smallpdf|sejda|pdfescape|pdf-xchange|foxit phantom|nitro|pdfelement|wondershare|pdf candy|pdffiller|dochub|sodapdf|pdf2go|abcpdf|pdf-lib|pypdf|itext|qpdf|ghostscript|photoshop|inkscape|libreoffice draw|acrobat pro|adobe acrobat(?! distiller| pdflibrary))/i;
  async function inflate(u8){ if (typeof DecompressionStream === 'undefined') return null; try { const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(); w.write(u8).catch(() => {}); w.close().catch(() => {});
    const r = ds.readable.getReader(), parts = []; let n = 0; for (;;){ const { done, value } = await r.read(); if (done) break; parts.push(value); n += value.length; if (n > 2e7) break; }
    const o = new Uint8Array(n); let k = 0; parts.forEach(p => { o.set(p.subarray(0, n - k), k); k += p.length; }); return o; } catch (e) { return null; } }
  async function pdfScan(u8, now){
    now = now || Date.now(); const flags = [], checks = [], s0 = latin1(u8); let s = s0;
    // decompress object streams so dictionaries hidden inside them are visible
    const rx = /<<((?:(?!stream)[\s\S]){0,600}?\/Type\s*\/ObjStm[\s\S]{0,600}?)>>\s*stream\r?\n/g; let m, extra = 0;
    while ((m = rx.exec(s0)) && extra < 3e7){ if (!/FlateDecode/.test(m[1])) continue; const L = (m[1].match(/\/Length\s+(\d+)(?!\s+\d+\s+R)/) || [])[1]; const st = m.index + m[0].length; const end = L ? st + +L : s0.indexOf('endstream', st);
      const o = await inflate(u8.subarray(st, end)); if (o){ s += '\n' + latin1(o); extra += o.length; } }
    const lin = /\/Linearized/.test(s0.slice(0, 2048)), eof = (s0.match(/%%EOF/g) || []).length, prev = (s0.match(/\/Prev\s+\d+/g) || []).length, upd = Math.max(prev - (lin ? 1 : 0), eof - 1 - (lin ? 1 : 0), 0);   // a linearized file's first-page trailer carries one /Prev of its own
    const meta = { eof, prev, updates: upd, linearized: lin };
    if (upd) flags.push(mk('pdfupd', `الملف حُفظ بتحديثات تزايدية (${upd})`, upd >= 3 ? 3 : 2, 'tampering', { m: `${eof} علامة %%EOF و${prev} مرجع /Prev${lin ? ' (ملف خطي)' : ''}`, th: 'أكثر من مقطع xref واحد بعد استبعاد التخطيط الخطي', b: 'ISO 32000-1 §7.5.6 (التحديث التزايدي)؛ قد يكون توقيعاً أو تعبئة نموذج مشروعة' }));
    checks.push(chk('pdfupd', 'التحديثات التزايدية', upd ? 'warn' : 'pass', meta.eof + ' علامة %%EOF.'));
    const info = { Producer: allKey(s, 'Producer'), Creator: allKey(s, 'Creator'), CreationDate: allKey(s, 'CreationDate'), ModDate: allKey(s, 'ModDate') };
    const xmp = k => { const r = s.match(new RegExp('<' + k + '>([^<]*)</' + k + '>')) || s.match(new RegExp(k + '="([^"]*)"')); return r ? r[1].trim() : null; };
    const X = { create: xmp('xmp:CreateDate'), modify: xmp('xmp:ModifyDate'), producer: xmp('pdf:Producer'), tool: xmp('xmp:CreatorTool') };
    const last = a => a.length ? a[a.length - 1] : null, cd = pdfDate(last(info.CreationDate)), md = pdfDate(last(info.ModDate));
    Object.assign(meta, { producer: last(info.Producer), creator: last(info.Creator), created: cd, modified: md, xmp: X });
    const dshow = t => t == null ? '—' : new Date(t).toISOString().replace('T', ' ').slice(0, 19);
    const dates = []; if (new Set(info.CreationDate.map(pdfDate)).size > 1) dates.push(mk('pdfcd', 'تاريخ الإنشاء تغيّر بين نسخ الملف', 4, 'tampering', { m: info.CreationDate.map(x => dshow(pdfDate(x))).join(' ← '), th: 'أكثر من قيمة /CreationDate في التحديثات', b: 'ISO 32000-1 §14.3.3؛ تاريخ الإنشاء لا يتغير عادة' }));
    if (cd != null && md != null && md < cd - 6e4) dates.push(mk('pdfdorder', 'تاريخ التعديل أسبق من تاريخ الإنشاء', 3, 'inconsistency', { m: `الإنشاء ${dshow(cd)}، التعديل ${dshow(md)}`, th: 'ModDate < CreationDate بأكثر من دقيقة', b: 'ISO 32000-1 §14.3.3' }));
    [['CreationDate', cd], ['ModDate', md]].forEach(([k, t]) => { if (t != null && t > now + 864e5) dates.push(mk('pdffut-' + k, `/${k} في المستقبل`, 2, 'inconsistency', { m: dshow(t), th: 'بعد تاريخ الفحص', b: 'ISO 32000-1 §14.3.3' })); });
    const xm = isoDate(X.modify), xc = isoDate(X.create);
    if (md != null && xm != null && Math.abs(md - xm) > 6e4) dates.push(mk('pdfxmpm', 'تاريخ التعديل في قاموس Info يخالف XMP', 2, 'tampering', { m: `Info: ${dshow(md)}، XMP: ${dshow(xm)}`, th: 'فرق > دقيقة', b: 'ISO 32000-1 §14.3.2 وISO 16684-1 (XMP)؛ أداة عدّلت أحدهما دون الآخر' }));
    if (cd != null && xc != null && Math.abs(cd - xc) > 6e4) dates.push(mk('pdfxmpc', 'تاريخ الإنشاء في قاموس Info يخالف XMP', 2, 'tampering', { m: `Info: ${dshow(cd)}، XMP: ${dshow(xc)}`, th: 'فرق > دقيقة', b: 'ISO 16684-1 (XMP)' }));
    flags.push(...dates); checks.push(chk('pdfdates', 'تواريخ الإنشاء والتعديل (Info وXMP)', dates.length ? 'warn' : cd == null && xc == null ? 'na' : 'pass', `الإنشاء ${dshow(cd ?? xc)}، التعديل ${dshow(md ?? xm)}.`));
    const pr = meta.producer, cr = meta.creator, prs = [];
    if (pr && X.producer && pr.trim().toLowerCase() !== X.producer.toLowerCase()) prs.push(mk('pdfprodx', 'المنتِج في Info يخالف XMP', 2, 'tampering', { m: `Info: «${pr}»، XMP: «${X.producer}»`, th: 'اختلاف النصين', b: 'ISO 16684-1 (XMP)' }));
    if (pr && EDITORS.test(pr) && !(cr && EDITORS.test(cr) && cr.split(/\s/)[0] === pr.split(/\s/)[0])) prs.push(mk('pdfeditor', 'آخر حفظ تم بأداة تحرير أو معالجة PDF تختلف عن أداة الإنشاء', 2, 'tampering', { m: `المنشئ «${cr || '—'}»، المنتِج «${pr}»`, th: 'المنتِج من قائمة أدوات التحرير المعروفة ويختلف عن المنشئ', b: 'ISO 32000-1 §14.3.3 (/Creator و/Producer)' }));
    flags.push(...prs); checks.push(chk('pdfprod', 'المنشئ والمنتِج', prs.length ? 'warn' : pr || cr ? 'pass' : 'na', `المنشئ «${cr || '—'}»، المنتِج «${pr || '—'}».`));
    const cnt = r => (s.match(r) || []).length, act = { js: cnt(/\/JS\b/g) + cnt(/\/JavaScript\b/g), open: cnt(/\/OpenAction\b/g), launch: cnt(/\/Launch\b/g), emb: cnt(/\/EmbeddedFiles?\b/g), form: cnt(/\/AcroForm\b/g), xfa: cnt(/\/XFA\b/g), annot: cnt(/\/Type\s*\/Annot\b/g), risky: cnt(/\/Subtype\s*\/(FreeText|Stamp|Redact|Square|Ink|Popup)\b/g) };
    meta.active = act; const B = 'ISO 32000-1 §12.6 (الإجراءات)؛ PDF/A (ISO 19005) يمنع المحتوى النشط';
    if (act.js) flags.push(mk('pdfjs', 'الملف يحوي JavaScript', 4, 'security', { m: `${act.js} مرجع /JS أو /JavaScript`, th: 'أي مرجع', b: B }));
    if (act.launch) flags.push(mk('pdflaunch', 'الملف يحوي إجراء تشغيل برنامج (/Launch)', 4, 'security', { m: act.launch + ' مرجع', th: 'أي مرجع', b: B }));
    if (act.open) flags.push(mk('pdfopen', 'إجراء تلقائي عند الفتح (/OpenAction)', act.js ? 3 : 1, 'security', { m: act.open + ' مرجع', th: 'أي مرجع؛ كثيراً ما يضبط العرض فقط', b: B }));
    if (act.emb) flags.push(mk('pdfemb', 'ملفات مضمّنة داخل PDF', 3, 'hidden-content', { m: act.emb + ' مرجع /EmbeddedFile', th: 'أي مرجع', b: 'ISO 32000-1 §7.11.4' }));
    if (act.xfa) flags.push(mk('pdfxfa', 'نموذج XFA', 2, 'security', { m: act.xfa + ' مرجع', th: 'أي مرجع', b: 'XFA مُهمَل في ISO 32000-2 ويمكن أن يعرض محتوى مختلفاً' }));
    if (act.form) flags.push(mk('pdfform', 'نموذج تفاعلي (AcroForm)', 1, 'hidden-content', { m: act.form + ' مرجع', th: 'أي مرجع؛ قيم الحقول قابلة للتغيير بعد الإنشاء', b: 'ISO 32000-1 §12.7' }));
    if (act.annot) flags.push(mk('pdfannot', `${act.annot} تعليق توضيحي (Annotation)`, act.risky ? 2 : 1, 'hidden-content', { m: `${act.annot} تعليقاً، منها ${act.risky} نص حر أو ختم أو تنقيح أو رسم`, th: 'أي تعليق؛ النص الحر والأختام والمستطيلات قد تغطي المحتوى الأصلي', b: 'ISO 32000-1 §12.5' }));
    checks.push(chk('pdfactive', 'المحتوى النشط والمضمّن والتعليقات', act.js || act.launch ? 'fail' : act.emb || act.xfa || act.annot || act.open ? 'warn' : 'pass', `JavaScript ${act.js}، Launch ${act.launch}، OpenAction ${act.open}، ملفات مضمنة ${act.emb}، AcroForm ${act.form}، XFA ${act.xfa}، تعليقات ${act.annot}.`));
    checks.push(chk('pdfscope', 'نص أبيض على أبيض وتعديلات الصور داخل PDF', 'na', 'خارج نطاق هذا الفحص: لا يُقارن لون النص بالخلفية ولا تُحلَّل الصور المضمنة في PDF.'));
    return { flags, checks, meta };
  }

  /* ================= OOXML ================= */
  async function ooxmlScan(u8, Zip, now){
    now = now || Date.now(); const flags = [], checks = [], meta = {}; let z; try { z = await Zip.loadAsync(u8); } catch (e) { checks.push(chk('ooxml', 'بنية ملف Office', 'na', 'تعذّرت قراءة الحزمة.')); return { flags, checks, meta }; }
    const names = Object.keys(z.files), rd = async n => z.files[n] ? await z.files[n].async('string') : '';
    const isW = names.includes('word/document.xml'), isP = names.some(n => n.startsWith('ppt/'));
    if (isW){ const parts = names.filter(n => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n)); let ins = 0, del = 0, mv = 0, van = 0, white = 0, tiny = 0; const hid = [];
      for (const n of parts){ const x = await rd(n); ins += (x.match(/<w:ins\b/g) || []).length; del += (x.match(/<w:del\b/g) || []).length; mv += (x.match(/<w:moveFrom\b/g) || []).length;
        const runs = x.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g) || []; runs.forEach(r => { const rp = (r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0], txt = (r.match(/<w:t\b[^>]*>([^<]*)<\/w:t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('');
          if (/<w:vanish\s*\/>|<w:vanish w:val="(true|1|on)"\s*\/>/.test(rp)){ van++; if (txt && hid.length < 20) hid.push(txt.slice(0, 80)); }
          if (/<w:color w:val="(FFFFFF|ffffff)"/.test(rp) && txt.trim()) white++; if (/<w:sz w:val="[12]"\s*\/>/.test(rp) && txt.trim()) tiny++; }); }
      Object.assign(meta, { ins, del, moves: mv, vanish: van, white, tiny });
      if (ins + del + mv) flags.push(mk('track', `تعقّب تغييرات متروك في الوثيقة (${ins} إدراج، ${del} حذف${mv ? '، ' + mv + ' نقل' : ''})`, 3, 'hidden-content', { m: `${ins} w:ins و${del} w:del`, th: 'أي تغيير غير مقبول', b: 'ECMA-376 / ISO/IEC 29500 §17.13.5؛ النص المحذوف يبقى مقروءاً داخل الملف' }));
      checks.push(chk('track', 'التغييرات المتعقبة', ins + del + mv ? 'fail' : 'pass', ''));
      const cm = (await rd('word/comments.xml')).match(/<w:comment\b/g) || []; meta.comments = cm.length;
      if (cm.length) flags.push(mk('comments', `${cm.length} تعليق متروك`, 2, 'hidden-content', { m: cm.length + ' w:comment', th: 'أي تعليق', b: 'ISO/IEC 29500 §17.13.4' }));
      checks.push(chk('comments', 'التعليقات', cm.length ? 'warn' : 'pass', ''));
      if (van) flags.push(mk('vanish', `${van} مقطع نص مخفي (w:vanish)`, 3, 'hidden-content', { m: hid.length ? hid.map(h => '«' + h + '»').join('، ') : van + ' مقطعاً', th: 'أي مقطع مخفي', b: 'ISO/IEC 29500 §17.3.2.41' }, { texts: hid }));
      if (white) flags.push(mk('white', `${white} مقطع نص بلون أبيض`, 2, 'hidden-content', { m: white + ' مقطعاً لونه FFFFFF', th: 'أي مقطع (قد يكون مشروعاً فوق خلفية داكنة)', b: 'نمط معروف لإخفاء الكلمات المفتاحية' }));
      if (tiny) flags.push(mk('tiny', `${tiny} مقطع نص بحجم ≤ 1 نقطة`, 2, 'hidden-content', { m: tiny + ' مقطعاً', th: 'w:sz ≤ 2 (نصف نقطة)', b: 'نمط معروف لإخفاء النص' }));
      checks.push(chk('hidden', 'النص المخفي والأبيض والصغير جداً', van ? 'fail' : white || tiny ? 'warn' : 'pass', 'لون الخلفية الفعلي لا يُفحص.')); }
    if (isP){ const sl = names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)); let hidden = 0, cm = 0; for (const n of sl) if (/<p:sld\b[^>]*\bshow="(0|false)"/.test(await rd(n))) hidden++;
      for (const n of names.filter(n => /^ppt\/comments\//.test(n))) cm += ((await rd(n)).match(/<p:cm\b|<p188:cm\b/g) || []).length; Object.assign(meta, { hiddenSlides: hidden, comments: cm });
      if (hidden) flags.push(mk('hidslide', `${hidden} شريحة مخفية`, 2, 'hidden-content', { m: `${hidden} من ${sl.length}`, th: 'show="0"', b: 'لغة ترميز العروض (ISO/IEC 29500)' }));
      if (cm) flags.push(mk('pcomments', `${cm} تعليق متروك في الشرائح`, 2, 'hidden-content', { m: cm + ' تعليقاً', th: 'أي تعليق', b: 'ISO/IEC 29500' }));
      checks.push(chk('pptx', 'الشرائح المخفية والتعليقات', hidden || cm ? 'warn' : 'pass', sl.length + ' شريحة.')); }
    const core = await rd('docProps/core.xml'), g = k => { const r = core.match(new RegExp('<' + k + '\\b[^>]*>([^<]*)</' + k + '>')); return r ? r[1].trim() : null; };
    const cp = { creator: g('dc:creator'), lastModifiedBy: g('cp:lastModifiedBy'), revision: g('cp:revision'), created: g('dcterms:created'), modified: g('dcterms:modified') };
    const app = await rd('docProps/app.xml'); cp.application = (app.match(/<Application>([^<]*)</) || [])[1] || null; cp.totalTime = (app.match(/<TotalTime>(\d+)</) || [])[1] || null; meta.core = cp;
    const cfl = [], tc = isoDate(cp.created), tm = isoDate(cp.modified);
    if (cp.creator && cp.lastModifiedBy && cp.creator !== cp.lastModifiedBy) cfl.push(mk('author', 'آخر من عدّل الملف يختلف عن منشئه', 1, 'tampering', { m: `المنشئ «${cp.creator}»، آخر معدِّل «${cp.lastModifiedBy}»`, th: 'اختلاف الاسمين؛ شائع في العمل المشترك', b: 'خصائص الوثيقة الأساسية (ISO/IEC 29500-2)' }));
    if (tc != null && tm != null && tm < tc - 6e4) cfl.push(mk('corder', 'تاريخ التعديل أسبق من تاريخ الإنشاء', 3, 'inconsistency', { m: `${cp.created} / ${cp.modified}`, th: 'modified < created', b: 'ISO/IEC 29500-2' }));
    [['created', tc], ['modified', tm]].forEach(([k, t]) => { if (t != null && t > now + 864e5) cfl.push(mk('cfut-' + k, `تاريخ ${k === 'created' ? 'الإنشاء' : 'التعديل'} في المستقبل`, 2, 'inconsistency', { m: cp[k], th: 'بعد تاريخ الفحص', b: 'ISO/IEC 29500-2' })); });
    flags.push(...cfl); checks.push(chk('core', 'خصائص الوثيقة (المنشئ، المراجعات، التواريخ)', cfl.some(x => x.severity >= 2) ? 'warn' : core ? 'pass' : 'na', core ? `المنشئ «${cp.creator || '—'}»، آخر معدِّل «${cp.lastModifiedBy || '—'}»، المراجعة ${cp.revision || '—'}، الإنشاء ${cp.created || '—'}، التعديل ${cp.modified || '—'}، زمن التحرير ${cp.totalTime || '—'} دقيقة.` : 'لا توجد خصائص أساسية.'));
    const ext = []; for (const n of names.filter(n => n.endsWith('.rels'))){ const x = await rd(n); (x.match(/<Relationship\b[^>]*>/g) || []).forEach(r => { if (/TargetMode="External"/.test(r)) ext.push({ type: ((r.match(/Type="([^"]*)"/) || [])[1] || '').split('/').pop(), target: (r.match(/Target="([^"]*)"/) || [])[1] || '', part: n }); }); }
    const risky = ext.filter(e => e.type !== 'hyperlink'); meta.external = ext;
    if (risky.length) flags.push(mk('extrel', `${risky.length} مرجع خارجي غير الروابط (قالب أو كائن أو صورة تُجلب من الخارج)`, risky.some(e => /attachedTemplate|oleObject|frame/i.test(e.type)) ? 4 : 3, 'security', { m: risky.slice(0, 5).map(e => `${e.type}: ${e.target.slice(0, 80)}`).join('؛ '), th: 'TargetMode="External" لنوع غير hyperlink', b: 'ISO/IEC 29500-2 §9.3؛ أسلوب حقن القوالب عن بعد (MITRE ATT&CK T1221)' }, { items: risky.slice(0, 30) }));
    checks.push(chk('extrel', 'العلاقات الخارجية', risky.length ? 'fail' : 'pass', `${ext.length} مرجع خارجي، منها ${ext.length - risky.length} رابط تشعبي.`));
    const emb = names.filter(n => /\/(embeddings|activeX)\//.test(n) && !n.endsWith('/')), vba = names.filter(n => /vbaProject\.bin$/i.test(n));
    if (emb.length) flags.push(mk('embed', `${emb.length} كائن مضمّن`, 2, 'hidden-content', { m: emb.slice(0, 6).join('، '), th: 'أي ملف في embeddings أو activeX', b: 'ISO/IEC 29500 (OLE)؛ قد يحوي محتوى لا يظهر في النص' }));
    if (vba.length) flags.push(mk('macro', 'الملف يحوي وحدات ماكرو (vbaProject.bin)', 4, 'security', { m: vba.join('، '), th: 'وجود الجزء', b: 'بنية مشروع VBA (MS-OVBA)؛ تقنية الاستمرار عبر Office في MITRE ATT&CK T1137' }));
    checks.push(chk('embed', 'الكائنات المضمّنة ووحدات الماكرو', vba.length ? 'fail' : emb.length ? 'warn' : 'pass', ''));
    return { flags, checks, meta };
  }

  /* ================= document ================= */
  const cache = new WeakMap();
  function docSync(snap, now){ const d = (snap && (snap.D || snap)) || {}, blocks = (d.blocks || []).concat((d.tables || []).flatMap(t => (t.rows || []).map(r => ({ text: (r || []).join(' '), page: t.at && t.at.page }))));
    const a = textScan(blocks), b = numericScan(d, now); return { flags: a.flags.concat(b.flags), checks: a.checks.concat(b.checks) }; }
  async function docAsync(snap, opt){ opt = opt || {}; const d = (snap && (snap.D || snap)) || {}, base = docSync(snap, opt.now), u8 = d.bytes instanceof Uint8Array ? d.bytes : d.bytes ? new Uint8Array(d.bytes) : null; let bin = null;
    if (u8){ if (d.bytes && typeof d.bytes === 'object' && cache.has(d.bytes)) bin = cache.get(d.bytes);
      else { const head = latin1(u8.subarray(0, 5));
        if (head === '%PDF-' || /%PDF-/.test(latin1(u8.subarray(0, 1024)))) bin = await pdfScan(u8, opt.now);
        else if (u8[0] === 0x50 && u8[1] === 0x4B){ const Zip = opt.JSZip || (typeof JSZip !== 'undefined' ? JSZip : null) || (typeof MB !== 'undefined' && MB.lib ? (await MB.lib('jszip'), typeof JSZip !== 'undefined' ? JSZip : null) : null); if (Zip) bin = await ooxmlScan(u8, Zip, opt.now); }
        if (bin && typeof d.bytes === 'object') cache.set(d.bytes, bin); } }
    const flags = base.flags.concat(bin ? bin.flags : []).sort((a, b) => b.severity - a.severity), checks = (bin ? bin.checks : [chk('binary', 'فحص بنية الملف الأصلي', 'na', u8 ? 'نوع الملف لا يدعم فحص البنية (PDF وDOCX وPPTX فقط).' : 'البايتات الأصلية للملف غير متاحة.')]).concat(base.checks);
    return { flags, checks, meta: bin ? bin.meta : null }; }
  // Synchronous API (used by the scorecard and corpus): text and numeric checks now, plus binary results when already cached.
  function doc(snap){ const d = (snap && (snap.D || snap)) || {}, base = docSync(snap), bin = d.bytes && typeof d.bytes === 'object' && cache.get(d.bytes);
    const r = { flags: base.flags.concat(bin ? bin.flags : []).sort((a, b) => b.severity - a.severity), checks: (bin ? bin.checks : []).concat(base.checks), pending: !!(d.bytes && !bin) };
    if (r.pending) r.full = docAsync(snap); return r; }

  /* ================= image ================= */
  const EDIT_SW = /photoshop|gimp|snapseed|lightroom|canva|picsart|affinity|pixelmator|paint\.net|facetune|photoscape|fotor|luminar|capture one|darktable|krita|picmonkey|remini|meitu|airbrush|pixlr|befunky|inshot|vsco|photopea|polarr/i;
  const exifDate = s => { const m = String(s || '').match(/(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null; };
  function image(info){ info = info || {}; const flags = [], checks = [], ex = info.exif || {}, sw = ex.Software || ex.software || ex.ProcessingSoftware || '';
    if (sw && EDIT_SW.test(String(sw))) flags.push(mk('imgsw', 'الصورة مرّت ببرنامج تحرير', 2, 'tampering', { m: `EXIF Software = «${String(sw).slice(0, 80)}»`, th: 'اسم برنامج تحرير معروف', b: 'CIPA DC-008 (Exif 2.32)؛ التحرير قد يكون تحسيناً مشروعاً' }));
    checks.push(chk('imgsw', 'برنامج المعالجة في EXIF', sw ? (EDIT_SW.test(String(sw)) ? 'warn' : 'pass') : 'na', sw ? 'Software: ' + String(sw).slice(0, 80) : 'لا يوجد حقل Software.'));
    const o = exifDate(ex.DateTimeOriginal), m = exifDate(ex.DateTime || ex.ModifyDate);
    if (o != null && m != null && Math.abs(m - o) > 60000) flags.push(mk('imgdate', 'تاريخ التعديل في EXIF يختلف عن تاريخ الالتقاط', 2, 'tampering', { m: `الالتقاط ${ex.DateTimeOriginal}، التعديل ${ex.DateTime || ex.ModifyDate}`, th: 'فرق > دقيقة', b: 'تاريخ الالتقاط وتاريخ التعديل في EXIF (CIPA DC-008)' }));
    checks.push(chk('imgdate', 'تاريخ الالتقاط مقابل تاريخ التعديل', o == null || m == null ? 'na' : Math.abs(m - o) > 60000 ? 'warn' : 'pass', ''));
    const jpg = /jpe?g/i.test(info.type || info.name || ''), W = +info.width || 0, H = +info.height || 0, r = W && H ? Math.max(W, H) / Math.min(W, H) : 0, camera = W * H >= 1.9e6 && [4 / 3, 3 / 2, 16 / 9].some(x => Math.abs(r - x) < .015);
    if (jpg && camera && !Object.keys(ex).length) flags.push(mk('imgnoexif', 'صورة بأبعاد كاميرا بلا أي بيانات EXIF', 1, 'tampering', { m: `${W}×${H} بلا EXIF`, th: 'JPEG ≥ 1.9 ميغابكسل بنسبة 4:3 أو 3:2 أو 16:9', b: 'CIPA DC-008؛ تطبيقات المراسلة تحذف EXIF عادة' }));
    if (info.ela){ if (info.ela.suspicious) flags.push(mk('ela', 'تحليل مستوى الخطأ يُظهر مناطق غير متجانسة', 3, 'tampering', { m: `درجة ELA = ${typeof info.ela.score === 'number' ? info.ela.score.toFixed(2) : '—'}`, th: 'عتبة وحدة الصور', b: 'تحليل مستوى الخطأ (Krawetz 2007)؛ يتأثر بإعادة الحفظ والضغط' }));
      checks.push(chk('ela', 'تحليل مستوى الخطأ (ELA)', info.ela.suspicious ? 'warn' : 'pass', 'من وحدة الصور، دون إعادة حساب.')); }
    else checks.push(chk('ela', 'تحليل مستوى الخطأ (ELA)', 'na', 'غير متاح لهذه الصورة.'));
    return { flags, checks }; }

  /* ================= corpus ================= */
  const hamHex = (a, b) => { let d = 0; for (let i = 0; i < Math.min(a.length, b.length); i++){ let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x){ d += x & 1; x >>= 1; } } return d; };
  const h32 = s => { let h = 2166136261; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  function shingles(words, k){ const set = new Set(); for (let i = 0; i + k <= words.length; i++) set.add(h32(words.slice(i, i + k).join(' '))); return set; }
  function jaccard(a, b){ let i = 0; const [s, l] = a.size < b.size ? [a, b] : [b, a]; for (const x of s) if (l.has(x)) i++; return i / (a.size + b.size - i || 1); }
  function minhash(set, K){ const sig = new Array(K).fill(4294967295); for (const x of set) for (let k = 0; k < K; k++){ const h = (Math.imul(x ^ (k * 0x9E3779B1), 0x85EBCA6B) ^ (k + 1) * 0xC2B2AE35) >>> 0; if (h < sig[k]) sig[k] = h; } return sig; }
  function corpus(items){ items = (items || []).filter(Boolean); const flags = [], checks = [];
    const label = it => it.path || it.name || '?';
    const docs = items.filter(it => it.type !== 'image' && it.type !== 'table').map(it => { const text = it.text || (it.doc && (it.doc.blocks || []).map(b => b.text).join('\n')) || ''; return { it, words: normTxt(text).split(' ').filter(Boolean).slice(0, 200000) }; }).filter(d => d.words.length >= 30);
    docs.forEach(d => d.sh = shingles(d.words, 5));
    const near = [], K = 128, useMH = docs.length > 80; if (useMH) docs.forEach(d => d.sig = minhash(d.sh, K));
    for (let a = 0; a < docs.length; a++) for (let b = a + 1; b < docs.length; b++){ let j; if (useMH){ let e = 0; for (let k = 0; k < K; k++) if (docs[a].sig[k] === docs[b].sig[k]) e++; if (e / K < .7) continue; } j = jaccard(docs[a].sh, docs[b].sh); if (j >= .8) near.push({ a: label(docs[a].it), b: label(docs[b].it), j }); }
    if (near.length) flags.push(mk('neardoc', `${near.length} زوج من الوثائق شبه المتطابقة`, 3, 'duplication', { m: near.slice(0, 6).map(p => `${p.a} ↔ ${p.b}: ${p.j.toFixed(2)}`).join('؛ '), th: 'تشابه جاكارد ≥ 0.8 على مقاطع 5 كلمات (بعد التطبيع)', b: 'مقياس التشابه وتقدير MinHash (برودر 1997)' }, { pairs: near }));
    checks.push(chk('neardoc', 'الوثائق شبه المتطابقة', docs.length < 2 ? 'na' : near.length ? 'warn' : 'pass', `${docs.length} وثيقة نصية${useMH ? '، بتقدير MinHash ثم تحقق دقيق' : ''}.`));
    // copied passages: shared 25-word shingles, merged into runs
    const idx = new Map(); docs.forEach((d, di) => { for (let i = 0; i + 25 <= d.words.length; i++){ const h = h32(d.words.slice(i, i + 25).join(' ')); let e = idx.get(h); if (!e){ e = []; idx.set(h, e); } if (e.length < 20 && !(e.length && e[e.length - 1][0] === di)) e.push([di, i]); } });
    const pairRuns = new Map(); idx.forEach(e => { if (e.length < 2) return; for (let x = 0; x < e.length; x++) for (let y = x + 1; y < e.length; y++){ const k = e[x][0] + ':' + e[y][0]; if (!pairRuns.has(k)) pairRuns.set(k, []); pairRuns.get(k).push([e[x][1], e[y][1]]); } });
    const passages = [], nearSet = new Set(near.map(p => p.a + '\u0001' + p.b)); pairRuns.forEach((ps, k) => { const [a, b] = k.split(':').map(Number); if (nearSet.has(label(docs[a].it) + '\u0001' + label(docs[b].it))) return; ps.sort((x, y) => x[0] - y[0]); let run = null; const runs = [];
      ps.forEach(([i, j]) => { if (run && i <= run.i1 + 1 && j - i === run.off){ run.i1 = i; } else { run = { i0: i, i1: i, j0: j, off: j - i }; runs.push(run); } });
      runs.forEach(r => passages.push({ a: label(docs[a].it), b: label(docs[b].it), atA: `الكلمة ${r.i0 + 1}`, atB: `الكلمة ${r.j0 + 1}`, words: r.i1 - r.i0 + 25, excerpt: docs[a].words.slice(r.i0, r.i0 + 20).join(' ') })); });
    passages.sort((x, y) => y.words - x.words);
    if (passages.length) flags.push(mk('copied', `${passages.length} مقطع منسوخ بين ملفات مختلفة`, 2, 'duplication', { m: passages.slice(0, 5).map(p => `${p.a} (${p.atA}) ↔ ${p.b} (${p.atB}): ${p.words} كلمة`).join('؛ '), th: '25 كلمة متتالية مشتركة على الأقل بعد التطبيع', b: 'ممارسات كشف الانتحال بالمقاطع المتداخلة (برودر 1997)' }, { passages: passages.slice(0, 100) }));
    checks.push(chk('copied', 'المقاطع المنسوخة بين الملفات', docs.length < 2 ? 'na' : passages.length ? 'warn' : 'pass', 'المواضع بترتيب الكلمات بعد التطبيع.'));
    const imgs = items.map(it => ({ it, ph: (it.info || it.image || {}).phash })).filter(x => x.ph && /^[0-9a-f]{16}$/i.test(x.ph)), same = [];
    for (let a = 0; a < imgs.length; a++) for (let b = a + 1; b < imgs.length; b++){ const d = hamHex(imgs[a].ph, imgs[b].ph); if (d <= 4 && (imgs[a].it.name || '') !== (imgs[b].it.name || '')) same.push({ a: label(imgs[a].it), b: label(imgs[b].it), d }); }
    if (same.length) flags.push(mk('sameimg', `${same.length} زوج من الصور المتطابقة بصرياً بأسماء مختلفة`, 2, 'duplication', { m: same.slice(0, 6).map(p => `${p.a} ↔ ${p.b} (فرق ${p.d} بت)`).join('؛ '), th: 'مسافة هامنغ ≤ 4 من 64 بت في البصمة الإدراكية', b: 'البصمة الإدراكية للصور (Zauner 2010)' }, { pairs: same }));
    checks.push(chk('sameimg', 'الصورة نفسها بأسماء مختلفة', imgs.length < 2 ? 'na' : same.length ? 'warn' : 'pass', `${imgs.length} صورة ذات بصمة.`));
    return { flags, checks }; }

  // Cached per analysis (same S.cols array, n and A object): the scorecard calls this on every render, and a full scan of 100,000 rows takes seconds.
  let tCache = null;
  function table(snap){ const s = snap && snap.S ? snap.S : (typeof S !== 'undefined' ? S : { cols: [], n: 0 }), a = snap && 'A' in snap ? snap.A : (typeof A !== 'undefined' ? A : null);
    if (snap && snap.integrity && snap.integrity.flags) return snap.integrity;   // computed by the analysis worker for this very snapshot
    if (tCache && tCache.cols === s.cols && tCache.n === s.n && tCache.a === a && a) return tCache.res;
    const res = tableScan(s.cols || [], s.n || 0); tCache = { cols: s.cols, n: s.n, a, res }; return res; }

  /* ================= UI ================= */
  const H = s => (typeof esc === 'function' ? esc(s) : String(s));
  const sevPill = s => `<span class="pill ${s >= 4 ? 'bad' : s >= 3 ? 'warn' : ''}">${s} · ${SEV[s]}</span>`;
  const stPill = s => `<span class="pill ${s === 'pass' ? 'ok' : s === 'warn' ? 'warn' : s === 'fail' ? 'bad' : ''}">${{ pass: 'سليم', warn: 'للمراجعة', fail: 'مرصود', na: 'لا ينطبق' }[s]}</span>`;
  function rowsDetail(x){ const l = x.rows || (x.clusters && x.clusters.map(c => c.join('، ')))  || (x.pairs && x.pairs.map(p => Array.isArray(p) ? p.join(' = ') : (p.a + ' ↔ ' + p.b))) || (x.groups && x.groups.map(g => `«${g.text}» ← الصفوف ${g.rows.join('، ')}`)) || (x.cells && x.cells.map(c => `${c[0]} · صف ${c[1]} = ${c[2]}`)) || (x.texts && x.texts.map(t => '«' + t + '»')) || (x.passages && x.passages.map(p => `${p.a} (${p.atA}) ↔ ${p.b} (${p.atB}): «${p.excerpt}…»`));
    if (!l || !l.length) return ''; const lab = x.rows ? 'الصفوف: ' : ''; return `<details><summary class="small">التفاصيل (${l.length})</summary><p class="small">${lab}${H(l.slice(0, 60).join(x.rows ? '، ' : ' · '))}${l.length > 60 ? ' …' : ''}</p></details>`; }
  function flagsHTML(r, pre){ const by = [0, 0, 0, 0, 0, 0]; r.flags.forEach(x => by[x.severity]++);
    return `<div class="sheet"><header><h2>المؤشرات المرصودة</h2><span class="muted small">${r.flags.length} مؤشر · ${r.checks.length} فحص</span></header>
      <div class="tiles"><div class="tile"><b class="num">${r.flags.length}</b><span>كل المؤشرات</span></div><div class="tile"><b class="num">${by[4] + by[5]}</b><span>مرتفع أو حرج</span></div><div class="tile"><b class="num">${by[3]}</b><span>متوسط</span></div><div class="tile"><b class="num">${by[1] + by[2]}</b><span>طفيف أو منخفض</span></div></div>
      <p class="muted small">${NOTE} كل مؤشر يذكر ما قيس والعتبة والمرجع. الشدة من 1 (طفيف) إلى 5 (حرج).</p>
      ${r.flags.length ? `<div class="scroll"><table id="${pre}-flags"><thead><tr><th>الشدة</th><th>الفئة</th><th>المؤشر والدليل</th></tr></thead><tbody>${r.flags.map(x => `<tr><td>${sevPill(x.severity)}</td><td class="small">${CAT[x.category] || H(x.category)}</td><td><b>${H(x.t)}</b><br><span class="small">${H(x.e)}</span>${rowsDetail(x)}</td></tr>`).join('')}</tbody></table></div>` : '<p>لم يُرصد أي مؤشر في الفحوص المنفذة.</p>'}</div>
      <div class="sheet"><header><h2>الفحوص المنفذة</h2></header><div class="scroll"><table><thead><tr><th>الحالة</th><th>الفحص</th><th>التفصيل</th></tr></thead><tbody>${r.checks.map(c => `<tr><td>${stPill(c.status)}</td><td>${H(c.t)}</td><td class="small muted">${H(c.e)}</td></tr>`).join('')}</tbody></table></div>
      <p class="row"><button id="${pre}-json">تنزيل النتائج (JSON)</button></p></div>`; }
  function digitsHTML(dr){ if (!dr || !dr.length) return '';
    return `<div class="sheet"><header><h2>قانون بنفورد</h2></header><p class="muted small">يفترض أن الأعمدة مبالغ أو أعداد طبيعية تمتد على عدة رتب؛ لا ينطبق على المقاييس المحدودة أو القيم المحددة بسقف أو المعيّنة، والانحراف لا يثبت اختلاقاً.</p>
      ${dr.map(d => `<h3>${H(d.col)}</h3><p class="small">الخانة الأولى: n = <span class="stat">${d.first.n}</span>، χ² = <span class="stat">${d.first.chi.toFixed(2)}</span>، p (هولم) = <span class="stat">${pS(d.p1)}</span>، MAD = <span class="stat">${r4(d.first.mad)}</span> — ${d.first.band}. الخانة الثانية: MAD = <span class="stat">${r4(d.second.mad)}</span> — ${d.second.band}، p (هولم) = <span class="stat">${pS(d.p2)}</span>.</p>
      <div class="scroll"><table><thead><tr><th>الخانة</th>${d.first.obs.map((_, i) => `<th class="n">${i + 1}</th>`).join('')}</tr></thead><tbody><tr><td>المرصود</td>${d.first.obs.map(o => `<td class="n">${pct(o)}</td>`).join('')}</tr><tr><td>بنفورد</td>${B1.map(o => `<td class="n">${pct(o)}</td>`).join('')}</tr></tbody></table></div>`).join('')}</div>`; }
  let tBusy = false, tRes = null, tKey = null, dRes = null, dFor = null, dErr = null;
  function tableResult(){ const key = (typeof A !== 'undefined' ? A : null); if (tRes && tKey === key) return tRes; tKey = key; tRes = table({ S, A }); return tRes; }
  function startDoc(){ const d = D; dFor = d; dRes = null; dErr = null; if (!d) return; docAsync({ D: d }).then(r => { if (dFor !== d) return; dRes = r; if (!MB.quiet && S.mode === 'doc' && (cur === 'dintegrity' || cur === 'drep')) render(); }).catch(e => { console.error(e); dErr = 'تعذّر فحص بنية الملف'; if (dFor === d) { dRes = docSync({ D: d }); if (!MB.quiet && cur === 'dintegrity') render(); } }); }
  const saveJSON = (name, r) => saveFile(name, JSON.stringify(r, null, 2), 'application/json');
  function repSection(r){ if (!r) return ''; return `<h2>النزاهة وكشف التلاعب</h2><p class="muted small">${NOTE}</p>${r.flags.length ? `<ul>${r.flags.slice(0, 30).map(x => `<li>[${SEV[x.severity]}] ${H(x.t)} — <span class="small">${H(x.e)}</span></li>`).join('')}</ul>` : '<p>لم يُرصد أي مؤشر في الفحوص المنفذة.</p>'}`; }

  if (typeof addModule === 'function'){
    addModule({ id: 'integrity', label: 'النزاهة وكشف التلاعب', mode: 'table', after: 'qual',
      onAnalyze(){ tRes = null; tCache = null; },
      render(){ if (!(tRes && tKey === A) && S.n > 20000){ if (!tBusy){ tBusy = true; busy('جارٍ فحص النزاهة على ' + S.n + ' صف…'); setTimeout(() => { try { tableResult(); } catch (e) { console.error(e); } tBusy = false; const bn = document.getElementById('banner'); if (bn) bn.hidden = true; if (cur === 'integrity') render(); }, 30); }
          return '<div class="sheet"><p id="integrity-wait">جارٍ إجراء فحوص النزاهة على جدول كبير…</p></div>'; }
        let r; try { r = tableResult(); } catch (e) { console.error(e); return '<div class="sheet"><p>تعذّر إجراء الفحوص.</p></div>'; }
        return `<div class="sheet"><header><h2>النزاهة وكشف التلاعب</h2><span class="muted small">${S.n} صف · ${S.cols.length} عمود</span></header><p class="muted small">يفترض أن كل صف استجابة واحدة وأن أنواع الأعمدة صحيحة (غيّرها من تبويب البيانات). لا يستطيع إثبات الاختلاق ولا معرفة النية؛ يرصد أنماطاً إحصائية تستحق التحقق.</p></div>${flagsHTML(r, 'integrity')}${digitsHTML(r.digits)}`; },
      click(t){ if (t.id === 'integrity-json'){ saveJSON('integrity-table.json', tableResult()); return true; } },
      report(){ try { return repSection(tableResult()); } catch (e) { return ''; } } });
    addModule({ id: 'dintegrity', label: 'النزاهة وكشف التلاعب', mode: 'doc', after: 'dfacts',
      onAnalyzeDoc(){ startDoc(); },
      render(){ if (dFor !== D) startDoc(); const r = dRes || docSync({ D });
        return `<div class="sheet"><header><h2>النزاهة وكشف التلاعب</h2><span class="muted small">${H(D.name || '')} · ${H(D.kind || '')}</span></header><p class="muted small">يفحص بنية الملف الأصلي (PDF وDOCX وPPTX) والنص المستخرج والاتساق الرقمي. لا يكشف النص الأبيض على خلفية بيضاء ولا تعديل الصور داخل PDF، ولا يثبت التلاعب.</p>${dRes ? '' : `<p class="small" id="dintegrity-wait">${D.bytes ? 'جارٍ فحص بنية الملف… النتائج أدناه من النص فقط حتى الآن.' : 'البايتات الأصلية غير متاحة؛ الفحص على النص المستخرج فقط.'}</p>`}${dErr ? `<p class="pill warn">${dErr}</p>` : ''}</div>${flagsHTML(r, 'dintegrity')}`; },
      click(t){ if (t.id === 'dintegrity-json'){ saveJSON('integrity-document.json', dRes || docSync({ D })); return true; } },
      report(){ return repSection(dRes || (D ? docSync({ D }) : null)); } });
  }
  // The core's analysis worker computes table(snap) next to the analysis and hands the result over (same code, same numbers).
  function seedTable(snap, res){ if (!snap || !snap.S || !res) return; tCache = { cols: snap.S.cols, n: snap.S.n, a: snap.A, res }; tKey = snap.A; tRes = res; }
  if (typeof MB !== 'undefined') MB.api.integrity = { seedTable, table, doc, docAsync, image, corpus, NOTE };
  if (typeof module !== 'undefined' && module.exports) module.exports = { table, digits, benford1, benford2, lastDigit, heaping, holm, modZ, mahal, nearDupClusters, nearDupPlain, zigzag, tableScan, textScan, numericScan, pdfScan, ooxmlScan, docAsync, doc, image, corpus, parseStamp, pdfStr, B1, B2 };
})();
