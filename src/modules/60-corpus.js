// المجموعة: تحليل عدة ملفات أو مجلد كامل أو أرشيف zip دفعة واحدة. يقرأ كل ملف محلياً بالتتابع، ويحلّله بمحرك الجداول أو المستندات أو الصور،
// ثم يجمع البطاقات (MB.api.score) والمؤشرات (MB.api.integrity) في نظرة واحدة: ملخص استخلاصي (TextRank + MMR)، نتائج ودرجات، فجوات،
// امتثال، تكرار بالبصمة SHA-256 وتشابه بالمقاطع (Jaccard على مقاطع من خمس كلمات)، وتقرير قابل للطباعة. لا يرسل شيئاً إلى أي خادم.
(function(){
  const ID = 'corpus';
  /* ================= pure helpers (exported for tests) ================= */
  const LIMIT_FILES = 5000, LIMIT_BYTES = 2 * 1024 ** 3, BIG_ROWS = 50000;
  const SEV = ['', 'طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'], DEG = ['', 'ضعيف جداً', 'ضعيف', 'متوسط', 'قوي', 'قوي جداً'];
  // Texts from the scoring and integrity modules may carry Latin status words and references; shown Arabic first.
  const AR_TERMS = [[/:\s*pass\b/g, ': مستوفى'], [/:\s*warn\b/g, ': يحتاج مراجعة'], [/:\s*fail\b/g, ': غير مستوفى'], [/:\s*na\b/g, ': لا ينطبق'],
    [/Broder 1997 \(resemblance \/ MinHash\)/g, 'برودر 1997 (مقياس التشابه وتقدير MinHash)'], [/Broder 1997/g, 'برودر 1997'], [/ممارسات كشف الانتحال \(shingling\)/g, 'ممارسات كشف الانتحال (التقطيع إلى مقاطع متتالية)'],
    [/Zauner 2010 \(perceptual hashing\)/g, 'زاونر 2010 (البصمة الإدراكية للصور)'], [/\bshingling\b/g, 'التقطيع إلى مقاطع'], [/\bperceptual hashing\b/g, 'البصمة الإدراكية'], [/\bresemblance\b/g, 'التشابه']];
  const arText = s => AR_TERMS.reduce((t, [re, to]) => t.replace(re, to), String(s == null ? '' : s));
  const escA = s => esc(arText(s));
  const STATUS_AR = { ok: 'سليم', error: 'خطأ', empty: 'فارغ' };
  const TYPE_AR = { table: 'جدول', doc: 'مستند', html: 'صفحة ويب', image: 'صورة', skipped: 'متخطّى' };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const fmtBytes = b => !isFinite(b) ? '—' : b < 1024 ? b + ' بايت' : b < 1048576 ? (b / 1024).toFixed(1) + ' ك.ب' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' م.ب' : (b / 1073741824).toFixed(2) + ' غ.ب';
  function gradeOf(x){ if (x == null || !isFinite(x)) return null; return x >= 85 ? 'A' : x >= 70 ? 'B' : x >= 55 ? 'C' : x >= 40 ? 'D' : 'E'; }
  const GRADE_AR = { A: 'ممتاز', B: 'جيد', C: 'مقبول', D: 'ضعيف', E: 'ضعيف جداً' };
  const isJunk = p => /(^|\/)(__MACOSX|\.[^/]*)(\/|$)/.test(p) || /(^|\/)(Thumbs\.db|desktop\.ini)$/i.test(p);

  // Limits on the selection: at most 5,000 files and 2 GB in total.
  function checkLimits(n, bytes){
    if (n > LIMIT_FILES) return { ok: false, msg: `عدد الملفات ${n} يتجاوز الحد الأقصى ${LIMIT_FILES} ملف. اختر مجلداً أصغر أو قسّم المجموعة.` };
    if (bytes > LIMIT_BYTES) return { ok: false, msg: `الحجم الكلي ${fmtBytes(bytes)} يتجاوز الحد الأقصى 2 غ.ب. قسّم المجموعة إلى أجزاء.` };
    return { ok: true, msg: '' };
  }

  // Expand a zip (bytes) into entries {path, bytes}; nested folders kept in the path, __MACOSX and dotfiles skipped,
  // a zip inside the zip expanded one level only. budget = {files, bytes} already used (for the limits).
  async function expandZip(JSZip, data, base, depth = 0, budget = { files: 0, bytes: 0 }){
    const out = { files: [], skipped: [], stopped: '' };
    let z; try { z = await JSZip.loadAsync(data); } catch (e) { out.skipped.push({ path: base, reason: 'أرشيف zip تالف أو محمي بكلمة مرور' }); return out; }
    const names = Object.keys(z.files).sort();
    for (const n of names){
      const en = z.files[n]; if (en.dir) continue;
      const path = (base ? base.replace(/\.zip$/i, '') + '/' : '') + n;
      if (isJunk(n)) continue;
      const declared = en._data && en._data.uncompressedSize;
      const lim = checkLimits(budget.files + 1, budget.bytes + (declared || 0));
      if (!lim.ok){ out.stopped = lim.msg; break; }
      const bytes = await en.async('uint8array');
      const lim2 = checkLimits(budget.files + 1, budget.bytes + bytes.length);
      if (!lim2.ok){ out.stopped = lim2.msg; break; }
      if (/\.zip$/i.test(n)){
        if (depth >= 1){ out.skipped.push({ path, reason: 'أرشيف داخل أرشيف داخل أرشيف: نفتح مستوى تداخل واحداً فقط' }); continue; }
        const inner = await expandZip(JSZip, bytes, path, depth + 1, budget);
        out.files.push(...inner.files); out.skipped.push(...inner.skipped); if (inner.stopped){ out.stopped = inner.stopped; break; }
        continue;
      }
      budget.files++; budget.bytes += bytes.length;
      out.files.push({ path, bytes });
    }
    return out;
  }

  /* ---- text ---- */
  const MINI_STOP = new Set('في من على الى إلى عن مع هذا هذه ذلك التي الذي الذين ان أن إن او أو ثم كما قد لا ما لم لن كل بعض هو هي هم كان كانت يكون تكون عند بين حتى اذا إذا غير اي أي و ف the a an of to in and or for is are be on with by as at this that it from'.split(' '));
  const norm = s => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
  const words = s => norm(s).match(/[\p{L}\p{N}]+/gu) || [];
  const stemW = w => w.replace(/^(وال|بال|كال|فال|لل|ال)(?=.{3,})/, '');
  function contentTokens(s){
    const useCore = typeof isStop === 'function' && typeof stem === 'function';
    return words(s).filter(w => w.length > 2 && !MINI_STOP.has(w) && !(useCore && isStop(w))).map(w => useCore ? stem(w) : stemW(w));
  }

  // TextRank (Mihalcea & Tarau 2004): similarity |Si∩Sj| / (log|Si| + log|Sj|), weighted PageRank with d = 0.85.
  // Generator form so a large corpus can yield to the browser between rows (textRankAsync); textRank runs it to the end.
  function* textRankGen(tokLists, d = 0.85, tol = 1e-8, maxIt = 200){
    // Shared-word counts use integer word ids and a stamp array (no hashing in the n² loop); edges are kept per node in
    // ascending neighbour order, exactly the order of the original Map-based version, so every sum is identical.
    const n = tokLists.length, nb = Array.from({ length: n }, () => []), wt = Array.from({ length: n }, () => []), out = new Float64Array(n), vocab = new Map();
    const ids = tokLists.map(t => { const u = new Set(); for (const w of t){ let k = vocab.get(w); if (k === undefined){ k = vocab.size; vocab.set(w, k); } u.add(k); } return Int32Array.from(u); });
    const lg = ids.map(a => a.length ? Math.log(a.length) : 0), stamp = new Int32Array(vocab.size).fill(-1); let work = 0;
    for (let i = 0; i < n; i++){ const a = ids[i]; if (!a.length) continue; for (let k = 0; k < a.length; k++) stamp[a[k]] = i;
      for (let j = i + 1; j < n; j++){ const b = ids[j]; if (!b.length) continue;
        const den = lg[i] + lg[j]; if (den <= 0) continue;
        let c = 0; for (let k = 0; k < b.length; k++) if (stamp[b[k]] === i) c++;
        if (c){ const w = c / den; nb[i].push(j); wt[i].push(w); nb[j].push(i); wt[j].push(w); out[i] += w; out[j] += w; } }
      work += n - i; if (work > 2e5){ work = 0; yield; } }
    let ws = new Float64Array(n).fill(1);
    for (let it = 0; it < maxIt; it++){
      const nx = new Float64Array(n); let diff = 0;
      for (let i = 0; i < n; i++){ let s = 0; const N = nb[i], X = wt[i]; for (let k = 0; k < N.length; k++){ const j = N[k]; s += X[k] / out[j] * ws[j]; } nx[i] = (1 - d) + d * s; diff = Math.max(diff, Math.abs(nx[i] - ws[i])); work += N.length; }
      ws = nx; if (diff < tol) break; if (work > 2e6){ work = 0; yield; }
    }
    return Array.from(ws);
  }
  function textRank(...a){ const g = textRankGen(...a); let r; do { r = g.next(); } while (!r.done); return r.value; }
  async function textRankAsync(tokLists){ const g = textRankGen(tokLists); let r, t0 = performance.now(); for (;;){ r = g.next(); if (r.done) return r.value; if (performance.now() - t0 > 40){ await tick(); t0 = performance.now(); } } }
  function cosine(a, b){ let dot = 0, na = 0, nb = 0; for (const [k, v] of a){ na += v * v; const u = b.get(k); if (u) dot += v * u; } for (const v of b.values()) nb += v * v; return na && nb ? dot / Math.sqrt(na * nb) : 0; }
  const tf = toks => { const m = new Map(); toks.forEach(t => m.set(t, (m.get(t) || 0) + 1)); return m; };
  // Maximal marginal relevance: λ·relevance − (1−λ)·max similarity to what is already chosen.
  function mmr(scores, tokLists, k, lambda = 0.7){
    const n = scores.length, mx = Math.max(...scores, 1e-12), mn = Math.min(...scores), rel = scores.map(s => mx > mn ? (s - mn) / (mx - mn) : 1), vec = tokLists.map(tf), pick = [], left = new Set(scores.map((_, i) => i));
    while (pick.length < Math.min(k, n)){
      let best = -1, bv = -Infinity;
      for (const i of left){ let sim = 0; for (const j of pick) sim = Math.max(sim, cosine(vec[i], vec[j])); const v = lambda * rel[i] - (1 - lambda) * sim; if (v > bv){ bv = v; best = i; } }
      pick.push(best); left.delete(best);
    }
    return pick;
  }

  /* ---- hashing and duplicates ---- */
  async function sha256Hex(bytes){
    const c = typeof crypto !== 'undefined' && crypto.subtle ? crypto.subtle : null; if (!c) return null;
    const h = new Uint8Array(await c.digest('SHA-256', bytes)); return Array.from(h, x => x.toString(16).padStart(2, '0')).join('');
  }
  function groupByHash(list){ const m = new Map(); list.forEach(x => { if (!x.hash) return; if (!m.has(x.hash)) m.set(x.hash, []); m.get(x.hash).push(x); }); return [...m.values()].filter(g => g.length > 1); }
  const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
  function shingles(toks, k = 5){ const s = new Set(); for (let i = 0; i + k <= toks.length; i++) s.add(fnv(toks.slice(i, i + k).join(' '))); return s; }
  function jaccard(a, b){ if (!a.size && !b.size) return 0; let c = 0; const [s, l] = a.size < b.size ? [a, b] : [b, a]; for (const x of s) if (l.has(x)) c++; return c / (a.size + b.size - c); }
  // Pairs of documents that share shingles, through an inverted index (shingles found in > maxDf documents are boilerplate and ignored).
  function similarPairs(docs, k = 5, minShared = 8, maxDf = 50){
    const sh = docs.map(d => shingles(d.tokens, k)), idx = new Map();
    sh.forEach((s, i) => s.forEach(h => { let a = idx.get(h); if (!a) idx.set(h, a = []); a.push(i); }));
    const cnt = new Map();
    for (const a of idx.values()){ if (a.length < 2 || a.length > maxDf) continue; for (let x = 0; x < a.length; x++) for (let y = x + 1; y < a.length; y++){ const key = a[x] * 1e6 + a[y]; cnt.set(key, (cnt.get(key) || 0) + 1); } }
    const out = [];
    for (const [key, c] of cnt){ if (c < minShared) continue; const i = Math.floor(key / 1e6), j = key % 1e6; out.push({ a: docs[i].id, b: docs[j].id, ia: i, ib: j, shared: c, j: jaccard(sh[i], sh[j]) }); }
    return out.sort((p, q) => q.j - p.j);
  }
  // Longest run of consecutive shared shingles: the copied passage.
  function longestRun(ta, tb, k = 5){
    const sb = new Set(); for (let i = 0; i + k <= tb.length; i++) sb.add(ta === tb ? '' : tb.slice(i, i + k).join(' '));
    let best = [0, 0], start = -1;
    for (let i = 0; i + k <= ta.length + 1; i++){
      const hit = i + k <= ta.length && sb.has(ta.slice(i, i + k).join(' '));
      if (hit && start < 0) start = i; if (!hit && start >= 0){ if (i - start > best[1] - best[0]) best = [start, i]; start = -1; }
    }
    return best[1] > best[0] ? ta.slice(best[0], best[1] - 1 + k).join(' ') : '';
  }

  /* ---- facts in text ---- */
  const MONTHS = ['يناير', 'فبراير', 'مارس', 'ابريل', 'مايو', 'يونيو', 'يوليو', 'اغسطس', 'سبتمبر', 'اكتوبر', 'نوفمبر', 'ديسمبر'];
  function findDates(text){
    const out = [], t = String(text || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)), push = (raw, key, i) => out.push({ raw, key, ctx: t.slice(Math.max(0, i - 50), i + raw.length + 50).replace(/\s+/g, ' ').trim() });
    let m; const iso = /\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
    while ((m = iso.exec(t))){ const mo = +m[2], d = +m[3]; if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) push(m[0], +m[1] * 10000 + mo * 100 + d, m.index); }
    const dmy = /\b(\d{1,2})[/.-](\d{1,2})[/.-]((?:19|20)\d{2})\b/g;
    while ((m = dmy.exec(t))){ const d = +m[1], mo = +m[2]; if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) push(m[0], +m[3] * 10000 + mo * 100 + d, m.index); }
    const nt = norm(t), mon = new RegExp('(?:(\\d{1,2})\\s+)?(' + MONTHS.join('|') + ')\\s+((?:19|20)\\d{2})', 'g');
    while ((m = mon.exec(nt))) push(m[0], +m[3] * 10000 + (MONTHS.indexOf(m[2]) + 1) * 100 + (+m[1] || 1), m.index);
    const hij = /\b(1[34]\d{2})\s*هـ/g; while ((m = hij.exec(t))) push(m[0], null, m.index);
    return out;
  }
  function docMeta(text){
    const t = norm(text);
    return {
      date: findDates(text).length > 0,
      owner: /(اعداد|المالك|مالك الوثيقه|الجهه المسوول|المسوول عن|اعتماد|معتمد من|صاحب الصلاحيه|prepared by|owner|author|approved by)/.test(t),
      version: /(الاصدار|اصدار|رقم النسخه|النسخه رقم|version|\bv\d+(\.\d+)+|revision|rev\.)/.test(t)
    };
  }
  function namedTerms(text){
    const m = new Map(), add = k => { k = k.trim(); if (k.length > 3) m.set(k, (m.get(k) || 0) + 1); };
    const s = String(text || '');
    (s.match(/\b[A-Z][A-Za-z0-9&]+(?:\s+[A-Z][A-Za-z0-9&]+){0,3}/g) || []).forEach(x => { if (!/^(The|This|That|In|For|And|Of)$/.test(x)) add(x); });
    (s.match(/(?:وزارة|هيئة|شركة|مركز|جامعة|إدارة|ادارة|برنامج|نظام|سياسة|لجنة|مجلس|منصة|مشروع|وحدة|معيار)\s+[ء-ي]{3,}(?:\s+[ء-ي]{3,})?/g) || []).forEach(add);
    return m;
  }
  // Sections (normalised headings) present in most documents of a group but missing from some.
  function sectionGaps(docs, minGroup = 3, share = 0.6){
    const groups = new Map(); docs.forEach(d => { if (!groups.has(d.group)) groups.set(d.group, []); groups.get(d.group).push(d); });
    const out = [];
    for (const [g, ds] of groups){
      if (ds.length < minGroup) continue;
      const c = new Map(); ds.forEach(d => new Set(d.headings).forEach(h => c.set(h, (c.get(h) || 0) + 1)));
      for (const [h, n] of c){ if (n / ds.length < share || n === ds.length) continue; out.push({ group: g, heading: h, have: n, of: ds.length, missing: ds.filter(d => !d.headings.includes(h)).map(d => d.id) }); }
    }
    return out;
  }

  /* ---- aggregation ---- */
  const folderOf = p => { const i = String(p).lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
  function aggregate(items){
    const ok = items.filter(x => x.type !== 'skipped'), sc = ok.map(x => x.card && x.card.overall).filter(v => v != null && isFinite(v));
    const by = { table: 0, doc: 0, html: 0, image: 0, skipped: 0 }; items.forEach(x => by[x.type] = (by[x.type] || 0) + 1);
    const sum = k => ok.reduce((a, x) => a + (+(x.stats && x.stats[k]) || 0), 0);
    const overall = sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null;
    const graded = ok.filter(x => x.card && x.card.overall != null && isFinite(x.card.overall)).sort((a, b) => b.card.overall - a.card.overall);
    // folder tree: each folder aggregates all files beneath it
    const fm = new Map();
    ok.forEach(x => { const parts = folderOf(x.path).split('/').filter(Boolean); for (let i = 0; i <= parts.length; i++){ const k = parts.slice(0, i).join('/'); if (!fm.has(k)) fm.set(k, { path: k, depth: i, n: 0, s: 0, g: 0 }); const e = fm.get(k); e.n++; if (x.card && x.card.overall != null && isFinite(x.card.overall)){ e.s += x.card.overall; e.g++; } } });
    const folders = [...fm.values()].map(e => ({ path: e.path, depth: e.depth, n: e.n, overall: e.g ? e.s / e.g : null, grade: gradeOf(e.g ? e.s / e.g : null) })).sort((a, b) => a.path.localeCompare(b.path));
    return { n: items.length, analysed: ok.length, by, pages: sum('pages'), words: sum('words'), rows: sum('rows'), images: sum('images') + by.image, bytes: items.reduce((a, x) => a + (x.size || 0), 0),
      overall, grade: gradeOf(overall), strongest: graded.slice(0, Math.min(5, Math.ceil(graded.length / 2))), weakest: graded.slice(Math.max(Math.ceil(graded.length / 2), graded.length - 5)).reverse(), folders };      // the two lists never share a file
  }
  // Group issues (weaknesses, gaps, flags) of all items by text; ranked by severity then by number of files.
  function groupIssues(items, extra = []){
    const m = new Map(), add = (kind, x, it) => { const k = kind + '|' + x.t; if (!m.has(k)) m.set(k, { kind, t: x.t, e: x.e, severity: 0, files: [] }); const g = m.get(k); g.severity = Math.max(g.severity, clamp(+x.severity || 1, 1, 5)); if (it && !g.files.includes(it.path)) g.files.push(it.path); };
    items.forEach(it => { const c = it.card || {}; (c.weaknesses || []).forEach(x => add('weak', x, it)); (c.gaps || []).forEach(x => add('gap', x, it)); (it.flags || []).forEach(x => add('flag', x, it)); });
    extra.forEach(x => { const k = x.kind + '|' + x.t; if (!m.has(k)) m.set(k, { kind: x.kind, t: x.t, e: x.e, severity: x.severity, files: [] }); const g = m.get(k); g.severity = Math.max(g.severity, x.severity); x.files.forEach(f => g.files.includes(f) || g.files.push(f)); });
    return [...m.values()].sort((a, b) => b.severity - a.severity || b.files.length - a.files.length);
  }
  function groupStrengths(items){
    const m = new Map();
    items.forEach(it => ((it.card && it.card.strengths) || []).forEach(x => { if (!m.has(x.t)) m.set(x.t, { t: x.t, e: x.e, sum: 0, n: 0, files: [] }); const g = m.get(x.t); g.sum += clamp(+x.degree || 3, 1, 5); g.n++; g.files.push(it.path); }));
    return [...m.values()].map(g => ({ ...g, degree: Math.round(g.sum / g.n) })).sort((a, b) => b.degree - a.degree || b.files.length - a.files.length);
  }
  function groupCompliance(items){
    const m = new Map();
    items.forEach(it => ((it.card && it.card.compliance) || []).forEach(x => {
      const std = x.standard || 'غير محدد'; if (!m.has(std)) m.set(std, { standard: std, pass: 0, warn: 0, fail: 0, na: 0, rows: new Map() });
      const s = m.get(std), st = ['pass', 'warn', 'fail'].includes(x.status) ? x.status : 'na'; s[st]++;
      const k = (x.clause || '') + '|' + x.t; if (!s.rows.has(k)) s.rows.set(k, { clause: x.clause || '', t: x.t, pass: 0, warn: 0, fail: 0, na: 0, failing: [] });
      const r = s.rows.get(k); r[st]++; if (st === 'fail' || st === 'warn') r.failing.push({ path: it.path, status: st, e: x.e });
    }));
    return [...m.values()].map(s => ({ ...s, rows: [...s.rows.values()].sort((a, b) => b.fail - a.fail || b.warn - a.warn) })).sort((a, b) => b.fail - a.fail);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { arText, checkLimits, expandZip, gradeOf, textRank, mmr, sha256Hex, groupByHash, shingles, jaccard, similarPairs, longestRun, findDates, docMeta, namedTerms, sectionGaps, aggregate, groupIssues, groupStrengths, groupCompliance, contentTokens, LIMIT_FILES, LIMIT_BYTES };
  if (typeof MB === 'undefined' || typeof document === 'undefined') return;

  /* ================= browser state ================= */
  let C = null;                       // the corpus: {items, cards, summary, sample, notes}
  let job = null;                     // running load: {cancel}
  let drill = null;                   // {name, book} while a corpus file is open in the single-file view
  const ui = { sort: 'path', dir: 1, q: '', type: '', limit: 200, open: null, cfind: 'weak' };
  const pathCell = p => `<span dir="auto" style="overflow-wrap:anywhere">${esc(p)}</span>`;
  const num = (x, d = 0) => x == null || !isFinite(x) ? '—' : (+x).toFixed(d);
  const tick = () => new Promise(r => setTimeout(r, 0));
  const gradePill = (g, o) => g ? `<span class="pill ${g === 'A' || g === 'B' ? 'ok' : g === 'C' ? 'warn' : 'bad'}">${g} · <span class="num">${num(o)}</span></span>` : '<span class="muted">—</span>';
  const sevPill = s => `<span class="pill ${s >= 4 ? 'bad' : s >= 3 ? 'warn' : ''}">${SEV[s] || '—'} <span class="num">${s}</span>/5</span>`;
  const degPill = s => `<span class="pill ${s >= 4 ? 'ok' : s >= 3 ? 'warn' : 'bad'}">${DEG[s] || '—'} <span class="num">${s}</span>/5</span>`;
  const fileList = (arr, max = 6) => arr.length ? arr.slice(0, max).map(pathCell).join('، ') + (arr.length > max ? ` <span class="muted">و${arr.length - max} غيرها</span>` : '') : '—';
  const api = n => (typeof MB !== 'undefined' && MB.api && MB.api[n]) || null;
  const safe = (fn, fb) => { try { const r = fn(); return r == null ? fb : r; } catch (e) { console.warn('corpus: sibling module error', e); return fb; } };
  const safeA = async (fn, fb) => { try { const r = await fn(); return r == null ? fb : r; } catch (e) { console.warn('corpus: sibling module error', e); return fb; } };

  /* ---- the strip above the tabs: progress, cancel, back to the corpus, sample ---- */
  function strip(){
    let s = document.getElementById('corpus-strip');
    if (!s){ const tabs = document.getElementById('tabs'); if (!tabs) return null; s = document.createElement('div'); s.id = 'corpus-strip'; s.className = 'row small noprint'; s.style.padding = '4px 0'; tabs.parentNode.insertBefore(s, tabs); }
    return s;
  }
  function updateStrip(){
    const s = strip(); if (!s) return;
    if (job){ s.innerHTML = `<span id="corpus-prog" role="status" aria-live="polite">${esc(job.msg || '')}</span><div class="meter" style="flex:1;min-width:80px"><div style="width:${job.n ? 100 * job.i / job.n : 0}%"></div></div><button type="button" id="corpus-cancel">إلغاء</button>`; return; }
    const back = S.corpus && S.mode !== 'corpus' ? `<button type="button" id="corpus-back" class="primary">عُد إلى المجموعة (${C ? C.items.length : 0} ملف)</button>` : '';
    s.innerHTML = back + (S.mode !== 'corpus' && !S.corpus ? `<span class="muted">لتجربة تحليل مجلد كامل:</span><button type="button" id="corpus-sample-strip">ملفات تجريبية</button>` : '');
  }
  function progress(i, n, msg){ if (!job) return; job.i = i; job.n = n; job.msg = msg; busy(msg); const p = document.getElementById('corpus-prog'); if (p){ p.textContent = msg; const m = p.nextElementSibling && p.nextElementSibling.firstElementChild; if (m) m.style.width = (n ? 100 * i / n : 0) + '%'; } else updateStrip(); }

  /* ---- reading ---- */
  const relOf = f => f.relPath || f.webkitRelativePath || f.name;
  const mkFile = (bytes, path) => { const fl = new File([bytes], path.split('/').pop()); try { fl.relPath = path; } catch (e) {} return fl; };
  async function hashOf(data){ try { if (data instanceof Blob){ if (data.size > 300e6) return null; data = new Uint8Array(await data.arrayBuffer()); } else if (typeof data === 'string') data = new TextEncoder().encode(data); return await sha256Hex(data); } catch (e) { return null; } }

  function fallbackCard(kind, name, ins, auto, base){
    const cmp = (auto || []).map(x => ({ standard: 'فحوص مُستبين الآلية', clause: '', t: x.t, status: x.s === 'ok' ? 'pass' : x.s === 'warn' ? 'warn' : x.s === 'bad' ? 'fail' : 'na', e: x.d || '' }));
    const app = cmp.filter(x => x.status !== 'na'), I = ins || { st: [], wk: [], df: [], cn: [] };
    let overall = base != null ? base : app.length ? 100 * app.reduce((a, x) => a + (x.status === 'pass' ? 1 : x.status === 'warn' ? .5 : 0), 0) / app.length : null;
    if (overall != null) overall = clamp(overall + 3 * (I.st || []).length - 4 * (I.wk || []).length - 8 * (I.df || []).length, 0, 100);
    return { kind, name, overall, grade: gradeOf(overall), gradeLabel: GRADE_AR[gradeOf(overall)] || '', fallback: true, dims: [],
      strengths: (I.st || []).map(x => ({ t: x.t, e: x.e, degree: 4 })), weaknesses: (I.wk || []).map(x => ({ t: x.t, e: x.e, severity: 3 })),
      gaps: (I.df || []).map(x => ({ t: x.t, e: x.e, severity: 4 })), manipulation: [], compliance: cmp, summary: (I.cn || []).map(x => x.t) };
  }
  const fixCard = (c, kind, name) => { if (!c || typeof c !== 'object') return null; ['strengths', 'weaknesses', 'gaps', 'manipulation', 'compliance', 'summary', 'dims'].forEach(k => { if (!Array.isArray(c[k])) c[k] = []; }); c.kind = c.kind || kind; c.name = c.name || name; if (c.overall != null && !isFinite(c.overall)) c.overall = null; c.grade = c.grade || gradeOf(c.overall); return c; };
  const flagsOf = r => r && Array.isArray(r.flags) ? r.flags.filter(x => x && x.t) : [];

  // Table typing and analysis run in the core's worker pool when available (MB.analyzeTableDataAsync), so several files are analysed in parallel.
  async function tableItem(it, rows, name){
    const snap = MB.analyzeTableDataAsync ? await MB.analyzeTableDataAsync(rows, name) : MB.analyzeTableData(rows, name);
    if (!snap || !snap.S || !snap.S.n){ it.type = 'table'; it.status = 'empty'; it.stats = { rows: 0, cols: 0 }; it.card = fallbackCard('table', name, null, [], 0); it.card.gaps.push({ t: 'جدول فارغ أو غير صالح للتحليل', e: 'يلزم صف عناوين وصفّا بيانات على الأقل', severity: 3 }); return; }
    it.type = 'table'; it.stats = { rows: snap.S.n, cols: snap.S.cols.length };
    const sc = api('score'); it.card = fixCard(sc && sc.table ? safe(() => sc.table(snap), null) : null, 'table', name) || fallbackCard('table', name, snap.A.ins, snap.A.comp && snap.A.comp.auto);
    const ig = api('integrity'); const r = ig && ig.table ? safe(() => ig.table(snap), null) : null; it.flags = flagsOf(r); it.checks = r && r.checks || [];
    it.preview = { head: snap.S.cols.slice(0, 8).map(c => c.name), rows: Array.from({ length: Math.min(5, snap.S.n) }, (_, i) => snap.S.cols.slice(0, 8).map(c => String(c.raw[i] ?? '').slice(0, 40))) };
    it.text = [snap.S.cols.map(c => c.name).join(' '), ...Array.from({ length: Math.min(200, snap.S.n) }, (_, i) => snap.S.cols.map(c => c.raw[i]).join(' '))].join('\n');
    if (snap.S.n > BIG_ROWS){ it.rowsDropped = true; it.notes.push(`الجدول ${snap.S.n} صفاً: حُذفت الصفوف الخام من الذاكرة بعد التحليل، ويُعاد قراءتها من الملف عند الفتح.`); }
    else if (it.keepRows) it.rows = rows;
  }
  async function docItem(it, d, type){
    const snap = MB.analyzeDocDataAsync ? await MB.analyzeDocDataAsync(d) : MB.analyzeDocData(d); const { D: dd, DA: da } = snap;
    it.type = type || 'doc'; it.kind = dd.kind; it.stats = { pages: dd.pages || 0, words: da.words || 0, images: (dd.images || []).length, tables: (dd.tables || []).length };
    const sc = api('score'); it.card = fixCard(sc && sc.doc ? safe(() => sc.doc(snap), null) : null, 'doc', it.name) || fallbackCard('doc', it.name, da.ins, da.auto);
    if (dd.web && sc && sc.web){ const w = fixCard(safe(() => sc.web(dd), null), 'web', it.name); if (w) it.card = w; }
    const ig = api('integrity'); const r = ig && ig.doc ? safe(() => ig.doc(snap), null) : null; it.flags = flagsOf(r); it.checks = r && r.checks || [];
    // File-structure checks (PDF revisions, tracked changes, macros) finish asynchronously; refresh the card when they do.
    if (r && r.full && typeof r.full.then === 'function') it.pending = r.full.then(f => { if (f){ it.flags = flagsOf(f); it.checks = f.checks || []; const c2 = fixCard(sc && sc.doc ? safe(() => sc.doc(snap), null) : null, 'doc', it.name); if (c2) it.card = c2; } }).catch(() => {});
    const text = dd.blocks.map(b => b.text).join('\n'); it.text = text.slice(0, 300000);
    it.sents = da.sents.map(s => s.text).filter(s => { const n = s.split(/\s+/).length; return n >= 6 && n <= 60; }).slice(0, 600);
    it.keyS = (da.keyS || []).map(s => s.text);
    it.headings = dd.blocks.filter(b => b.t === 'h').map(b => norm(b.text).replace(/^[\d\s.\-–)(]+/, '').replace(/\s+/g, ' ').trim()).filter(h => h.length > 2 && h.length < 80);
    it.scanned = !!da.scanned; it.preview = { text: text.slice(0, 400) };
    it.meta = docMeta(text); it.dates = findDates(text).slice(0, 40);
    if (dd.web) it.web = { url: dd.web.url || '', title: dd.web.title || '' };
    it.keepDoc = it.keepDoc ? dd : null;
  }
  function htmlToDoc(html, name){
    const w = api('web'); const d = w && w.fromHTML ? safe(() => w.fromHTML(html, '', name), null) : null;
    if (d && Array.isArray(d.blocks)) return d;
    const x = new DOMParser().parseFromString(html, 'text/html'), blocks = [];
    x.querySelectorAll('script,style,noscript,template').forEach(n => n.remove());
    x.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,pre').forEach(n => { const t = n.textContent.replace(/\s+/g, ' ').trim(); if (t) blocks.push(/^H\d$/.test(n.tagName) ? { t: 'h', level: +n.tagName[1], text: t } : { t: 'p', text: t }); });
    if (!blocks.length){ const t = (x.body ? x.body.textContent : '').replace(/\s+/g, ' ').trim(); if (t) blocks.push({ t: 'p', text: t }); }
    return { name, kind: 'نص', blocks, tables: [], pages: null, meta: null };
  }
  async function imageItem(it, file, ocr){
    const im = api('image'); let info = im && im.analyze ? await safeA(() => im.analyze(file, { name: it.name, ocr: !!ocr }), null) : null;
    if (!info){ info = { name: it.name, type: file.type, bytes: file.size, width: null, height: null, exif: {}, gps: null, metrics: {}, phash: null, ela: null, ocr: null, issues: [] }; try { const b = await createImageBitmap(file); info.width = b.width; info.height = b.height; b.close && b.close(); } catch (e) { info.issues.push({ t: 'تعذّر فك ترميز الصورة في المتصفح', e: 'قد تكون الصيغة غير مدعومة (مثل HEIC أو TIFF)', severity: 3 }); } }
    it.type = 'image'; it.info = info; it.stats = { width: info.width, height: info.height };
    const sc = api('score'); let card = fixCard(sc && sc.image ? safe(() => sc.image(info), null) : null, 'image', it.name);
    if (!card){ const iss = (info.issues || []).filter(x => x && x.t); card = fallbackCard('image', it.name, null, [], clamp(100 - 12 * iss.reduce((a, x) => a + (+x.severity || 1), 0), 0, 100)); card.weaknesses = iss.map(x => ({ t: x.t, e: x.e || '', severity: clamp(+x.severity || 2, 1, 5) })); }
    it.card = card;
    const ig = api('integrity'); const r = ig && ig.image ? safe(() => ig.image(info), null) : null; it.flags = flagsOf(r); it.checks = r && r.checks || [];
    if (info.ocr && info.ocr.text){ it.text = info.ocr.text.slice(0, 100000); it.sents = info.ocr.text.split(/(?<=[.!?؟…])\s+|\n+/).map(s => s.trim()).filter(s => { const n = s.split(/\s+/).length; return n >= 6 && n <= 60; }).slice(0, 200); }
    try { const b = await createImageBitmap(file), sc2 = Math.min(1, 160 / Math.max(b.width, b.height)), cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(b.width * sc2)); cv.height = Math.max(1, Math.round(b.height * sc2)); cv.getContext('2d').drawImage(b, 0, 0, cv.width, cv.height); it.preview = { thumb: cv.toDataURL('image/jpeg', .6) }; } catch (e) {}
  }
  const newItem = (path, size) => ({ id: 0, path, name: path.split('/').pop(), folder: folderOf(path), type: 'skipped', size: size || 0, status: 'ok', reason: '', card: null, flags: [], checks: [], stats: {}, notes: [], hash: null });

  async function processFile(file, path, out){
    const it = newItem(path, file.size); it.file = file; it.hash = await hashOf(file);
    if (!file.size){ it.reason = 'الملف فارغ (حجمه صفر)'; out.push(it); return; }
    let r; try { r = await MB.parseFile(file); } catch (e) { it.status = 'error'; it.reason = typeof libError === 'function' ? libError(e) : 'تعذّرت قراءة الملف'; out.push(it); return; }
    try {
      if (r.type === 'table'){
        const sheets = r.sheets && Object.keys(r.sheets).length > 1 ? Object.keys(r.sheets) : null;
        if (!sheets){ await tableItem(it, r.rows, path); out.push(it); return; }
        for (const sn of sheets){ const si = newItem(path + ' › ' + sn, 0); si.file = file; si.sheet = sn; si.workbook = path; si.folder = it.folder; si.hash = null; si.hashOfFile = it.hash; await tableItem(si, typeof tableFrom === 'function' ? tableFrom(r.sheets[sn]) : r.sheets[sn], path + ' · ' + sn); out.push(si); await tick(); }
        out[out.length - sheets.length].size = file.size; return;
      }
      if (r.type === 'doc'){ await docItem(it, r.doc, 'doc'); if (it.pending){ await it.pending; delete it.pending; } if (!it.stats.words && !it.stats.tables){ it.card.gaps.push({ t: it.scanned ? 'ملف مصوّر بلا طبقة نصية' : 'مستند فارغ أو شبه فارغ', e: it.scanned ? 'يحتاج تعرّفاً ضوئياً على الحروف قبل تحليل محتواه' : 'لا نص قابلاً للتحليل', severity: it.scanned ? 4 : 3 }); } out.push(it); return; }
      if (r.type === 'html'){ await docItem(it, htmlToDoc(r.html, path), 'html'); out.push(it); return; }
      if (r.type === 'image'){ await imageItem(it, file, false); out.push(it); return; }
      if (r.type === 'zip'){ it.reason = 'أرشيف داخل أرشيف داخل أرشيف: نفتح مستوى تداخل واحداً فقط'; out.push(it); return; }
      it.reason = r.reason || 'صيغة غير مدعومة'; out.push(it);
    } catch (e) { console.error(e); it.type = 'skipped'; it.status = 'error'; it.reason = 'تعذّر تحليل الملف: ' + (e && e.message ? e.message.slice(0, 80) : 'خطأ غير متوقع'); out.push(it); }
  }

  async function load(list, opts = {}){
    if (job){ toast('تحليل مجموعة آخر قيد التشغيل'); return; }
    const files = [...(list || [])].filter(f => f && !isJunk(relOf(f)));
    if (!files.length){ toast('لا ملفات صالحة'); return; }
    const pre = checkLimits(files.length, files.reduce((a, f) => a + (f.size || 0), 0));
    if (!pre.ok){ toast(pre.msg); return pre; }
    job = { cancel: false, i: 0, n: files.length, msg: 'جارٍ التحضير…' }; updateStrip();
    const notes = [], skippedZip = [], flat = []; const budget = { files: 0, bytes: 0 };
    try {
      for (const f of files){
        const p = relOf(f);
        if (/\.zip$/i.test(f.name)){
          progress(0, files.length, 'جارٍ فك الأرشيف: ' + p); await tick();
          try { await MB.lib('jszip'); } catch (e) { skippedZip.push({ path: p, reason: 'تعذّر تحميل مكتبة فك الضغط من ملفات التطبيق' }); continue; }
          // An unreadable archive (permissions, file moved after selection) is listed as skipped; it never stops the whole load.
          let buf; try { buf = await f.arrayBuffer(); } catch (e) { skippedZip.push({ path: p, reason: 'تعذّرت قراءة الأرشيف من القرص (صلاحيات أو نُقل الملف بعد اختياره)' }); continue; }
          const z = await expandZip(JSZip, buf, p, 0, budget);
          z.files.forEach(e => flat.push({ file: mkFile(e.bytes, e.path), path: e.path, fromZip: true })); skippedZip.push(...z.skipped);
          if (z.stopped){ notes.push(z.stopped + ' توقّف فك الأرشيف عند هذا الحد.'); break; }
        } else { const lim = checkLimits(budget.files + 1, budget.bytes + f.size); if (!lim.ok){ notes.push(lim.msg + ' حُلّلت الملفات حتى هذا الحد.'); break; } budget.files++; budget.bytes += f.size; flat.push({ file: f, path: p }); }
        if (job.cancel) break;
      }
      const items = skippedZip.map(s => { const it = newItem(s.path, 0); it.reason = s.reason; return it; });
      // Several files at once (reading, parsing and table analysis overlap; tables go to the worker pool). Items keep the file order.
      const outs = new Array(flat.length), K = Math.max(2, Math.min(8, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4) + 1)); let next = 0, done = 0;
      await Promise.all(Array.from({ length: Math.min(K, flat.length) }, async () => {
        while (next < flat.length && !job.cancel){ const i = next++, o = outs[i] = [];
          progress(done, flat.length, `جارٍ تحليل الملفات: ${done} من ${flat.length} · ${flat[i].path}`); await tick();
          await processFile(flat[i].file, flat[i].path, o);
          for (const x of o){ if (x.rowsDropped && flat[i].fromZip) x.file = null; } done++; } }));
      if (job.cancel) notes.push(`أُلغي التحليل بطلب المستخدم بعد ${done} من ${flat.length} ملف.`);
      outs.forEach(o => { if (o) items.push(...o); });
      await finish(items, notes, !!opts.sample);
    } finally { job = null; updateStrip(); }
  }
  async function loadItems(list, opts = {}){
    const items = [];
    for (const x of list || []){
      const path = x.path || x.name || 'بلا اسم', it = newItem(path, x.size || 0);
      try {
        if (x.type === 'table' && x.rows){ it.keepRows = true; it.hash = await hashOf(JSON.stringify(x.rows)); await tableItem(it, x.rows, path); }
        else if (x.type === 'doc' && x.doc){ it.keepDoc = true; it.hash = await hashOf(x.doc.blocks.map(b => b.text).join('\n')); await docItem(it, x.doc, x.doc.web ? 'html' : 'doc'); }
        else if (x.type === 'image' && x.file){ it.file = x.file; it.size = x.file.size; it.hash = await hashOf(x.file); await imageItem(it, x.file, false); }
        else if (x.file){ await processFile(x.file, path, items); continue; }
        else it.reason = 'عنصر بلا محتوى';
      } catch (e) { console.error(e); it.type = 'skipped'; it.status = 'error'; it.reason = 'تعذّر تحليل العنصر'; }
      items.push(it);
    }
    await finish(items, [], !!opts.sample);
  }

  /* ---- corpus-level analysis ---- */
  async function finish(items, notes, sample){
    items.forEach((x, i) => x.id = i);
    C = { items, notes, sample, at: new Date().toISOString().slice(0, 16).replace('T', ' ') };
    if (job) progress(items.length, items.length, 'جارٍ تجميع النتائج والملخص…'); await tick();
    await summarise(); await tick(); await duplicates(); gaps();
    const sc = api('score'); C.cards = items.filter(x => x.card).map(x => x.card);
    const agg = aggregate(items); C.agg = agg;
    C.card = sc && sc.corpus ? fixCard(safe(() => sc.corpus(C.cards), null), 'corpus', 'المجموعة') : null;
    S.corpus = C; S.corpus.sample = sample; S.mode = 'corpus'; drill = null;
    if (typeof MB.goTab === 'function') MB.goTab(MODS.some(m => m.id === 'overview-c') ? 'overview-c' : 'cover'); else render();
    const nSk = items.filter(x => x.type === 'skipped').length;
    toast(`حُلّل ${items.length - nSk} ملف${nSk ? ` وتُخطّي ${nSk}` : ''}`);
    // Read the text of a few images straight away, so a scanned page shows its content without expert settings.
    const nIm = items.filter(x => x.type === 'image' && x.file).length;
    if (!sample && nIm && nIm <= AUTO_OCR && api('image')) setTimeout(() => { if (S.corpus === C && !job) ocrAll(true); }, 50);
  }
  const AUTO_OCR = 30;
  async function summarise(){
    const docs = C.items.filter(x => x.sents && x.sents.length);
    const per = Math.max(3, Math.ceil(800 / Math.max(1, docs.length))), cand = [];
    docs.forEach(d => { const seen = new Set(), take = [...(d.keyS || []), ...d.sents].filter(s => d.sents.includes(s) || (d.keyS || []).includes(s)); for (const s of take){ if (seen.size >= per) break; if (seen.has(s)) continue; seen.add(s); cand.push({ text: s, item: d }); } });
    const toks = cand.map(c => contentTokens(c.text)), ok = toks.map(t => t.length >= 3);
    const ci = cand.filter((_, i) => ok[i]), ct = toks.filter((_, i) => ok[i]);
    const sc = ci.length ? await textRankAsync(ct) : [];
    ci.forEach((c, i) => c.score = sc[i]);
    const k = clamp(Math.round(ci.length / 6), Math.min(10, ci.length), 15), pick = ci.length ? mmr(sc, ct, k, .7) : [];
    // keep document order within the summary: by item then by position
    const sel = pick.map(i => ci[i]);
    // keywords: document frequency × total frequency of content tokens
    const tfm = new Map(), dfm = new Map(), surface = new Map();
    docs.forEach(d => { const seen = new Set(); words(d.text).forEach(w => { if (w.length < 3 || MINI_STOP.has(w) || (typeof isStop === 'function' && isStop(w))) return; const s = typeof stem === 'function' ? stem(w) : stemW(w); tfm.set(s, (tfm.get(s) || 0) + 1); if (!seen.has(s)){ seen.add(s); dfm.set(s, (dfm.get(s) || 0) + 1); } if (!surface.has(s)) surface.set(s, w); }); });
    const kw = [...tfm].map(([s, n]) => ({ w: surface.get(s), n, df: dfm.get(s), score: n * Math.log(1 + dfm.get(s)) })).sort((a, b) => b.score - a.score).slice(0, 30);
    const terms = new Map(); docs.forEach(d => namedTerms(d.text).forEach((n, t) => { const e = terms.get(t) || { n: 0, files: new Set() }; e.n += n; e.files.add(d.path); terms.set(t, e); }));
    const named = [...terms].map(([t, e]) => ({ t, n: e.n, files: [...e.files] })).filter(x => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 25);
    const timeline = []; C.items.forEach(x => (x.dates || []).forEach(d => timeline.push({ ...d, path: x.path })));
    timeline.sort((a, b) => (a.key == null) - (b.key == null) || (a.key || 0) - (b.key || 0));
    const fold = new Map(); ci.forEach(c => { const f = c.item.folder || '(الجذر)'; if (!fold.has(f)) fold.set(f, []); fold.get(f).push(c); });
    const folders = [...fold].map(([f, cs]) => ({ folder: f, files: new Set(cs.map(c => c.item.path)).size, top: cs.slice().sort((a, b) => b.score - a.score).slice(0, 2) })).sort((a, b) => a.folder.localeCompare(b.folder));
    const tx = api('text'); let themes = null;
    if (tx && typeof tx.themes === 'function') themes = safe(() => tx.themes(docs.map(d => d.text.slice(0, 50000)), docs.map(d => d.path)), null);
    C.summary = { sentences: sel.map(c => ({ text: c.text, path: c.item.path, score: c.score })), pool: ci.length, docs: docs.length, keywords: kw, named, timeline: timeline.slice(0, 200), folders, themes };
  }
  async function duplicates(){
    const items = C.items, ex = groupByHash(items.filter(x => x.hash).map(x => ({ hash: x.hash, path: x.path, id: x.id })));
    const exSet = new Set(); ex.forEach(g => g.slice(1).forEach(x => exSet.add(x.id)));
    let near = [], passages = [], flags = [], checks = [], engine = 'own', igRaw = null;
    const ig = api('integrity');
    // the cross-file scan runs in a worker when possible (plain copies of the fields it reads); same result
      // Two near-identical files are usually versions of one document: what changed matters more than deleting one.
    function versionDiff(ta, tb){ const sp = t => String(t || '').split(/(?<=[.!؟?:؛])\s+|\n+/).map(x => x.trim()).filter(x => x.length > 3), A1 = sp(ta), B1 = sp(tb);
      const norm = x => x.replace(/[\d٠-٩][\d٠-٩,.٬٫]*/g, '#').replace(/\s+/g, ' '), nA = new Map(A1.map(x => [norm(x), x])), nB = new Map(B1.map(x => [norm(x), x]));
      const changed = [], onlyA = [], onlyB = [];
      A1.forEach(x => { if (B1.includes(x)) return; const o = nB.get(norm(x)); if (o) changed.push({ a: x, b: o }); else onlyA.push(x); });
      B1.forEach(x => { if (A1.includes(x) || nA.has(norm(x))) return; onlyB.push(x); });
      return { changed: changed.slice(0, 10), onlyA: onlyA.slice(0, 10), onlyB: onlyB.slice(0, 10), n: changed.length + onlyA.length + onlyB.length }; }
  const lite = () => items.map(x => ({ path: x.path, name: x.name, type: x.type, text: x.text, info: x.info && { phash: x.info.phash }, image: x.image && { phash: x.image.phash }, doc: !x.text && x.doc && x.doc.blocks ? { blocks: x.doc.blocks.map(b => ({ text: b.text })) } : undefined }));
    let wr = null; if (ig && ig.corpus && MB.workerCall) wr = await MB.workerCall('integrity.corpus', lite());
    if (ig && ig.corpus){ const r = wr || safe(() => ig.corpus(items), null); if (r && Array.isArray(r.flags)){ igRaw = r; engine = 'integrity'; flags = r.flags.filter(x => x && x.t); checks = r.checks || []; } }
    const docs = items.filter(x => x.text && x.type !== 'table').map(x => ({ id: x.id, tokens: words(x.text).slice(0, 20000) })).filter(d => d.tokens.length >= 20);
    const pairs = similarPairs(docs);
    pairs.forEach(p => { const A2 = items[p.a], B2 = items[p.b]; if (A2.hash && A2.hash === B2.hash) return;
      if (p.j >= .5) near.push({ a: A2.path, b: B2.path, j: p.j, diff: versionDiff(A2.text, B2.text) });
      else passages.push({ a: A2.path, b: B2.path, j: p.j, shared: p.shared, excerpt: longestRun(docs[p.ia].tokens, docs[p.ib].tokens).slice(0, 400) }); });
    // tables: identical content with different bytes
    const tabs = new Map(); items.filter(x => x.type === 'table' && x.text).forEach(x => { const h = fnv(x.text); if (!tabs.has(h)) tabs.set(h, []); tabs.get(h).push(x); });
    [...tabs.values()].filter(g => g.length > 1).forEach(g => { for (let i = 1; i < g.length; i++) if (!(g[0].hash && g[0].hash === g[i].hash)) near.push({ a: g[0].path, b: g[i].path, j: 1, note: 'محتوى الصفوف الأولى متطابق' }); });
    // images: perceptual hash distance (when the image module provides phash)
    const ims = items.filter(x => x.info && /^[0-9a-f]{16}$/i.test(x.info.phash || ''));
    for (let i = 0; i < ims.length; i++) for (let j = i + 1; j < ims.length; j++){ if (ims[i].hash && ims[i].hash === ims[j].hash) continue; let d = 0; for (let k = 0; k < 16; k++){ let v = parseInt(ims[i].info.phash[k], 16) ^ parseInt(ims[j].info.phash[k], 16); while (v){ d += v & 1; v >>= 1; } } if (d <= 6) near.push({ a: ims[i].path, b: ims[j].path, j: 1 - d / 64, note: 'صورتان متشابهتان بصرياً (مسافة البصمة الإدراكية ' + d + ' من 64)' }); }
    const own = [];
    ex.forEach(g => own.push({ id: 'corpus-exact', t: 'ملفات متطابقة تماماً بالبصمة', e: g.map(x => x.path).join(' = '), severity: 2, category: 'duplication', files: g.map(x => x.path) }));
    near.forEach(p => own.push({ id: 'corpus-near', t: 'ملفان شبه متطابقين', e: `${p.a} ≈ ${p.b} (تشابه ${(100 * p.j).toFixed(0)}%)`, severity: 3, category: 'duplication', files: [p.a, p.b] }));
    passages.slice(0, 50).forEach(p => own.push({ id: 'corpus-passage', t: 'مقطع منسوخ بين ملفين', e: `${p.a} ↔ ${p.b}: ${p.shared} مقطعاً مشتركاً`, severity: 2, category: 'duplication', files: [p.a, p.b] }));
    C.dup = { exact: ex, near, passages: passages.slice(0, 50), flags, checks, engine, own, integrity: igRaw, hashed: items.filter(x => x.hash).length };
  }
  function gaps(){
    const items = C.items, out = [], add = (t, e, severity, files) => files.length && out.push({ kind: 'gap', t, e, severity, files });
    add('ملفات فارغة أو شبه فارغة', 'مستند بأقل من 20 كلمة أو جدول بلا صفوف كافية', 3, items.filter(x => (x.type === 'doc' || x.type === 'html') && !x.scanned && (x.stats.words || 0) < 20 || x.type === 'table' && !(x.stats.rows >= 2)).map(x => x.path));
    add('ملفات مصوّرة بلا نص', 'لا يمكن تحليل محتواها دون تعرّف ضوئي على الحروف', 4, items.filter(x => x.scanned).map(x => x.path));
    add('ملفات تعذّرت قراءتها', 'تالفة أو محمية أو بصيغة غير مدعومة', 4, items.filter(x => x.status === 'error').map(x => x.path));
    const long = items.filter(x => x.meta && x.stats.words >= 150);
    add('لا يظهر تاريخ في المستند', 'لم نجد تاريخاً بصيغة معروفة؛ يصعب معرفة حداثة المحتوى', 2, long.filter(x => !x.meta.date).map(x => x.path));
    add('لا تظهر جهة مالكة أو معدّة', 'لم نجد عبارة مثل «إعداد» أو «المالك» أو «اعتماد»', 2, long.filter(x => !x.meta.owner).map(x => x.path));
    add('لا يظهر رقم إصدار', 'لم نجد «الإصدار» أو «النسخة» أو version؛ يصعب ضبط النسخ', 2, long.filter(x => !x.meta.version).map(x => x.path));
    const sg = sectionGaps(items.filter(x => x.headings && x.headings.length).map(x => ({ id: x.path, group: x.folder + '|' + (x.kind || x.type), headings: x.headings })));
    sg.forEach(g => add(`قسم «${g.heading}» ناقص في بعض المستندات المتشابهة`, `موجود في ${g.have} من ${g.of} مستندات في المجلد نفسه ومن النوع نفسه`, 3, g.missing));
    C.gaps = out;
  }

  /* ---- sample corpus, synthesised in memory ---- */
  async function sample(){
    const P1 = `# سياسة أمن المعلومات\n\nالإصدار 2.1 · تاريخ الاعتماد 2026-03-15 · إعداد: إدارة الأمن السيبراني\n\n## الغرض\n\nتحدد هذه السياسة المتطلبات الدنيا لحماية أصول المعلومات في المنظمة من الوصول غير المصرح به والتعديل والإتلاف.\n\nتنطبق السياسة على جميع الموظفين والمتعاقدين والأنظمة التي تعالج بيانات المنظمة.\n\n## النطاق\n\nتشمل السياسة الأجهزة المحمولة والخوادم والخدمات السحابية وقواعد البيانات وتطبيقات الأعمال.\n\n## الأدوار والمسؤوليات\n\nيعتمد مجلس الإدارة السياسة ويراجعها سنوياً، وتتولى إدارة الأمن السيبراني متابعة تطبيقها وقياس الالتزام بها.\n\nيلتزم كل موظف بحماية كلمات المرور وعدم مشاركتها والإبلاغ الفوري عن أي حادثة أمنية.\n\n## التحكم في الوصول\n\nيُمنح الوصول إلى الأنظمة وفق مبدأ الحد الأدنى من الصلاحيات، وتُراجع الصلاحيات كل ثلاثة أشهر.\n\nيجب تفعيل التحقق متعدد العوامل لجميع حسابات الدخول عن بعد وحسابات المسؤولين.\n\n## إدارة الحوادث\n\nتُسجّل الحوادث الأمنية في نظام مركزي وتُصنّف حسب الأثر، ويُرفع تقرير إلى الإدارة العليا خلال 72 ساعة من اكتشاف الحادثة.\n\n## المراجعة\n\nتُراجع هذه السياسة مرة كل سنة أو عند حدوث تغيير جوهري في بيئة الأعمال أو المتطلبات التنظيمية.`;
    const P2 = `# سياسة حماية البيانات الشخصية\n\nالإصدار 1.0 · 2026-05-02 · إعداد: مكتب حماية البيانات\n\n## الغرض\n\nتوضح هذه السياسة كيفية جمع البيانات الشخصية ومعالجتها وتخزينها بما يحفظ خصوصية أصحابها.\n\n## النطاق\n\nتنطبق على جميع الإدارات التي تجمع بيانات العملاء أو الموظفين أو الموردين بأي وسيلة.\n\n## مبادئ المعالجة\n\nتُجمع البيانات لغرض محدد وواضح، ولا تُستخدم لغرض آخر دون موافقة صاحبها أو أساس نظامي.\n\nيُحدَّد لكل نوع من البيانات مدة احتفاظ، وتُتلف البيانات بطريقة آمنة عند انتهاء المدة.\n\n## حقوق أصحاب البيانات\n\nيحق لصاحب البيانات الاطلاع على بياناته وطلب تصحيحها أو حذفها، وتُعالج الطلبات خلال ثلاثين يوماً.\n\n## التحكم في الوصول\n\nيقتصر الوصول إلى البيانات الشخصية على الموظفين الذين تتطلب مهامهم ذلك، ويُسجّل كل وصول في سجل تدقيق.`;
    const P3 = `# دليل إجراءات المشتريات\n\n## الغرض\n\nيوضح هذا الدليل خطوات طلب الشراء واعتماده واستلام المواد.\n\n## الخطوات\n\nيرفع الموظف طلب الشراء في النظام مع وصف واضح للاحتياج والكمية المطلوبة.\n\nيراجع المدير المباشر الطلب ويعتمده إذا كان ضمن الميزانية المعتمدة للإدارة.\n\nتطلب إدارة المشتريات ثلاثة عروض أسعار على الأقل للطلبات التي تتجاوز خمسين ألف ريال.`;
    const NEAR = P1.replace('الإصدار 2.1', 'الإصدار 2.2').replace('كل ثلاثة أشهر', 'كل ستة أشهر').replace('خلال 72 ساعة', 'خلال 48 ساعة');
    const csv = rows => '﻿' + rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const budget = [['البند', 'الإدارة', 'الربع', 'المعتمد', 'المصروف']]; ['رواتب', 'تدريب', 'تقنية', 'سفر', 'مكاتب'].forEach(b => ['الموارد البشرية', 'تقنية المعلومات', 'المالية'].forEach(d => [1, 2, 3, 4].forEach(q => { const a = Math.round(50000 + rnd() * 200000); budget.push([b, d, 'الربع ' + q, a, Math.round(a * (.6 + rnd() * .5))]); })));
    const L = ['غير موافق بشدة', 'غير موافق', 'محايد', 'موافق', 'موافق بشدة'], qs = ['الخدمة سريعة', 'الموظفون متعاونون', 'الإجراءات واضحة', 'أنصح غيري بالخدمة'];
    const survey = [['رقم', 'القناة', ...qs, 'ملاحظات']]; for (let i = 1; i <= 60; i++){ const base = 2 + rnd() * 3; survey.push([i, ['الفرع', 'الموقع', 'الهاتف'][Math.floor(rnd() * 3)], ...qs.map(() => L[clamp(Math.round(base + rnd() * 1.6 - .8), 1, 5) - 1]), rnd() < .3 ? ['الانتظار طويل', 'خدمة ممتازة', 'نحتاج مواعيد مسائية'][Math.floor(rnd() * 3)] : '']); }
    const cv = document.createElement('canvas'); cv.width = 480; cv.height = 300; const g = cv.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 480, 300); g.fillStyle = '#1f6f78'; [120, 180, 90, 220, 160].forEach((h, i) => g.fillRect(40 + i * 85, 260 - h, 55, h)); g.strokeStyle = '#333'; g.beginPath(); g.moveTo(30, 260); g.lineTo(460, 260); g.stroke(); g.fillStyle = '#333'; g.font = '16px sans-serif'; g.fillText('Quarterly spend (sample)', 150, 28);
    const png = await new Promise(r => cv.toBlob(r, 'image/png'));
    const f = (data, path, type) => { const x = new File([data], path.split('/').pop(), { type: type || 'text/plain' }); try { x.relPath = path; } catch (e) {} return x; };
    const files = [f(P1, 'عينة/السياسات/سياسة-أمن-المعلومات.md'), f(P2, 'عينة/السياسات/سياسة-حماية-البيانات.md'), f(P3, 'عينة/الإجراءات/دليل-المشتريات.md'),
      f(csv(budget), 'عينة/المالية/الميزانية-2026.csv', 'text/csv'), f(csv(survey), 'عينة/الاستبانات/رضا-العملاء.csv', 'text/csv'), f(png, 'عينة/الصور/مخطط-الإنفاق.png', 'image/png'),
      f(P1, 'عينة/أرشيف/نسخة-سياسة-أمن-المعلومات.md'), f(NEAR, 'عينة/أرشيف/سياسة-أمن-المعلومات-معدلة.md')];
    return load(files, { sample: true });
  }

  async function ocrAll(auto){
    const ims = C ? C.items.filter(x => x.type === 'image' && x.file) : [];
    if (!ims.length){ toast('لا صور يمكن قراءة نصها'); return; }
    if (!api('image')){ toast('وحدة تحليل الصور غير متاحة في هذه النسخة'); return; }
    job = { cancel: false, i: 0, n: ims.length, msg: '' }; updateStrip();
    try { for (let i = 0; i < ims.length && !job.cancel; i++){ progress(i, ims.length, `تعرّف ضوئي على الحروف ${i + 1} من ${ims.length}: ${ims[i].path}`); await tick(); await imageItem(ims[i], ims[i].file, true); } }
    finally { job = null; }
    await summarise(); await duplicates(); gaps(); C.agg = aggregate(C.items); C.ocrDone = true;
    const sc = api('score'); C.cards = C.items.filter(x => x.card).map(x => x.card); if (sc && sc.corpus) C.card = fixCard(safe(() => sc.corpus(C.cards), null), 'corpus', 'المجموعة');
    // One scanned image: open its text as a document, so the summary, gaps and compliance read what it says.
    const only = C.items.length === 1 && C.items[0].type === 'image' ? C.items[0] : null, im = api('image');
    if (auto && only && only.text && only.text.split(/\s+/).length >= 10 && im && im.ocrDoc){ const d = im.ocrDoc([only.text], { name: only.name }); d.kind = 'صورة (نص ضوئي)'; d.ocrConfidence = only.info && only.info.ocr ? only.info.ocr.confidence : null;
      loadDoc(d); toast('قُرئ نص الصورة وحُلّل كمستند'); return; }
    updateStrip(); render(); if (typeof MB.rerender === 'function') MB.rerender(); toast(auto ? 'قُرئ النص من الصور، وحُدّثت النتيجة' : 'اكتمل التعرّف الضوئي على الحروف');
  }

  /* ---- drill into one file ---- */
  async function openItem(it){
    if (it.type === 'image'){ ui.open = ui.open === it.id ? null : it.id; refresh('files'); return; }
    busy('جارٍ فتح الملف…'); await tick();
    try {
      if (it.type === 'table'){
        let rows = it.rows, book = null;
        if (!rows && it.file){ const r = await MB.parseFile(it.file); if (r.type !== 'table') throw new Error('x'); if (r.sheets){ book = { name: it.workbook || r.name, sheets: r.sheets, cur: it.sheet || r.sheet }; rows = it.sheet ? (typeof tableFrom === 'function' ? tableFrom(r.sheets[it.sheet]) : r.sheets[it.sheet]) : r.rows; } else rows = r.rows; }
        if (!rows){ render(); toast('حُذفت صفوف هذا الجدول من الذاكرة لكبر حجمه. أعد رفع الملف وحده لفتحه.'); return; }
        drill = { name: it.path, book: book && book.name }; S.book = book;
        loadTable(rows, book ? book.name + ' · ' + book.cur : it.path, false, !!book);
        S.corpus = C; drill.name = S.name; updateStrip(); return;
      }
      let d = it.keepDoc || null;
      if (!d && it.file){ const r = await MB.parseFile(it.file); d = r.type === 'doc' ? r.doc : r.type === 'html' ? htmlToDoc(r.html, it.path) : null; }
      if (!d){ render(); toast('تعذّر فتح هذا الملف'); return; }
      drill = { doc: true }; loadDoc(d); S.corpus = C; updateStrip();
    } catch (e) { console.error(e); render(); toast('تعذّر فتح الملف'); }
  }
  function back(){ if (!C) return; S.corpus = C; S.mode = 'corpus'; drill = null; cur = 'files'; render(); updateStrip(); }
  function refresh(tab){ const p = document.getElementById('p-' + tab); if (p && !p.hidden){ const m = MODS.find(x => x.id === tab); p.innerHTML = m ? m.render() : ''; } }

  /* ================= views ================= */
  const empty = () => `<div class="sheet"><h2>تحليل مجموعة ملفات</h2><p>حمّل عدة ملفات أو مجلداً كاملاً أو أرشيف zip من الأزرار في أعلى الصفحة، أو جرّب مجموعة تجريبية مولّدة.</p><div class="row"><button type="button" class="primary" id="corpus-sample">ملفات تجريبية</button></div><p class="muted small">الحدود: ${LIMIT_FILES} ملف و2 غ.ب في المرة الواحدة. كل شيء يُقرأ على جهازك.</p></div>`;
  function gauge(v, g){
    const x = v == null ? 0 : clamp(v, 0, 100), a = Math.PI * (1 - x / 100), ex = 100 + 80 * Math.cos(a), ey = 100 - 80 * Math.sin(a), col = v == null ? 'var(--muted)' : x >= 70 ? 'var(--good)' : x >= 55 ? 'var(--warn)' : 'var(--crit)';
    return `<svg viewBox="0 0 200 118" width="200" height="118" role="img" aria-label="الدرجة الكلية ${num(v)} من 100"><path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="var(--line)" stroke-width="16" stroke-linecap="round"/>${v != null && x > 0 ? `<path d="M20 100 A80 80 0 0 1 ${ex.toFixed(1)} ${ey.toFixed(1)}" fill="none" stroke="${col}" stroke-width="16" stroke-linecap="round"/>` : ''}<text x="100" y="92" text-anchor="middle" font-size="30" font-family="var(--mono)" fill="var(--ink)">${num(v)}</text><text x="100" y="114" text-anchor="middle" font-size="13" fill="var(--ink2)">${g ? g + ' · ' + GRADE_AR[g] : 'لا درجة'}</text></svg>`;
  }
  function vCover(){
    if (!C) return empty();
    const a = C.agg, iss = groupIssues(C.items, C.gaps.concat(C.dup.own.map(x => ({ kind: 'flag', t: x.t, e: x.e, severity: x.severity, files: x.files })))).slice(0, 10);
    const fb = C.items.some(x => x.card && x.card.fallback);
    const ov = C.card && C.card.overall != null ? C.card.overall : a.overall, gr = C.card && C.card.grade || a.grade;
    return `<div class="sheet"><header><h2>نظرة عامة على المجموعة</h2><span class="muted small">${esc(C.at)}${C.sample ? ' · ملفات تجريبية' : ''}</span></header>
      ${C.notes.length ? `<ul class="clean">${C.notes.map(n => `<li><span class="pill warn">تنبيه</span> ${esc(n)}</li>`).join('')}</ul>` : ''}
      <div class="row" style="align-items:flex-start;gap:24px"><div>${gauge(ov, gr)}</div><div class="tiles" style="flex:1;min-width:min(100%,260px)">
      <div class="tile"><span class="k">الملفات</span><span class="v num">${a.n}</span><span class="s">حُلّل ${a.analysed} · الحجم ${fmtBytes(a.bytes)}</span></div>
      <div class="tile"><span class="k">مستندات</span><span class="v num">${a.by.doc + a.by.html}</span><span class="s">${a.by.html} صفحة ويب</span></div>
      <div class="tile"><span class="k">جداول</span><span class="v num">${a.by.table}</span><span class="s"><span class="num">${a.rows}</span> صف</span></div>
      <div class="tile"><span class="k">صور</span><span class="v num">${a.by.image}</span><span class="s">متخطّى: <span class="num">${a.by.skipped}</span></span></div>
      <div class="tile"><span class="k">الصفحات</span><span class="v num">${a.pages}</span><span class="s">للمستندات ذات الصفحات</span></div>
      <div class="tile"><span class="k">الكلمات</span><span class="v num">${a.words}</span><span class="s">صور داخل المستندات: <span class="num">${a.images - a.by.image}</span></span></div></div></div>
      <p class="muted small">${C.card && C.card.overall != null ? `الدرجة الكلية متوسط مرجّح بحجم الملف (الوزن 1 + log10(1 + الحجم بالبايت)) لدرجات الملفات المحلَّلة${C.card.uncapped != null && C.card.uncapped > C.card.overall ? `، ثم سُقّفت من <span class="num">${num(C.card.uncapped)}</span> بسبب إخفاق حرج في بعض الملفات` : ''}؛ المتوسط البسيط دون ترجيح <span class="num">${num(a.overall)}</span>، وهو ما تعرضه شجرة المجلدات` : 'الدرجة الكلية متوسط بسيط لدرجات الملفات المحلَّلة'} (0–100): A من 85، B من 70، C من 55، D من 40، وما دونها E. ${fb ? 'بعض الدرجات تقدير مبسّط من فحوص الامتثال الآلية لأن وحدة التقييم غير متاحة. ' : ''}تقيس الخصائص القابلة للعدّ ولا تحكم على صحة المضمون.</p>
      ${a.by.image ? `<div class="row"><button type="button" id="corpus-ocr">${C.ocrDone ? 'أعد ' : ''}التعرّف الضوئي على نص كل الصور (${a.by.image})</button><span class="muted small">معطّل افتراضياً لأنه بطيء؛ يعمل محلياً.</span></div>` : ''}</div>
      <div class="grid2"><div class="sheet"><h3>الأقوى</h3>${a.strongest.length ? `<ol class="clean">${a.strongest.map(x => `<li>${pathCell(x.path)} ${gradePill(x.card.grade, x.card.overall)}</li>`).join('')}</ol>` : '<p class="muted">لا ملفات مقيَّمة.</p>'}</div>
      <div class="sheet"><h3>الأضعف</h3>${a.weakest.length ? `<ol class="clean">${a.weakest.map(x => `<li>${pathCell(x.path)} ${gradePill(x.card.grade, x.card.overall)}</li>`).join('')}</ol>` : '<p class="muted">لا ملفات مقيَّمة.</p>'}</div></div>
      <div class="sheet"><h3>أهم 10 مشكلات حسب الشدة</h3>${iss.length ? `<div class="scroll"><table><thead><tr><th>الشدة</th><th>المشكلة</th><th class="n">الملفات</th></tr></thead><tbody>${iss.map(x => `<tr><td>${sevPill(x.severity)}</td><td><b>${escA(x.t)}</b><br><span class="small muted">${fileList(x.files, 3)}</span></td><td class="n num">${x.files.length}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لم تُرصد مشكلات بالفحوص الآلية.</p>'}</div>
      <div class="sheet"><h3>شجرة المجلدات ودرجة كل مجلد</h3><div class="scroll"><table><thead><tr><th>المجلد</th><th class="n">الملفات</th><th>الدرجة</th></tr></thead><tbody>${a.folders.slice(0, 300).map(x => `<tr><td style="padding-inline-start:${10 + 16 * Math.min(x.depth, 8)}px">${x.path ? pathCell(x.path.split('/').pop()) : '<b>الكل</b>'}</td><td class="n num">${x.n}</td><td>${gradePill(x.grade, x.overall)}</td></tr>`).join('')}</tbody></table></div><p class="muted small">درجة المجلد متوسط درجات كل الملفات تحته.</p></div>`;
  }
  const topIssue = x => { const c = x.card || {}, all = [...(c.weaknesses || []), ...(c.gaps || []), ...(x.flags || [])].sort((a, b) => (b.severity || 0) - (a.severity || 0)); return all[0] || null; };
  function vFiles(){
    if (!C) return empty();
    const q = norm(ui.q.trim());
    let rows = C.items.filter(x => (!ui.type || x.type === ui.type) && (!q || norm(x.path).includes(q)));
    const key = { path: x => x.path, type: x => x.type, size: x => x.size || 0, grade: x => x.card && x.card.overall != null ? x.card.overall : -1, overall: x => x.card && x.card.overall != null ? x.card.overall : -1, issue: x => { const t = topIssue(x); return t ? t.severity : 0; } }[ui.sort] || (x => x.path);
    rows.sort((a, b) => { const p = key(a), r = key(b); return (typeof p === 'string' ? p.localeCompare(r) : p - r) * ui.dir; });
    const th = (k, l, n) => `<th${n ? ' class="n"' : ''}><button type="button" class="small" id="corpus-sort-${k}" data-corpus-sort="${k}" style="border:0;background:none;padding:0;font-weight:600;color:inherit">${l}${ui.sort === k ? (ui.dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`;
    const shown = rows.slice(0, ui.limit);
    const detail = x => { const sc = api('score'), im = api('image'); return `<tr><td colspan="7"><div class="sheet">${x.info && im && im.render ? safe(() => im.render(x.info), '') : x.preview && x.preview.thumb ? `<img src="${x.preview.thumb}" alt="معاينة ${esc(x.name)}">` : ''}${x.card ? (sc && sc.render && !x.card.fallback ? safe(() => sc.render(x.card), cardHTML(x)) : cardHTML(x)) : ''}</div></td></tr>`; };
    return `<div class="sheet"><header><h2>الملفات</h2><span class="muted small"><span class="num">${rows.length}</span> من <span class="num">${C.items.length}</span></span></header>
      <div class="row"><label>بحث في المسار <input type="text" id="corpus-q" value="${esc(ui.q)}"></label><label>النوع <select id="corpus-type"><option value="">الكل</option>${Object.entries(TYPE_AR).map(([k, l]) => `<option value="${k}"${ui.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <div class="scroll"><table><thead><tr>${th('path', 'المسار')}${th('type', 'النوع')}${th('size', 'الحجم', 1)}${th('grade', 'التقدير')}${th('overall', 'الدرجة', 1)}${th('issue', 'أبرز مشكلة')}<th></th></tr></thead><tbody>
      ${shown.map(x => { const t = topIssue(x); return `<tr><td>${pathCell(x.path)}${x.notes.length ? `<br><span class="small muted">${esc(x.notes.join(' '))}</span>` : ''}</td><td>${TYPE_AR[x.type] || '—'}</td><td class="n small">${fmtBytes(x.size)}</td><td>${x.card && x.card.grade ? esc(x.card.grade) : '—'}</td><td class="n num">${num(x.card && x.card.overall)}</td><td class="small">${x.type === 'skipped' ? `<span class="muted">${esc(x.reason)}</span>` : t ? sevPill(clamp(+t.severity || 1, 1, 5)) + ' ' + esc(t.t) : '—'}</td><td>${x.type !== 'skipped' ? `<button type="button" id="corpus-open-${x.id}" data-corpus-open="${x.id}">${x.type === 'image' ? (ui.open === x.id ? 'أغلق' : 'تفاصيل') : 'افتح'}</button>` : ''}</td></tr>${ui.open === x.id ? detail(x) : ''}`; }).join('')}</tbody></table></div>
      ${rows.length > ui.limit ? `<button type="button" id="corpus-more">عرض المزيد (${rows.length - ui.limit})</button>` : ''}
      <p class="muted small">«افتح» يعرض الملف في العرض المفرد الكامل مع بقاء المجموعة؛ ارجع بزر «عُد إلى المجموعة» أعلى الصفحة. أوراق المصنّف الواحد تظهر كعناصر مستقلة.</p></div>`;
  }
  function cardHTML(x){ const c = x.card; return `<div><p><b>${esc(x.path)}</b> ${gradePill(c.grade, c.overall)}${c.fallback ? ' <span class="muted small">تقدير مبسّط</span>' : ''}</p>
    ${c.strengths.length ? `<p class="small"><b>القوة:</b> ${c.strengths.map(s => esc(s.t)).join('؛ ')}</p>` : ''}${c.weaknesses.length ? `<p class="small"><b>الضعف:</b> ${c.weaknesses.map(s => esc(s.t)).join('؛ ')}</p>` : ''}${c.gaps.length ? `<p class="small"><b>الفجوات:</b> ${c.gaps.map(s => esc(s.t)).join('؛ ')}</p>` : ''}</div>`; }
  function vSummary(){
    if (!C) return empty(); const s = C.summary;
    const th = s.themes && (Array.isArray(s.themes) ? s.themes : s.themes.themes);
    return `<div class="sheet"><h2>الملخص الشامل</h2>${s.sentences.length ? `<ol class="clean">${s.sentences.map(x => `<li>${esc(x.text)} <span class="small muted">— ${pathCell(x.path)}</span></li>`).join('')}</ol>` : '<p class="muted">لا نص كافياً في المستندات لاستخلاص ملخص.</p>'}
      <p class="muted small">ملخص استخلاصي: جمل منقولة حرفياً من ${s.docs} مستند، رُتّبت بخوارزمية TextRank على <span class="num">${s.pool}</span> جملة مرشحة ثم نُوّعت بطريقة MMR لتقليل التكرار. لا يُعيد الصياغة ولا يضمن تغطية كل الأفكار.</p></div>
      <div class="grid2"><div class="sheet"><h3>الكلمات المفتاحية للمجموعة</h3>${s.keywords.length ? barList(s.keywords.slice(0, 15).map(k => [k.w, k.n]), s.keywords.reduce((a, k) => a + k.n, 0)) : '<p class="muted">—</p>'}<p class="muted small">مرتبة بالتكرار مضروباً في لوغاريتم عدد المستندات التي وردت فيها.</p></div>
      <div class="sheet"><h3>المصطلحات والجهات المتكررة</h3>${s.named.length ? `<ul class="clean">${s.named.map(x => `<li>${escA(x.t)} <span class="num">${x.n}</span> <span class="small muted">في ${x.files.length} ملف</span></li>`).join('')}</ul>` : '<p class="muted">لم يتكرر مصطلح مسمّى.</p>'}<p class="muted small">بالأنماط: كلمات لاتينية تبدأ بحرف كبير، وعبارات تبدأ بـ«وزارة، هيئة، شركة، نظام…». لا يرصد أسماء الأشخاص.</p></div></div>
      ${th && th.length ? `<div class="sheet"><h3>المواضيع</h3><ul class="clean">${th.slice(0, 12).map(t => `<li><b>${esc(t.name || t.label || '')}</b> ${esc([].concat(t.keywords || t.kw || []).slice(0, 8).join('، '))}${t.n != null || t.count != null ? ` <span class="num">${num(t.n != null ? t.n : t.count)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
      <div class="sheet"><h3>الخط الزمني للتواريخ الواردة</h3>${s.timeline.length ? `<div class="scroll"><table><thead><tr><th>التاريخ</th><th>السياق</th><th>الملف</th></tr></thead><tbody>${s.timeline.slice(0, 60).map(d => `<tr><td class="num" style="white-space:nowrap">${esc(d.raw)}</td><td class="small">${esc(d.ctx)}</td><td class="small">${pathCell(d.path)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لم ترد تواريخ بصيغة معروفة.</p>'}<p class="muted small">التواريخ الهجرية تُعرض كما وردت دون تحويل وتأتي في آخر القائمة.</p></div>
      <div class="sheet"><h3>ملخص كل مجلد</h3>${s.folders.length ? s.folders.map(f => `<div><b>${pathCell(f.folder)}</b> <span class="small muted">${f.files} مستند</span><ul class="clean">${f.top.map(x => `<li class="small">${esc(x.text)}</li>`).join('')}</ul></div>`).join('') : '<p class="muted">—</p>'}</div>`;
  }
  function vFind(){
    if (!C) return empty();
    const st = groupStrengths(C.items), wk = groupIssues(C.items.map(x => ({ ...x, card: { weaknesses: x.card ? x.card.weaknesses : [] }, flags: [] }))), gp = groupIssues(C.items.map(x => ({ ...x, card: { gaps: x.card ? x.card.gaps : [] }, flags: [] })), C.gaps);
    const tbl = (arr, lab, pillf, key) => arr.length ? `<div class="scroll"><table><thead><tr><th>${lab}</th><th>النتيجة</th><th>الملفات</th></tr></thead><tbody>${arr.slice(0, 80).map(x => `<tr><td>${pillf(x[key])}</td><td><b>${escA(x.t)}</b>${x.e ? `<br><span class="small muted">${escA(x.e)}</span>` : ''}</td><td class="small"><span class="num">${x.files.length}</span>: ${fileList(x.files)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا شيء رُصد.</p>';
    return `<div class="sheet"><h2>نقاط القوة</h2>${tbl(st, 'الدرجة', degPill, 'degree')}<p class="muted small">الدرجة 1–5 (1 ضعيف جداً … 5 قوي جداً) متوسط درجات الملفات التي ظهرت فيها.</p></div>
      <div class="sheet"><h2>نقاط الضعف</h2>${tbl(wk, 'الشدة', sevPill, 'severity')}<p class="muted small">الشدة 1–5 (1 طفيف … 5 حرج) أعلى شدة رُصدت.</p></div>
      <div class="sheet"><h2>الفجوات والنواقص</h2>${tbl(gp, 'الشدة', sevPill, 'severity')}<p class="muted small">تشمل الملفات الفارغة والمصوّرة وغير المقروءة، وغياب التاريخ أو الجهة المالكة أو رقم الإصدار في المستندات الطويلة (150 كلمة فأكثر)، والأقسام الموجودة في 60% فأكثر من المستندات المتشابهة (المجلد والنوع نفسهما، 3 مستندات فأكثر) والناقصة في غيرها. البحث بالأنماط قد يفوته ما كُتب بصيغة غير معتادة.</p></div>`;
  }
  function vCompliance(){
    if (!C) return empty(); const g = groupCompliance(C.items);
    const st = s => ({ pass: '<span class="pill ok">مستوفى</span>', warn: '<span class="pill warn">يحتاج مراجعة</span>', fail: '<span class="pill bad">غير مستوفى</span>' }[s] || '');
    return `<div class="sheet"><h2>الامتثال عبر كل الملفات</h2>${g.length ? `<div class="scroll"><table><thead><tr><th>المعيار</th><th class="n">مستوفى</th><th class="n">مراجعة</th><th class="n">غير مستوفى</th><th class="n">لا ينطبق</th></tr></thead><tbody>${g.map(s => `<tr><td>${esc(s.standard)}</td><td class="n num">${s.pass}</td><td class="n num">${s.warn}</td><td class="n num">${s.fail}</td><td class="n num">${s.na}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا فحوص امتثال في البطاقات.</p>'}
      <p class="muted small">فحوص آلية مؤشرة فقط، وليست شهادة امتثال ولا رأياً قانونياً.</p></div>
      ${g.map(s => `<div class="sheet"><h3>${esc(s.standard)}</h3><div class="scroll"><table><thead><tr><th>البند</th><th class="n">✓</th><th class="n">!</th><th class="n">✗</th><th>الملفات غير المستوفية</th></tr></thead><tbody>${s.rows.slice(0, 60).map(r => `<tr><td>${r.clause ? `<span class="small muted">${esc(r.clause)}</span> ` : ''}${escA(r.t)}</td><td class="n num">${r.pass}</td><td class="n num">${r.warn}</td><td class="n num">${r.fail}</td><td class="small">${r.failing.length ? r.failing.slice(0, 5).map(x => st(x.status) + ' ' + pathCell(x.path)).join('<br>') + (r.failing.length > 5 ? `<br><span class="muted">و${r.failing.length - 5} غيرها</span>` : '') : '—'}</td></tr>`).join('')}</tbody></table></div></div>`).join('')}`;
  }
  function vDup(){
    if (!C) return empty(); const d = C.dup, fl = [];
    C.items.forEach(x => (x.flags || []).forEach(f => fl.push({ ...f, path: x.path }))); d.flags.forEach(f => fl.push({ ...f, path: 'المجموعة' }));
    fl.sort((a, b) => (b.severity || 0) - (a.severity || 0));
    const catAr = { fabrication: 'اختلاق', tampering: 'عبث', duplication: 'تكرار', 'hidden-content': 'محتوى مخفي', inconsistency: 'تناقض', security: 'أمن' };
    return `<div class="sheet"><h2>التطابق التام (بصمة SHA-256)</h2>${d.exact.length ? `<ul class="clean">${d.exact.map(g => `<li><span class="num">${g.length}</span> نسخ: ${g.map(x => pathCell(x.path)).join(' = ')} <span class="small muted num" dir="ltr">${esc(g[0].hash.slice(0, 12))}…</span></li>`).join('')}</ul>` : '<p class="muted">لا ملفات متطابقة بايتاً ببايت.</p>'}<p class="muted small">حُسبت البصمة لـ<span class="num">${d.hashed}</span> ملف (تُتخطّى الملفات الأكبر من 300 م.ب).</p></div>
      <div class="sheet"><h2>شبه التطابق</h2>${d.near.length ? `<div class="scroll"><table><thead><tr><th>الملف الأول</th><th>الملف الثاني</th><th class="n">التشابه</th></tr></thead><tbody>${d.near.slice(0, 100).map(p => `<tr><td>${pathCell(p.a)}</td><td>${pathCell(p.b)}${p.note ? `<br><span class="small muted">${escA(p.note)}</span>` : ''}</td><td class="n num">${pc(p.j, 0)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا ملفات شبه متطابقة.</p>'}<p class="muted small">تشابه جاكارد على مقاطع من خمس كلمات متتالية؛ 50% فأكثر يُعد شبه تطابق. لا يكشف إعادة الصياغة ولا الترجمة.</p></div>
      <div class="sheet"><h2>مقاطع منسوخة بين الملفات</h2>${d.passages.length ? `<div class="scroll"><table><thead><tr><th>الملفان</th><th class="n">مقاطع مشتركة</th><th>أطول مقطع مشترك (بعد التطبيع)</th></tr></thead><tbody>${d.passages.map(p => `<tr><td class="small">${pathCell(p.a)}<br>${pathCell(p.b)}</td><td class="n num">${p.shared}</td><td class="small">${esc(p.excerpt)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا مقاطع مشتركة طويلة (8 مقاطع من خمس كلمات فأكثر).</p>'}<p class="muted small">المقاطع الشائعة في أكثر من 50 ملفاً تُعد صيغاً متكررة وتُستبعد. ${d.engine === 'integrity' ? 'أُضيفت مؤشرات وحدة النزاهة على مستوى المجموعة.' : 'وحدة النزاهة على مستوى المجموعة غير متاحة؛ استُخدم الفحص الداخلي.'}</p></div>
      <div class="sheet"><h2>مؤشرات التلاعب والنزاهة</h2>${fl.length ? `<div class="scroll"><table><thead><tr><th>الشدة</th><th>الفئة</th><th>المؤشر</th><th>الملف</th></tr></thead><tbody>${fl.slice(0, 150).map(x => `<tr><td>${sevPill(clamp(+x.severity || 1, 1, 5))}</td><td class="small">${esc(catAr[x.category] || x.category || '—')}</td><td><b>${escA(x.t)}</b>${x.e ? `<br><span class="small muted">${escA(x.e)}</span>` : ''}</td><td class="small">${pathCell(x.path)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${api('integrity') ? 'لم تُرصد مؤشرات تلاعب.' : 'وحدة فحص النزاهة غير متاحة في هذه النسخة.'}</p>`}<p class="muted small">المؤشرات قرائن تستدعي المراجعة، وليست إثباتاً للتلاعب.</p></div>`;
  }
  function reportHTML(){
    const a = C.agg, s = C.summary, iss = groupIssues(C.items, C.gaps).slice(0, 15), st = groupStrengths(C.items).slice(0, 10), cg = groupCompliance(C.items);
    return `<section><p class="muted small">تقرير تحليل مجموعة ملفات · ${esc(C.at)}${C.sample ? ' · ملفات تجريبية' : ''}</p><h1>تقرير المجموعة</h1>
      <p>${a.n} ملف (${a.by.doc + a.by.html} مستند، ${a.by.table} جدول، ${a.by.image} صورة، ${a.by.skipped} متخطّى) · ${a.pages} صفحة · ${a.words} كلمة · ${a.rows} صف. الدرجة الكلية <b>${num(a.overall)}</b> من 100 (${a.grade ? a.grade + ' · ' + GRADE_AR[a.grade] : '—'}).</p>${C.notes.map(n => `<p>${esc(n)}</p>`).join('')}</section>
      <section><h2>الملخص</h2>${s.sentences.length ? `<ol>${s.sentences.map(x => `<li>${esc(x.text)} <span class="small muted">— ${esc(x.path)}</span></li>`).join('')}</ol>` : '<p>لا نص كافٍ.</p>'}</section>
      <section><h2>نقاط القوة</h2>${st.length ? `<ul>${st.map(x => `<li>${escA(x.t)} — ${DEG[x.degree]} (${x.degree}/5) · ${x.files.length} ملف</li>`).join('')}</ul>` : '<p>—</p>'}</section>
      <section><h2>المشكلات والفجوات</h2>${iss.length ? `<ul>${iss.map(x => `<li>${escA(x.t)} — ${SEV[x.severity]} (${x.severity}/5) · ${x.files.slice(0, 5).map(esc).join('، ')}${x.files.length > 5 ? ` و${x.files.length - 5} غيرها` : ''}</li>`).join('')}</ul>` : '<p>—</p>'}</section>
      <section><h2>الامتثال</h2>${cg.length ? `<table><thead><tr><th>المعيار</th><th>مستوفى</th><th>مراجعة</th><th>غير مستوفى</th></tr></thead><tbody>${cg.map(x => `<tr><td>${esc(x.standard)}</td><td>${x.pass}</td><td>${x.warn}</td><td>${x.fail}</td></tr>`).join('')}</tbody></table>` : '<p>—</p>'}</section>
      <section><h2>التكرار</h2><p>${C.dup.exact.length} مجموعة نسخ متطابقة، ${C.dup.near.length} زوج شبه متطابق، ${C.dup.passages.length} زوج يشترك في مقاطع.</p></section>
      <section><h2>الملفات</h2><table><thead><tr><th>المسار</th><th>النوع</th><th>الدرجة</th></tr></thead><tbody>${C.items.slice(0, 1000).map(x => `<tr><td>${esc(x.path)}</td><td>${TYPE_AR[x.type]}</td><td>${x.card && x.card.grade ? esc(x.card.grade) + ' ' + num(x.card.overall) : esc(x.reason || '—')}</td></tr>`).join('')}</tbody></table>${C.items.length > 1000 ? `<p>يعرض التقرير أول 1000 ملف؛ القائمة الكاملة في ملف CSV.</p>` : ''}</section>
      <section><h2>حدود التحليل</h2><ul><li>الدرجات تقيس خصائص قابلة للعدّ ولا تحكم على صحة المضمون، وليست شهادة امتثال.</li><li>الملخص استخلاصي من جمل الملفات نفسها.</li><li>كشف التكرار لا يرصد إعادة الصياغة.</li><li>الصور لا يُقرأ نصها إلا بعد تشغيل التعرّف الضوئي يدوياً.</li></ul></section>`;
  }
  function vReport(){
    if (!C) return empty();
    return `<div class="sheet noprint"><div class="row"><button type="button" class="primary" id="corpus-print">اطبع</button><button type="button" id="corpus-dl-html">نزّل التقرير HTML</button><button type="button" id="corpus-dl-json">نزّل النتائج JSON</button><button type="button" id="corpus-dl-csv">نزّل جدول الملفات CSV</button></div><p class="muted small">التنزيلات تُنشأ على جهازك. JSON يحوي البطاقات والمؤشرات دون محتوى الملفات.</p></div><div class="paper" id="corpus-paper">${reportHTML()}</div>`;
  }
  const cell = v => { v = String(v ?? ''); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  function download(kind){
    if (kind === 'html') return saveFile('mostabeen-corpus-report.html', '<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تقرير المجموعة</title><style>' + ((document.getElementById('app-style') || {}).textContent || '') + '</style></head><body><div class="wrap" dir="rtl"><div class="paper">' + reportHTML() + '</div></div></body></html>', 'text/html');
    if (kind === 'json'){
      // Arabic keys throughout this module's own structure; cards and flags from the scoring and integrity modules keep their contract keys.
      const a = C.agg, tot = { 'عدد_الملفات': a.n, 'المحلَّلة': a.analysed, 'حسب_النوع': Object.fromEntries(Object.entries(a.by).map(([k, v]) => [TYPE_AR[k] || k, v])), 'الصفحات': a.pages, 'الكلمات': a.words, 'الصفوف': a.rows, 'الصور': a.images, 'الحجم_بالبايت': a.bytes,
        'المتوسط_البسيط': a.overall, 'التقدير': a.grade, 'الدرجة_الكلية': C.card && C.card.overall != null ? C.card.overall : a.overall, 'الأقوى': a.strongest.map(x => x.path), 'الأضعف': a.weakest.map(x => x.path),
        'المجلدات': a.folders.map(f => ({ 'المسار': f.path, 'العمق': f.depth, 'عدد_الملفات': f.n, 'المتوسط': f.overall, 'التقدير': f.grade })) };
      const j = { 'الصيغة': 'mostabeen-corpus', 'الإصدار': 2, 'التاريخ': C.at, 'ملفات_تجريبية': !!C.sample, 'تنبيهات': C.notes, 'المجاميع': tot, 'بطاقة_المجموعة': C.card || null,
        'الملخص': C.summary, 'الفجوات': C.gaps, 'التكرار': { 'نسخ_متطابقة': C.dup.exact.map(g => g.map(x => ({ 'المسار': x.path, 'البصمة_SHA256': x.hash }))), 'شبه_متطابقة': C.dup.near.map(p => ({ 'الأول': p.a, 'الثاني': p.b, 'التشابه': p.j, 'ملاحظة': p.note || '' })), 'مقاطع_مشتركة': C.dup.passages.map(p => ({ 'الأول': p.a, 'الثاني': p.b, 'عدد_المقاطع': p.shared, 'المقطع': p.excerpt })), 'مؤشرات': C.dup.flags },
        'الملفات': C.items.map(x => ({ 'المسار': x.path, 'النوع': TYPE_AR[x.type] || x.type, 'الحجم_بالبايت': x.size, 'البصمة_SHA256': x.hash, 'الحالة': STATUS_AR[x.status] || x.status, 'السبب': x.reason, 'الإحصاءات': x.stats, 'ملاحظات': x.notes, 'البطاقة': x.card, 'المؤشرات': x.flags, 'الفحوص': x.checks })) };
      return saveFile('mostabeen-corpus.json', JSON.stringify(j, null, 2), 'application/json'); }
    const rows = [['المسار', 'النوع', 'الحجم (بايت)', 'التقدير', 'الدرجة', 'أبرز مشكلة', 'الشدة', 'الحالة', 'البصمة (SHA-256)']].concat(C.items.map(x => { const t = topIssue(x); return [x.path, TYPE_AR[x.type], x.size, x.card && x.card.grade || '', x.card && x.card.overall != null ? x.card.overall.toFixed(1) : '', t ? t.t : '', t ? t.severity : '', x.reason || STATUS_AR[x.status] || x.status, x.hash || '']; }));
    saveFile('mostabeen-corpus-files.csv', '﻿' + rows.map(r => r.map(cell).join(',')).join('\n'), 'text/csv');
  }

  /* ================= registration ================= */
  const TABS6 = [['cover', 'نظرة عامة', vCover, 'cover'], ['files', 'الملفات', vFiles, 'cover'], ['csummary', 'الملخص الشامل', vSummary, 'files'], ['cfind', 'النتائج والدرجات', vFind, 'csummary'], ['ccompliance', 'الامتثال', vCompliance, 'cfind'], ['cdup', 'التكرار والتلاعب', vDup, 'ccompliance'], ['creport', 'التقرير', vReport, 'cdup']];
  const tail = { cover: 'كل ملف يُحلَّل بمفرده ثم تُجمع النتائج؛ الدرجات مؤشرات آلية لا حكم على المضمون.', files: 'الفرز والتصفية على ما حُلّل فقط؛ الملفات المتخطاة تذكر سبب تخطيها.', csummary: 'يفترض أن الجمل الأكثر ارتباطاً بغيرها هي الأهم؛ لا يفهم المعنى ولا يعيد الصياغة.', cfind: 'يجمع ما رصدته بطاقات الملفات بحسب النص؛ لا يتحقق من صحة المحتوى.', ccompliance: 'يجمع فحوص الامتثال الآلية لكل ملف؛ البنود التي تحتاج حكماً بشرياً لا تُستوفى آلياً.', cdup: 'يقارن النصوص الحرفية بعد التطبيع؛ لا يكشف الترجمة أو إعادة الصياغة.', creport: 'التقرير لقطة لما حُلّل الآن؛ أعد تنزيله بعد أي تغيير.' };
  TABS6.forEach(([id, label, fn, after], i) => addModule({
    id, label, mode: 'corpus', after: i ? after : undefined,
    render(){ updateStrip(); return fn() + `<p class="muted small">${tail[id]}</p>`; },
    ...(i === 0 ? {
      click(t){
        const id2 = t.id || '';
        if (id2 === 'corpus-cancel'){ if (job){ job.cancel = true; toast('سيتوقف التحليل بعد الملف الحالي'); } return true; }
        if (id2 === 'corpus-sample' || id2 === 'corpus-sample-strip' || id2 === 'btnSampleCorpus'){ sample(); return true; }
        if (id2 === 'corpus-back'){ back(); return true; }
        if (id2 === 'corpus-ocr'){ ocrAll(); return true; }
        if (id2 === 'corpus-more'){ ui.limit += 200; refresh('files'); return true; }
        if (t.dataset.corpusSort){ const k = t.dataset.corpusSort; ui.dir = ui.sort === k ? -ui.dir : 1; ui.sort = k; refresh('files'); const b = document.getElementById(id2); if (b) b.focus(); return true; }
        if (t.dataset.corpusOpen != null && C){ const it = C.items[+t.dataset.corpusOpen]; if (it) openItem(it); return true; }
        if (id2 === 'corpus-print'){ window.print(); return true; }
        if (id2 === 'corpus-dl-html'){ download('html'); return true; }
        if (id2 === 'corpus-dl-json'){ download('json'); return true; }
        if (id2 === 'corpus-dl-csv'){ download('csv'); return true; }
        return false;
      },
      change(t){
        if (t.id === 'corpus-q'){ ui.q = t.value; ui.limit = 200; refresh('files'); const e = document.getElementById('corpus-q'); if (e){ e.focus(); e.setSelectionRange(e.value.length, e.value.length); } return true; }
        if (t.id === 'corpus-type'){ ui.type = t.value; ui.limit = 200; refresh('files'); return true; }
        return false;
      },
      onAnalyze(){ if (drill && C && (S.name === drill.name || (drill.book && S.book && S.book.name === drill.book))) S.corpus = C; else drill = null; updateStrip(); },
      onAnalyzeDoc(){ if (drill && drill.doc && C) S.corpus = C; else { drill = null; S.corpus = null; } updateStrip(); },
    } : {})
  }));
  MB.api.corpus = { load, loadItems, sample, current: () => C ? { items: C.items, cards: C.cards || [], summary: C.summary, sample: !!C.sample, dup: C.dup } : null };
})();
