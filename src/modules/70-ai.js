// الذكاء الاصطناعي المحلي: نماذج ONNX تعمل في المتصفح عبر transformers.js و onnxruntime-web (WebGPU إن توفّر، وإلا WASM بخيط واحد).
// NER متعدد اللغات، تضمينات جمل، مصنِّف مشاعر، ونموذج لغوي صغير (Qwen2.5) للتلخيص والإجابة وإعادة الصياغة.
// لا يُرسل أي نص إلى أي جهة: النماذج تُقرأ من مجلد محلي أو من مخزن المتصفح، والتنزيل من Hugging Face لا يحدث إلا بضغطة صريحة.
(function(){
  const LBL = 'مولَّد بنموذج لغوي محلي — راجعه';
  const REFUSAL = 'لا توجد إجابة في المستندات';

  /* ================= catalogue (shared with tools/build-model-pack.js) ================= */
  const BASE = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json'];
  const CATALOG = {
    ner: { id: 'Xenova/bert-base-multilingual-cased-ner-hrl', task: 'token-classification', dtype: 'q8', files: [...BASE, 'onnx/model_quantized.onnx'], licence: 'AFL-3.0 (Davlan/bert-base-multilingual-cased-ner-hrl)', ar: 'نموذج كشف الأسماء والجهات والأماكن (bert متعدد اللغات)' },
    embed: { id: 'Xenova/multilingual-e5-small', task: 'feature-extraction', dtype: 'q8', files: [...BASE, 'onnx/model_quantized.onnx'], licence: 'MIT (intfloat/multilingual-e5-small)', ar: 'نموذج تضمين الجمل للبحث الدلالي والتشابه (e5 متعدد اللغات)' },
    sentiment: { id: 'onnx-community/twitter-xlm-roberta-base-sentiment-ONNX', task: 'text-classification', dtype: 'q8', files: [...BASE, 'onnx/model_quantized.onnx'], licence: 'cardiffnlp/twitter-xlm-roberta-base-sentiment (no licence stated on the model card; XLM-R base is MIT)', ar: 'مصنِّف المشاعر (XLM-R متعدد اللغات، مدرَّب على تغريدات عربية وغيرها)' },
    llmLight: { id: 'onnx-community/gemma-3-1b-it-ONNX', task: 'text-generation', dtype: 'int8', ext: false, rep: 1.1, files: [...BASE, 'generation_config.json', 'onnx/model_int8.onnx'], licence: 'Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms (google/gemma-3-1b-it)', ar: 'النموذج اللغوي الخفيف (Gemma 3، مليار معامل)' },
    llmFull: { id: 'onnx-community/Qwen2.5-1.5B-Instruct', task: 'text-generation', gpuOnly: true, dtype: 'q4f16', files: [...BASE, 'generation_config.json', 'onnx/model_q4f16.onnx'], licence: 'Apache-2.0 (Qwen/Qwen2.5-1.5B-Instruct)', ar: 'النموذج اللغوي الكامل (Qwen2.5، 1.5 مليار معامل)' },
  };
  // Measured download sizes in bytes (Hugging Face, 2026-12). Used for the UI before anything is downloaded.
  const SIZES = { ner: 181416484, embed: 135392183, sentiment: 296371093, llmLight: 879782400, llmFull: 1228920126 };
  // Packs: GitHub release assets must stay under 2 GB each, so the 1.5B model travels in its own pack.
  const PACKS = { light: ['ner', 'embed', 'sentiment', 'llmLight'], full: ['llmFull'] };
  const PACK_ROOT = 'ai-models';

  /* ================= pure helpers (exported for tests) ================= */
  function packFiles(kinds){ return kinds.flatMap(k => CATALOG[k].files.map(f => ({ kind: k, model: CATALOG[k].id, file: f, path: `${PACK_ROOT}/${CATALOG[k].id}/${f}` }))); }
  function packIndex(kinds, sizes, tier){
    const models = {}; kinds.forEach(k => { const c = CATALOG[k]; models[k] = { id: c.id, dtype: c.dtype, files: Object.fromEntries(c.files.map(f => [f, (sizes && sizes[c.id + '/' + f]) || 0])) }; });
    return { format: 'mostabeen-ai-pack/1', tier, models };
  }
  const MODEL_IDS = () => Object.values(CATALOG).map(c => c.id);
  // Any URL or path transformers.js asks for -> "owner/name/file" (or null).
  function cacheKey(u){
    let s = String(u && u.url != null ? u.url : u || '');
    try { s = decodeURIComponent(s); } catch (e) {}
    s = s.replace(/[?#].*$/, '').replace(/\\/g, '/');
    let m = s.match(/^https?:\/\/[^/]+\/(?:api\/models\/)?([^/]+\/[^/]+)\/resolve\/[^/]+\/(.+)$/);
    if (m) return m[1] + '/' + m[2];
    s = '/' + s.replace(/^[a-z]+:\/\/[^/]*\//i, '').replace(/^\/+/, '');
    for (const id of MODEL_IDS()) { const i = s.indexOf('/' + id + '/'); if (i >= 0) return id + '/' + s.slice(i + id.length + 2); }
    m = s.match(/\/(?:models|ai-models)\/([^/]+\/[^/]+)\/(.+)$/);
    return m ? m[1] + '/' + m[2] : null;
  }
  // Path of a file inside a picked folder (webkitRelativePath) -> cache key, or null for files that are not model files.
  function folderKey(rel){ const k = cacheKey(String(rel || '')); return k && MODEL_IDS().some(id => k.startsWith(id + '/')) ? k : null; }
  // A Web-Cache-like object over a lookup function (key -> Blob|File|null) and an optional store.
  function makeCache(lookup, store){
    return {
      async match(req){ const k = cacheKey(req); if (!k) return undefined; const b = await lookup(k); if (!b) return undefined;
        return new Response(b, { status: 200, headers: { 'content-length': String(b.size != null ? b.size : b.byteLength || 0) } }); },
      async put(req, resp){ const k = cacheKey(req); if (!k || !store) return; await store(k, await resp.blob()); },
      async delete(){ return false; }
    };
  }
  const SPLIT = /(?<=[.!?؟؛\n])\s+|\n+/;
  // Splits text into passages of at most `max` characters on sentence boundaries; keeps character offsets.
  function chunkText(text, max = 600, overlap = 0){
    text = String(text || ''); const out = []; if (!text.trim()) return out;
    const sents = []; let re = /[^.!?؟؛\n]+[.!?؟؛]*\s*|\n+/g, m;
    while ((m = re.exec(text))) { if (m[0].trim()) sents.push({ s: m.index, e: m.index + m[0].replace(/\s+$/, '').length }); }
    let cur = null;
    const flush = () => { if (cur){ out.push({ id: 'P' + (out.length + 1), start: cur.s, end: cur.e, text: text.slice(cur.s, cur.e) }); cur = null; } };
    for (const x of sents) {
      if (x.e - x.s > max) { flush(); for (let a = x.s; a < x.e; a += max - overlap) { let b = Math.min(x.e, a + max); if (b < x.e) { const sp = text.lastIndexOf(' ', b); if (sp > a + max / 2) b = sp; } out.push({ id: 'P' + (out.length + 1), start: a, end: b, text: text.slice(a, b) }); if (b >= x.e) break; a = b - (max - overlap); } continue; }
      if (cur && x.e - cur.s > max) flush();
      if (!cur) cur = { s: x.s, e: x.e }; else cur.e = x.e;
    }
    flush(); return out;
  }
  // Document blocks -> passages with page numbers (headings are kept as context at the start of the next passage).
  function passagesFromBlocks(blocks, source, max = 700, prefix = 'P', start = 1){
    const out = []; let buf = '', page = null, n = start;
    const push = () => { const t = buf.trim(); if (t) out.push({ id: prefix + (n++), text: t, source, page }); buf = ''; page = null; };
    for (const b of blocks || []) {
      const t = String(b.text || '').trim(); if (!t) continue;
      if (t.length > max) { push(); chunkText(t, max).forEach(c => out.push({ id: prefix + (n++), text: c.text, source, page: b.page || null })); continue; }
      if (buf && buf.length + t.length + 1 > max) push();
      if (page == null) page = b.page || null; buf += (buf ? '\n' : '') + t;
    }
    push(); return out;
  }
  const DIAC = /[ً-ٰٟـ]/g;
  const TYPE = { PER: 'PER', PERS: 'PER', PERSON: 'PER', ORG: 'ORG', ORGANIZATION: 'ORG', LOC: 'LOC', LOCATION: 'LOC', GPE: 'LOC', DATE: 'MISC', MISC: 'MISC' };
  function findLoose(text, w, from){
    let i = text.indexOf(w, from); if (i >= 0) return [i, i + w.length];
    const pat = [...w.replace(DIAC, '')].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\u064B-\\u065F\\u0670\\u0640]*');
    if (!pat) return null; const re = new RegExp(pat, 'gu'); re.lastIndex = from; const m = re.exec(text); return m ? [m.index, m.index + m[0].length] : null;
  }
  // Token-level NER output (B-/I- tags, ## word pieces) -> entity spans with offsets in `text`.
  function groupEntities(tokens, text, offset = 0){
    const ents = []; let cur = null, cursor = 0;
    const close = () => { if (!cur) return; const words = cur.words; let s = -1, e = -1, c = cursor;
      for (const w of words) { const r = findLoose(text, w, c); if (!r) { s = -1; break; } if (s < 0) s = r[0]; e = r[1]; c = r[1]; }
      if (s >= 0) { cursor = e; ents.push({ type: TYPE[cur.type] || 'MISC', text: text.slice(s, e), start: s + offset, end: e + offset, score: cur.score / cur.n }); }
      cur = null; };
    for (const t of tokens || []) {
      const tag = String(t.entity || t.entity_group || 'O'); if (tag === 'O') { close(); continue; }
      const [bi, ty0] = tag.includes('-') ? tag.split('-') : ['B', tag], ty = ty0.toUpperCase(), piece = String(t.word || ''), cont = piece.startsWith('##');
      const adj = cur && t.index != null && cur.last != null && t.index === cur.last + 1;
      if (cur && (cont ? adj : (bi === 'I' && ty === cur.type && (adj || cur.last == null)))) {
        if (cont) cur.words[cur.words.length - 1] += piece.slice(2); else cur.words.push(piece);
        cur.score += t.score || 0; cur.n++; cur.last = t.index; if (cont) continue; else continue;
      }
      if (cont && !cur) continue;
      close(); cur = { type: ty, words: [piece], score: t.score || 0, n: 1, last: t.index };
    }
    close(); return ents;
  }
  function dedupeEntities(ents){ const seen = new Set(); return ents.filter(e => { const k = e.start + ':' + e.end; if (seen.has(k)) return false; seen.add(k); return true; }); }
  const MASK = { PER: '[اسم]', ORG: '[جهة]', LOC: '[مكان]', MISC: '[تاريخ/أخرى]' };
  // Replace entity spans (of the given types) with placeholders; spans must carry offsets into `text`.
  function maskText(text, ents, types = ['PER', 'ORG']){
    const use = (ents || []).filter(e => types.includes(e.type) && e.start >= 0 && e.end > e.start).sort((a, b) => a.start - b.start);
    let out = '', at = 0; for (const e of use) { if (e.start < at) continue; out += text.slice(at, e.start) + MASK[e.type]; at = e.end; }
    return out + text.slice(at);
  }
  // A name shown on screen while masked: first letter + dots (no lengths revealed).
  const maskName = s => { const t = String(s || '').trim(); return t ? [...t][0] + '•••' : ''; };
  // Groups entity mentions by normalised text, with counts and locations.
  function tallyEntities(list){
    const m = new Map();
    for (const e of list) { const k = e.type + '|' + String(e.text).replace(DIAC, '').replace(/\s+/g, ' ').trim(); if (!m.has(k)) m.set(k, { type: e.type, text: e.text, count: 0, where: [] }); const x = m.get(k); x.count++; if (x.where.length < 6 && e.where && !x.where.includes(e.where)) x.where.push(e.where); }
    return [...m.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const cosine = (a, b) => { const d = Math.sqrt(dot(a, a) * dot(b, b)); return d ? dot(a, b) / d : 0; };
  // Top-k passages by cosine similarity to the query vector.
  function retrieve(q, vecs, k = 4, minSim = -1){ return vecs.map((v, i) => ({ i, score: cosine(q, v) })).filter(x => x.score >= minSim).sort((a, b) => b.score - a.score).slice(0, k); }
  // Pairs above a threshold. With B: every A×B pair; without: i<j within A. `group` (optional) excludes pairs of the same group.
  function similarPairs(A, B, threshold = 0.9, group){
    const out = [], same = !B; B = B || A;
    for (let i = 0; i < A.length; i++) for (let j = same ? i + 1 : 0; j < B.length; j++) {
      if (group && group[i] === (same ? group[j] : null)) continue;
      const s = cosine(A[i], B[j]); if (s >= threshold) out.push({ i, j, score: s });
    }
    return out.sort((a, b) => b.score - a.score);
  }
  // [P3], [P3, P7], (P3) → ids that exist in `valid`.
  function parseCitations(text, valid){
    const ok = new Set(valid || []), found = []; const re = /[\[(（【]\s*((?:[A-Za-z]+\d+[\s,،;؛و]*)+)[\])）】]/g; let m;
    while ((m = re.exec(String(text || '')))) for (const id of m[1].match(/[A-Za-z]+\d+/g) || []) { const u = id.toUpperCase(); if ((!valid || ok.has(u)) && !found.includes(u)) found.push(u); }
    return found;
  }
  const stripCites = t => String(t || '').replace(/[\[(（【]\s*(?:[A-Za-z]+\d+[\s,،;؛و]*)+[\])）】]/g, '').replace(/\s+([.،؛])/g, '$1').trim();
  // Bullet list of the LLM -> [{text, cites, supported}]
  function parseBullets(out, valid){
    return String(out || '').split(/\n+/).map(l => l.replace(/\*\*/g, '').replace(/^\s*(?:[-*•·]|\d+[.)-])\s*/, '').replace(/^(?:ال)?نقطة\s*\d*\s*:\s*/, '').trim()).filter(l => l.length > 3 && !/[:：]$/.test(l))
      .map(l => { const cites = parseCitations(l, valid); return { text: stripCites(l), cites, supported: cites.length > 0 }; }).filter(b => b.text);
  }
  // A bullet the model left without a citation gets the passage that shares most of its words (>= min), marked as automatic.
  function autoCite(b, passages, min = 0.5){
    if (b.cites.length) return b; let best = null, sc = 0;
    for (const p of passages) { const o = overlap(b.text, [p.text]); if (o > sc) { sc = o; best = p; } }
    return best && sc >= min ? { ...b, cites: [best.id], supported: true, auto: true } : b;
  }
  const CW = s => new Set(String(s || '').replace(DIAC, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  // Share of the answer's content words that appear in the cited passages (a crude check that the answer is grounded).
  function overlap(answer, passages){ const a = CW(answer), p = new Set(); passages.forEach(x => CW(x).forEach(w => p.add(w))); if (!a.size) return 0; let k = 0; a.forEach(w => { if (p.has(w) || [...p].some(q => q.length > 3 && (q.includes(w) || w.includes(q)))) k++; }); return k / a.size; }
  function askPrompt(question, passages){
    return [{ role: 'system', content: `أنت مساعد يجيب بالعربية الفصحى من النصوص المعطاة فقط. اذكر بعد كل معلومة رقم المقطع الذي أخذتها منه بين قوسين مربعين مثل [${passages[0] ? passages[0].id : 'P1'}]. لا تضف معلومات من خارج النصوص. إن لم تكن الإجابة موجودة في النصوص فاكتب فقط: ${REFUSAL}.` },
      { role: 'user', content: 'النصوص:\n' + passages.map(p => `[${p.id}] ${p.text}`).join('\n') + `\n\nالسؤال: ${question}\nالإجابة المختصرة مع أرقام المقاطع:` }];
  }
  function summaryPrompt(passages, maxWords = 120, lang = 'ar'){
    const ar = lang !== 'en';
    return [{ role: 'system', content: ar ? `أنت تلخّص نصوصاً بالعربية الفصحى في نقاط قصيرة. كل نقطة سطر يبدأ بشرطة وينتهي برقم المقطع الذي تستند إليه بين قوسين مربعين مثل [${passages[0] ? passages[0].id : 'P1'}]. لا تضف شيئاً غير موجود في النصوص. لا تتجاوز ${maxWords} كلمة.` : `Summarise the passages in short bullet points. Each bullet ends with the passage id in square brackets, e.g. [P1]. Use only the passages. At most ${maxWords} words.` },
      { role: 'user', content: (ar ? 'النصوص:\n' : 'Passages:\n') + passages.map(p => `[${p.id}] ${p.text}`).join('\n') + (ar ? '\n\nالملخص في نقاط:' : '\n\nSummary:') }];
  }
  // Pick passages for a summary within a character budget: most central first (to the centroid), then restored to document order.
  function pickCentral(vecs, budgetIdx, lens, budget){
    if (!vecs.length) return [];
    const dim = vecs[0].length, c = new Float64Array(dim); vecs.forEach(v => { for (let i = 0; i < dim; i++) c[i] += v[i]; });
    const ord = vecs.map((v, i) => ({ i, s: cosine(v, c) })).sort((a, b) => b.s - a.s); const pick = []; let used = 0;
    for (const o of ord) { if (used + lens[o.i] > budget && pick.length) continue; pick.push(o.i); used += lens[o.i]; if (used >= budget) break; }
    return pick.sort((a, b) => a - b);
  }
  const SENT_MAP = { positive: 'pos', negative: 'neg', neutral: 'neu', 'إيجابي': 'pos', 'سلبي': 'neg', 'محايد': 'neu', 'مختلط': 'mix' };
  // Generated text without Qwen3 'thinking' blocks.
  const cleanGen = s => String(s || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  const sentLabel = (l, c) => { const k = String(l || '').toLowerCase(); const m = c && c.labelMap ? c.labelMap[k] : null; return m || SENT_MAP[k] || ({ label_0: 'neg', label_1: 'neu', label_2: 'pos' })[k] || k; };
  function llmLabel(out){ const s = String(out || ''); for (const k of ['مختلط', 'إيجابي', 'سلبي', 'محايد', 'positive', 'negative', 'neutral']) if (s.includes(k)) return SENT_MAP[k]; if (/ايجابي/.test(s)) return 'pos'; return null; }
  // Agreement between two label vectors (nulls dropped): proportion and Cohen's kappa.
  function agreement(a, b){
    const pairs = a.map((x, i) => [x, b[i]]).filter(p => p[0] != null && p[1] != null), n = pairs.length; if (!n) return { n: 0, agree: null, kappa: null, table: {} };
    const labs = [...new Set(pairs.flat())].sort(), table = {}; labs.forEach(r => { table[r] = {}; labs.forEach(c => table[r][c] = 0); });
    let ag = 0; pairs.forEach(([x, y]) => { table[x][y]++; if (x === y) ag++; });
    const po = ag / n; let pe = 0; labs.forEach(l => { const ra = pairs.filter(p => p[0] === l).length / n, rb = pairs.filter(p => p[1] === l).length / n; pe += ra * rb; });
    return { n, agree: po, kappa: pe >= 1 ? null : (po - pe) / (1 - pe), table, labels: labs };
  }
  const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(2) + ' غ.ب' : b >= 1e6 ? (b / 1e6).toFixed(0) + ' م.ب' : Math.round(b / 1e3) + ' ك.ب';

  /* ================= runtime (browser only) ================= */
  const R = { lib: null, device: null, gpu: null, pipes: {}, loading: {}, folder: new Map(), idbKeys: new Set(), server: null, packIdx: null, speed: {}, dl: null, cancel: false, stop: null, tier: 'light', force: 'auto', checked: false, err: '' };
  const KIND_OF = k => k === 'llm' ? (R.tier === 'full' ? 'llmFull' : 'llmLight') : k;
  const IDB = {
    db: null,
    open(){ if (this.db) return this.db; this.db = new Promise((ok, no) => { if (typeof indexedDB === 'undefined') return no(new Error('no idb')); const r = indexedDB.open('mostabeen-ai', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); this.db.catch(() => { this.db = null; }); return this.db; },
    async tx(mode, fn){ const db = await this.open(); return new Promise((ok, no) => { const t = db.transaction('files', mode), s = t.objectStore('files'); let res; const r = fn(s); if (r) r.onsuccess = () => { res = r.result; }; t.oncomplete = () => ok(res); t.onerror = () => no(t.error); t.onabort = () => no(t.error); }); },
    get(k){ return this.tx('readonly', s => s.get(k)); }, put(k, v){ return this.tx('readwrite', s => s.put(v, k)); }, keys(){ return this.tx('readonly', s => s.getAllKeys()); }, clear(){ return this.tx('readwrite', s => s.clear()); }
  };
  const isHttp = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  async function lookup(k){
    if (R.folder.has(k)) return R.folder.get(k);
    if (R.idbKeys.has(k)) { try { const b = await IDB.get(k); if (b) return b; } catch (e) {} }
    if (R.server && R.server.has(k)) { try { const r = await fetch(PACK_ROOT + '/' + k); if (r.ok) return await r.blob(); } catch (e) {} }
    return null;
  }
  // All inference runs in a dedicated Worker built from a Blob (works on file://). The worker asks the page for model files
  // (folder / IndexedDB / local server), which are transferred as ArrayBuffers; it never reaches the network.
  // The function below is stringified into the worker; it must not reference anything outside itself.
  function workerMain(){
    const T = self.Transformers, W = self.MB_AI_WASM; const waits = new Map(); let rseq = 0; const pipes = {};
    const ask = msg => new Promise(ok => { const rid = ++rseq; waits.set(rid, ok); postMessage({ ...msg, rid }); });
    const file = async u => { const r = await ask({ type: 'file', url: String(u && u.url != null ? u.url : u) }); return r.buf || null; };
    const resp = b => new Response(b, { status: 200, headers: { 'content-length': String(b.byteLength) } });
    const cache = { async match(q){ const b = await file(q); return b ? resp(b) : undefined; }, async put(){}, async delete(){ return false; } };
    let ready = null;
    async function init(){
      if (ready) return ready;
      return (ready = (async () => {
        const bin = atob(W.gz), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); W.gz = null;
        const wasm = await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        Object.assign(T.env, { allowRemoteModels: false, allowLocalModels: true, localModelPath: 'ai-models/', useBrowserCache: false, useFSCache: false, useCustomCache: true, customCache: cache, useWasmCache: false,
          fetch: async q => { const b = await file(q); return b ? resp(b) : new Response(null, { status: 404 }); } });
        const w = T.env.backends.onnx.wasm; w.wasmPaths = undefined; w.wasmBinary = wasm; w.numThreads = 1; w.proxy = false;
      })());
    }
    async function load(id, a){
      await init(); if (pipes[a.kind]) return { device: pipes[a.kind].device };
      const prog = p => { if (p && p.status === 'progress' && p.total) postMessage({ type: 'progress', id, loaded: p.loaded, total: p.total }); };
      let dev = a.device, p; const x = a.ext != null ? { use_external_data_format: a.ext } : {};
      try { p = await T.pipeline(a.task, a.model, { device: dev, dtype: a.dtype, progress_callback: prog, ...x }); }
      catch (e) { if (dev !== 'webgpu' || a.noFallback) throw e; dev = 'wasm'; p = await T.pipeline(a.task, a.model, { device: 'wasm', dtype: a.dtype, progress_callback: prog, ...x }); }
      pipes[a.kind] = { p, device: dev }; return { device: dev };
    }
    const ops = {
      async load(id, a){ return load(id, a); },
      async tokens(id, a){ const p = pipes[a.kind].p; const out = []; for (const t of a.texts) out.push(await p(t)); return out; },
      async classify(id, a){ const r = await pipes[a.kind].p(a.texts, { top_k: 1 }); return r.map(x => Array.isArray(x) ? x[0] : x); },
      async embed(id, a){ const t = await pipes[a.kind].p(a.texts, { pooling: 'mean', normalize: true }); const data = Float32Array.from(t.data); return { data, dims: t.dims, transfer: [data.buffer] }; },
      async generate(id, a){
        const p = pipes[a.kind].p; let n = 0, buf = '', last = 0;
        const streamer = new T.TextStreamer(p.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: s => { n++; buf += s; const now = Date.now(); if (now - last > 120) { last = now; postMessage({ type: 'token', id, text: buf, n }); } } });
        const o = await p(a.messages, { max_new_tokens: a.max, do_sample: false, repetition_penalty: a.rep || 1.1, streamer, ...(a.chat ? { tokenizer_encode_kwargs: a.chat } : {}) });
        const g = o[0].generated_text; postMessage({ type: 'token', id, text: buf, n }); return { text: String(Array.isArray(g) ? g[g.length - 1].content : g), n };
      }
    };
    onmessage = async e => {
      const m = e.data;
      if (m.type === 'reply') { const f = waits.get(m.rid); waits.delete(m.rid); if (f) f(m); return; }
      if (m.type !== 'call') return;
      try { const r = await ops[m.op](m.id, m.args); const tr = r && r.transfer; if (tr) delete r.transfer; postMessage({ type: 'done', id: m.id, result: r }, tr || []); }
      catch (err) { postMessage({ type: 'done', id: m.id, error: String(err && err.message || err) }); }
    };
    postMessage({ type: 'up' });
  }
  function addScript(src){ return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('script ' + src)); }; document.head.appendChild(s); }); }
  // Two workers ("lanes"): encoders (names, embeddings, sentiment) and the language model, so each has its own 4 GB WebAssembly memory.
  const WK = { url: null, seq: 0, lanes: { enc: { w: null, up: null, calls: new Map() }, llm: { w: null, up: null, calls: new Map() } } };
  const laneOf = kind => /^llm/.test(kind) ? 'llm' : 'enc';
  async function worker(lane){
    const L = WK.lanes[lane]; if (L.w) return L.up;
    busy('جارٍ تهيئة محرك الذكاء المحلي…');
    if (!window.MB_AI_WORKER_SRC) await addScript('vendor/ai/worker-src.js');
    if (!WK.url) WK.url = URL.createObjectURL(new Blob(['self.window=self;\n', window.MB_AI_WORKER_SRC, '\n;(', workerMain.toString(), ')();'], { type: 'text/javascript' }));
    const w = L.w = new Worker(WK.url);
    L.up = new Promise((ok, no) => {
      w.onerror = e => { no(new Error(e.message || 'worker')); };
      w.onmessage = async e => {
        const m = e.data;
        if (m.type === 'up') return ok(w);
        if (m.type === 'file') { const k = cacheKey(m.url); let buf = null; try { const b = k ? await lookup(k) : null; if (b) buf = await b.arrayBuffer(); } catch (err) {} if (L.w === w) w.postMessage({ type: 'reply', rid: m.rid, buf }, buf ? [buf] : []); return; }
        const c = L.calls.get(m.id); if (!c) return;
        if (m.type === 'progress') { if (c.onProgress) c.onProgress(m); return; }
        if (m.type === 'token') { if (c.onToken) c.onToken(m); return; }
        if (m.type === 'done') { L.calls.delete(m.id); m.error ? c.no(Object.assign(new Error(m.error), { ar: /bad_alloc|memory|Out of memory/i.test(m.error) ? 'لا تكفي ذاكرة المتصفح لهذه العملية على هذا الجهاز؛ جرّب نصاً أقصر.' : undefined })) : c.ok(m.result); }
      };
    });
    L.up.catch(() => {}); return L.up;
  }
  async function call(op, args, hooks = {}){ const lane = laneOf(args.kind), w = await worker(lane), L = WK.lanes[lane]; return new Promise((ok, no) => { const id = ++WK.seq; L.calls.set(id, { ok, no, ...hooks }); w.postMessage({ type: 'call', id, op, args }); }); }
  // Immediate cancel: busy workers are terminated (their models are dropped and reloaded on next use).
  function killWorker(){
    const err = Object.assign(new Error('cancelled'), { ar: 'أُلغيت العملية.' });
    for (const [lane, L] of Object.entries(WK.lanes)) { if (!L.w || !L.calls.size) continue; L.w.terminate(); L.w = null; L.up = null;
      Object.keys(R.pipes).forEach(k => { if (laneOf(k) === lane) delete R.pipes[k]; }); L.calls.forEach(c => c.no(err)); L.calls.clear(); }
  }
  async function gpuOK(){ if (R.gpu != null) return R.gpu; try { R.gpu = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { R.gpu = false; } return R.gpu; }
  // probe=true only after the user opened an AI tab: a missing ai-models/index.js logs a console error, so never at boot.
  async function refreshAvail(probe = false){
    try { R.idbKeys = new Set(await IDB.keys()); } catch (e) { R.idbKeys = new Set(); }
    if (probe && !R.checked) { R.checked = true;
      // A pack unzipped next to the app announces itself through ai-models/index.js (a script works even from file://).
      try { if (!window.MB_AI_PACK) await addScript(PACK_ROOT + '/index.js'); } catch (e) {}
      R.packIdx = window.MB_AI_PACK || null;
      if (R.packIdx && isHttp()) { R.server = new Set(); Object.values(R.packIdx.models || {}).forEach(m => Object.keys(m.files || {}).forEach(f => R.server.add(m.id + '/' + f))); }
    }
    await gpuOK();
  }
  function have(kind){ const c = CATALOG[kind]; return c.files.every(f => { const k = c.id + '/' + f; return R.folder.has(k) || R.idbKeys.has(k) || (R.server && R.server.has(k)); }); }
  function where(kind){ const c = CATALOG[kind], k = c.id + '/' + c.files[c.files.length - 1]; return R.folder.has(k) ? 'المجلد المختار' : R.idbKeys.has(k) ? 'مخزن المتصفح' : R.server && R.server.has(k) ? 'مجلد ai-models' : null; }
  async function pipe(kind0){
    const kind = KIND_OF(kind0); if (R.pipes[kind]) return kind;
    if (R.loading[kind]) return R.loading[kind];
    return (R.loading[kind] = (async () => {
      await refreshAvail(isHttp());
      if (!have(kind)) throw Object.assign(new Error('missing'), { ar: `النموذج «${CATALOG[kind].ar}» غير موجود على هذا الجهاز. نزّله أو اختر مجلد النماذج.` });
      const c = CATALOG[kind], t0 = performance.now();
      const dev = R.force === 'wasm' || c.wasmOnly ? 'wasm' : (await gpuOK()) ? 'webgpu' : 'wasm';
      if (c.gpuOnly && dev !== 'webgpu') throw Object.assign(new Error('needs webgpu'), { ar: `${c.ar} يحتاج معالج رسوميات عبر WebGPU؛ لا يتسع في ذاكرة WASM. اختر المستوى الخفيف على هذا الجهاز.` });
      busy(`جارٍ تحميل ${c.ar} (${dev === 'webgpu' ? 'معالج الرسوميات' : 'المعالج المركزي'})…`);
      const r = await call('load', { kind, task: c.task, model: c.id, dtype: c.dtype, ext: c.ext, device: dev, noFallback: !!c.gpuOnly }, { onProgress: p => busy(`جارٍ قراءة ${c.ar}: ${Math.round(100 * p.loaded / p.total)}%`) });
      R.device = r.device; R.speed[kind] = Object.assign(R.speed[kind] || {}, { loadMs: performance.now() - t0, device: r.device });
      R.pipes[kind] = true; return kind;
    })().finally(() => { delete R.loading[kind]; }));
  }
  function timed(kind, ms, n, toks){ const s = R.speed[KIND_OF(kind)] = R.speed[KIND_OF(kind)] || {}; s.calls = (s.calls || 0) + n; s.ms = (s.ms || 0) + ms; if (toks) { s.toks = (s.toks || 0) + toks; s.genMs = (s.genMs || 0) + ms; } }
  function guard(){ if (R.cancel) { R.cancel = false; throw Object.assign(new Error('cancelled'), { ar: 'أُلغيت العملية.' }); } }

  async function ner(text){
    const kind = await pipe('ner'), out = [], chunks = chunkText(String(text || ''), 500), t0 = performance.now(), B = 8;
    for (let i = 0; i < chunks.length; i += B) { guard(); if (chunks.length > B) busy(`استخراج الأسماء: ${Math.min(i + B, chunks.length)} من ${chunks.length}`);
      const part = chunks.slice(i, i + B), res = await call('tokens', { kind, texts: part.map(c => c.text) });
      res.forEach((toks, j) => out.push(...groupEntities(toks, part[j].text, part[j].start, CATALOG[kind].labels))); }
    timed('ner', performance.now() - t0, chunks.length); return dedupeEntities(out);
  }
  async function embed(texts, opts = {}){
    const kind = await pipe('embed'), pre = opts.kind === 'passage' ? 'passage: ' : 'query: ', out = [], B = 16, t0 = performance.now();
    for (let i = 0; i < texts.length; i += B) { guard(); if (texts.length > B) busy(`حساب التضمينات: ${Math.min(i + B, texts.length)} من ${texts.length}`);
      const t = await call('embed', { kind, texts: texts.slice(i, i + B).map(x => pre + String(x || '').slice(0, 1500)) });
      const d = t.dims[1]; for (let r = 0; r < t.dims[0]; r++) out.push(t.data.slice(r * d, (r + 1) * d)); }
    timed('embed', performance.now() - t0, texts.length); return out;
  }
  async function similar(A, B, threshold = 0.9){ const ea = await embed(A), eb = B ? await embed(B) : null; return similarPairs(ea, eb, threshold).map(x => ({ ...x, a: A[x.i], b: (B || A)[x.j] })); }
  // onToken(text so far) streams partial output to the page.
  async function generate(messages, max = 200, onToken){
    const kind = await pipe('llm'), c = CATALOG[kind], t0 = performance.now(); guard();
    const msgs = c.noThink ? messages.map((m, i) => i === messages.length - 1 && m.role === 'user' ? { ...m, content: m.content + ' /no_think' } : m) : messages;
    const r = await call('generate', { kind, messages: msgs, max, rep: c.rep || 1.1 }, { onToken: m => { busy(`النموذج اللغوي يكتب… ${m.n} وحدة نصية`); const f = onToken || R.onToken; if (f) f(cleanGen(m.text)); } });
    timed('llm', performance.now() - t0, 1, r.n || max); return cleanGen(r.text);
  }
  async function sentiment(texts, opts = {}){
    texts = Array.isArray(texts) ? texts : [texts]; const out = [], t0 = performance.now();
    if (opts.method === 'llm') {
      for (let i = 0; i < texts.length; i++) { guard(); busy(`تصنيف المشاعر بالنموذج اللغوي: ${i + 1} من ${texts.length}`);
        const r = await generate([{ role: 'system', content: 'صنّف المشاعر في نص المستجيب بكلمة واحدة فقط من: إيجابي، سلبي، محايد، مختلط. انتبه للنفي والسخرية والسياق.' }, { role: 'user', content: String(texts[i]).slice(0, 800) }], 6);
        const l = llmLabel(r); out.push({ label: l, score: null, raw: r }); }
      return out;
    }
    const kind = await pipe('sentiment');
    for (let i = 0; i < texts.length; i += 16) { guard(); busy(`تصنيف المشاعر: ${Math.min(i + 16, texts.length)} من ${texts.length}`);
      const r = await call('classify', { kind, texts: texts.slice(i, i + 16).map(t => String(t || '').slice(0, 1000)) });
      r.forEach(y => out.push({ label: sentLabel(y.label, CATALOG[kind]), score: y.score })); }
    timed('sentiment', performance.now() - t0, texts.length); return out;
  }
  const normPassages = ps => (ps || []).map((p, i) => typeof p === 'string' ? { id: 'P' + (i + 1), text: p } : { ...p, id: String(p.id || 'P' + (i + 1)).toUpperCase() });
  async function summarize(input, opts = {}){
    let ps = Array.isArray(input) ? normPassages(input) : chunkText(String(input || ''), 600);
    if (!ps.length) return { bullets: [], passages: [], used: [] };
    const budget = opts.budget || (R.tier === 'full' ? 3200 : 1200); let used = ps;
    if (ps.reduce((a, p) => a + p.text.length, 0) > budget) { const v = await embed(ps.map(p => p.text), { kind: 'passage' }); used = pickCentral(v, null, ps.map(p => p.text.length), budget).map(i => ps[i]); }
    busy('النموذج اللغوي يلخّص…'); const out = await generate(summaryPrompt(used, opts.maxWords || 120, opts.lang), Math.round((opts.maxWords || 120) * 2.6));
    const bullets = parseBullets(out, used.map(p => p.id)).map(b => autoCite(b, used)).map(b => ({ ...b, grounded: b.cites.length ? overlap(b.text, b.cites.map(id => (used.find(p => p.id === id) || {}).text)) : 0 }));
    return { bullets, raw: out, passages: ps, used: used.map(p => p.id), coverage: used.length / ps.length };
  }
  async function ask(question, passages, opts = {}){
    const ps = normPassages(passages); if (!ps.length || !String(question || '').trim()) return { answer: null, refused: true, reason: 'لا نصوص أو لا سؤال', citations: [] };
    const vq = (await embed([question]))[0], vp = opts.vecs || await embed(ps.map(p => p.text), { kind: 'passage' });
    const top = retrieve(vq, vp, opts.k || 4), minSim = opts.minSim != null ? opts.minSim : 0.75;
    if (!top.length || top[0].score < minSim) return { answer: null, refused: true, reason: `لم يُعثر على مقطع قريب من السؤال (أعلى تشابه ${top[0] ? top[0].score.toFixed(2) : '—'} أقل من ${minSim})`, citations: [], retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
    const ctx = top.map(t => ps[t.i]); const out = await generate(askPrompt(question, ctx), opts.max || 160);
    const cites = parseCitations(out, ctx.map(p => p.id)), refusedByModel = /لا\s*(?:توجد|يوجد)\s*(?:أي\s*)?إجابة|ليست? (?:الإجابة )?موجودة/.test(out);
    const citations = cites.map(id => { const p = ctx.find(x => x.id === id); return { id, text: p.text, source: p.source, page: p.page }; });
    if (refusedByModel || !cites.length) return { answer: null, refused: true, reason: refusedByModel ? 'النموذج لم يجد الإجابة في المقاطع المسترجعة' : 'الإجابة لم تستشهد بأي مقطع فرُفضت', raw: out, citations: [], retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
    return { answer: stripCites(out), raw: out, refused: false, citations, grounded: overlap(stripCites(out), citations.map(c => c.text)), retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
  }
  async function rewrite(text, instruction){
    return await generate([{ role: 'system', content: 'أعد صياغة النص بالعربية الفصحى وفق التعليمات. أعد النص المعاد صياغته فقط دون شرح.' }, { role: 'user', content: `التعليمات: ${instruction || 'اجعل الصياغة أوضح وأكثر حياداً'}\nالنص: ${String(text || '').slice(0, 1500)}` }], 160);
  }
  function status(){
    const kinds = Object.keys(CATALOG).map(k => ({ kind: k, id: CATALOG[k].id, available: have(k), where: where(k), loaded: !!R.pipes[k], bytes: SIZES[k], speed: R.speed[k] || null }));
    return { device: R.device, webgpu: R.gpu, tier: R.tier, runtime: !!(WK.lanes.enc.w || WK.lanes.llm.w), models: kinds, pack: R.packIdx ? R.packIdx.tier : null, folderFiles: R.folder.size };
  }
  const ready = kind => { try { if (!kind) return Object.keys(CATALOG).some(have); const k = KIND_OF(kind); return !!CATALOG[k] && have(k); } catch (e) { return false; } };
  const cancel = () => { killWorker(); if (R.dl && R.dl.ctrl) R.dl.ctrl.abort(); };

  /* ---- getting models: explicit online download (opt-in) and folder loading ---- */
  async function download(kinds){
    const files = packFiles(kinds).filter(x => !R.idbKeys.has(x.model + '/' + x.file) && !R.folder.has(x.model + '/' + x.file));
    const total = files.reduce((a, x) => a + (/\.onnx$/.test(x.file) ? SIZES[x.kind] : 0), 0) || 1; let done = 0;
    R.dl = { ctrl: new AbortController(), files: files.length, done: 0 };
    try { for (const x of files) {
      const res = await fetch(`https://huggingface.co/${x.model}/resolve/main/${x.file}`, { signal: R.dl.ctrl.signal });
      if (!res.ok) throw Object.assign(new Error('http ' + res.status), { ar: `تعذّر تنزيل ${x.file} (${res.status})` });
      const rd = res.body.getReader(), parts = []; let got = 0, last = 0;
      for (;;) { const { done: d, value } = await rd.read(); if (d) break; parts.push(value); got += value.length; if (/\.onnx$/.test(x.file) && performance.now() - last > 400) { last = performance.now(); busy(`تنزيل ${CATALOG[x.kind].ar}: ${Math.round(100 * Math.min(1, (done + got) / total))}% (${fmtBytes(done + got)} من ${fmtBytes(total)})`); } }
      if (/\.onnx$/.test(x.file)) done += got;
      await IDB.put(x.model + '/' + x.file, new Blob(parts)); R.idbKeys.add(x.model + '/' + x.file); R.dl.done++;
    } } finally { R.dl = null; }
  }
  function useFolder(files){
    let n = 0; for (const f of files || []) { const k = folderKey(f.webkitRelativePath || f.relPath || f.name); if (k) { R.folder.set(k, f); n++; } }
    return n;
  }

  /* ================= UI ================= */
  const PFX = { table: 'ai', doc: 'aid', corpus: 'aic' };
  const U = { ai: {}, aid: {}, aic: {} };      // per-mode results
  let running = false, ctxKey = '';
  const label = () => `<p class="small"><span class="pill warn">${LBL}</span></p>`;
  const errAr = e => (e && e.ar) || 'تعذّر تنفيذ العملية: ' + esc(String(e && e.message || e)).slice(0, 160);
  async function run(P, what, fn){
    if (running) { toast('عملية ذكاء أخرى قيد التنفيذ'); return; }
    running = true; R.cancel = false; U[P].err = ''; U[P].busy = what; rerender();
    R.onToken = t => { const el = document.getElementById(P + '-live'); if (el) el.textContent = t ? 'مسودة جارية: ' + t : ''; };
    try { await fn(); } catch (e) { console.warn(e); U[P].err = errAr(e); }
    finally { running = false; R.onToken = null; U[P].busy = ''; busy(); rerender(); }
  }
  function rerender(){ if (typeof render === 'function' && !MB.quiet) render(); }
  function speedLine(k){ const s = R.speed[k]; if (!s) return '<span class="muted">لم يُقس بعد</span>';
    const a = [];
    if (s.loadMs) a.push(`تحميل <span class="stat">${(s.loadMs / 1000).toFixed(1)}</span> ث`);
    if (s.calls && !s.toks) a.push(`<span class="stat">${Math.round(s.ms / s.calls)}</span> م.ث لكل ${k === 'embed' || k === 'sentiment' ? 'نص' : 'مقطع'}`);
    if (s.toks) a.push(`<span class="stat">${(s.toks / (s.genMs / 1000)).toFixed(1)}</span> وحدة نصية/ث`);
    if (s.device) a.push(s.device === 'webgpu' ? 'معالج الرسوميات (WebGPU)' : 'المعالج المركزي (WASM)');
    return a.join(' · '); }
  function statusPanel(P){
    const st = status(), dev = R.device ? (R.device === 'webgpu' ? 'WebGPU (معالج الرسوميات)' : 'WASM (المعالج المركزي، خيط واحد)') : R.gpu ? 'WebGPU متاح وسيُستخدم' : R.gpu === false ? 'WASM (لا يتوفر WebGPU في هذا المتصفح)' : 'لم يُفحص بعد';
    const need = PACKS[R.tier === 'full' ? 'full' : 'light'];
    return `<div class="sheet"><h3>الذكاء الاصطناعي المحلي</h3>
      <p class="small">كل المعالجة تجري على هذا الجهاز؛ لا يُرسل أي نص إلى أي جهة. النماذج الصغيرة تخطئ، وجودتها في العربية أدنى منها في الإنجليزية، فكل ناتج هنا اقتراح يحتاج مراجعة بشرية ولا يحل محل النتائج القائمة على القواعد.</p>
      <div class="row small">
        <label style="max-width:100%">المستوى <select id="${P}-tier" style="max-width:100%"><option value="light"${R.tier === 'light' ? ' selected' : ''}>خفيف (Gemma 3 بمليار معامل، يعمل على المعالج المركزي)</option><option value="full"${R.tier === 'full' ? ' selected' : ''}>بديل لمعالج الرسوميات (Qwen2.5 بـ 1.5 مليار معامل، يحتاج WebGPU)</option></select></label>
        <label style="max-width:100%">المعالج <select id="${P}-device" style="max-width:100%"><option value="auto"${R.force === 'auto' ? ' selected' : ''}>تلقائي (WebGPU إن توفّر)</option><option value="wasm"${R.force === 'wasm' ? ' selected' : ''}>WASM فقط</option></select></label>
        <span>الجهاز المستخدم: <b>${esc(dev)}</b></span></div>
      <div class="scroll"><table><thead><tr><th>النموذج</th><th>الحجم</th><th>متوفر في</th><th>السرعة المقيسة هنا</th></tr></thead><tbody>
      ${st.models.map(m => `<tr><td>${esc(CATALOG[m.kind].ar)}<div class="muted small" dir="ltr">${esc(m.id)}</div></td><td><span class="stat">${fmtBytes(m.bytes)}</span></td><td>${m.available ? '<span class="pill ok">' + esc(m.where) + '</span>' : '<span class="pill">غير متوفر</span>'}${m.loaded ? ' <span class="pill ok">محمَّل</span>' : ''}</td><td class="small">${speedLine(m.kind)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="row">
        <button id="${P}-dl" type="button">نزّل نماذج الذكاء (${R.tier === 'full' ? 'الكامل' : 'الخفيف'}: <span class="num">${fmtBytes(need.reduce((a, k) => a + SIZES[k], 0))}</span>)</button>
        <label class="btn" for="${P}-folder" id="${P}-folder-lbl" tabindex="0">حمّل مجلد النماذج</label><input id="${P}-folder" type="file" webkitdirectory multiple hidden>
        <button id="${P}-bench" type="button">قِس السرعة</button>
        <button id="${P}-cancel" type="button"${running ? '' : ' disabled'}>إلغاء</button>
        <button id="${P}-clear" type="button">احذف النماذج المخزنة في المتصفح</button></div>
      ${R.packIdx && !st.models.some(m => m.available) ? `<p class="small"><span class="pill ok">وُجد مجلد ai-models بجوار التطبيق</span> المتصفح لا يسمح بقراءته تلقائياً عند الفتح من ملف؛ اضغط «حمّل مجلد النماذج» واختر المجلد ai-models.</p>` : ''}
      <p class="muted small">ثلاث طرق: (1) التنزيل مرة واحدة من Hugging Face بعد موافقتك ثم يعمل دون إنترنت في هذا المتصفح؛ (2) حزمة جاهزة mostabeen-ai-light.zip (و mostabeen-ai-full.zip للنموذج الكامل) من صفحة الإصدارات، تُفك بجوار التطبيق باسم ai-models؛ (3) زر «حمّل مجلد النماذج» يقرأ المجلد مباشرة دون أي اتصال. الخفيف يكفي للأسماء والتشابه والمشاعر والتلخيص المبدئي.</p>
      ${U[PFX[S.mode]] && U[PFX[S.mode]].busy ? `<p class="small"><span class="pill warn">جارٍ: ${esc(U[PFX[S.mode]].busy)}</span></p>` : ''}
      <p id="${P}-live" class="small muted" aria-live="polite"></p>
      ${U[P].err ? `<p class="small"><span class="pill bad">${U[P].err}</span></p>` : ''}</div>`;
  }
  const page = x => x.page ? ` · ص ${x.page}` : '';
  function citeList(cs){ return cs.length ? `<ul class="small">${cs.map(c => `<li><b>[${esc(c.id)}]</b> ${c.source ? esc(c.source) : ''}${page(c)} — <span class="muted">${esc(String(c.text).slice(0, 260))}${c.text.length > 260 ? '…' : ''}</span></li>`).join('')}</ul>` : ''; }
  function summaryView(P){ const s = U[P].sum; if (!s) return '';
    const byId = new Map(s.passages.map(p => [p.id, p]));
    return `${label()}<ul>${s.bullets.map(b => `<li>${esc(b.text)} ${b.cites.map(id => `<b class="small">[${esc(id)}]</b>`).join(' ')}${b.auto ? ' <span class="pill">استشهاد مقترح آلياً بتطابق الكلمات</span>' : ''}${b.supported ? (b.grounded < 0.35 ? ' <span class="pill warn">الاستشهاد ضعيف الصلة بالنص</span>' : '') : ' <span class="pill bad">بلا استشهاد: لا تعتمد عليها</span>'}</li>`).join('') || '<li class="muted">لم يُنتج النموذج نقاطاً قابلة للقراءة.</li>'}</ul>
      <p class="muted small">لُخّص <span class="stat">${s.used.length}</span> من <span class="stat">${s.passages.length}</span> مقطعاً (الأكثر مركزية بالتضمينات حين يطول النص)؛ ما لم يُرسل إلى النموذج لا يظهر في الملخص.</p>
      <details><summary class="small">المقاطع المستشهد بها</summary>${citeList([...new Set(s.bullets.flatMap(b => b.cites))].map(id => byId.get(id)).filter(Boolean))}</details>`; }
  function askView(P){ const a = U[P].ans; if (!a) return '';
    if (a.refused) return `${label()}<p><span class="pill">لا إجابة</span> ${esc(a.reason)}</p>${a.raw ? `<details><summary class="small">ما كتبه النموذج</summary><p class="small muted">${esc(a.raw)}</p></details>` : ''}`;
    return `${label()}<p>${esc(a.answer)}</p>${a.grounded < 0.35 ? '<p class="small"><span class="pill warn">كلمات الإجابة قليلة الظهور في المقاطع المستشهد بها؛ تحقق منها</span></p>' : ''}<p class="small">الأدلة:</p>${citeList(a.citations)}`; }
  function nerView(P){ const n = U[P].ner; if (!n) return '';
    const show = !!U[P].unmask, lab = { PER: 'شخص', ORG: 'جهة', LOC: 'مكان', MISC: 'تاريخ/أخرى' };
    const cnt = t => n.tally.filter(x => x.type === t).reduce((a, x) => a + x.count, 0);
    return `${label()}<div class="tiles">${['PER', 'ORG', 'LOC'].map(t => `<div class="tile"><b class="num">${cnt(t)}</b><span>${lab[t]} (ذِكر)</span></div>`).join('')}</div>
      <div class="row"><button id="${P}-unmask" type="button">${show ? 'أخفِ الأسماء' : 'أظهر الأسماء'}</button><button id="${P}-redact" type="button">تصدير نسخة محجوبة (أسماء وجهات وبيانات شخصية)</button></div>
      <div class="scroll"><table><thead><tr><th>النوع</th><th>النص</th><th>المرات</th><th>المواضع</th></tr></thead><tbody>
      ${n.tally.slice(0, 80).map(x => `<tr><td>${lab[x.type]}</td><td>${show ? esc(x.text) : esc(maskName(x.text))}</td><td><span class="num">${x.count}</span></td><td class="small">${x.where.map(esc).join('، ')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لم يُرصد اسم</td></tr>'}</tbody></table></div>
      <p class="muted small">الأسماء محجوبة افتراضياً. النموذج مدرَّب على أخبار؛ قد يفوته اسم أو يعدّ كلمة عادية اسماً، والحجب الآلي لا يغني عن مراجعة قبل النشر.</p>`; }
  function dupView(P){ const d = U[P].dup; if (!d) return '';
    return `${label()}<p class="small">أزواج جمل متقاربة المعنى من ملفات مختلفة (عتبة التشابه <span class="stat">${d.threshold}</span>؛ قُورنت <span class="stat">${d.n}</span> جملة):</p>
      <div class="scroll"><table><thead><tr><th>التشابه</th><th>الجملة الأولى</th><th>الجملة الثانية</th><th>النوع</th></tr></thead><tbody>
      ${d.pairs.slice(0, 60).map(x => `<tr><td><span class="stat">${x.score.toFixed(3)}</span></td><td class="small"><b>${esc(x.fa)}</b><br>${esc(x.a)}</td><td class="small"><b>${esc(x.fb)}</b><br>${esc(x.b)}</td><td>${x.exact ? 'مطابق حرفياً' : 'إعادة صياغة محتملة'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لا أزواج فوق العتبة</td></tr>'}</tbody></table></div>
      <p class="muted small">التشابه الدلالي لا يثبت النقل: العبارات الإدارية الشائعة تتشابه طبيعياً.</p>`; }
  function rewriteBox(P){ const r = U[P].rw;
    return `<h4>تحسين صياغة نص أو سؤال</h4><textarea id="${P}-rwtext" rows="3" style="width:100%">${esc(U[P].rwText || '')}</textarea>
      <div class="row"><select id="${P}-rwhow"><option value="clear">أوضح وأبسط</option><option value="neutral">محايد غير موجِّه</option><option value="single">سؤال واحد لا سؤالان</option><option value="formal">لغة رسمية</option></select><button id="${P}-rw" type="button">أعد الصياغة</button>
      ${MB.api.collect && MB.api.collect.getSurvey ? `<button id="${P}-rwsurvey" type="button">اقترح صياغة لأسئلة الاستبيان الحالي</button>` : ''}</div>
      ${r ? `${label()}<p>${esc(r)}</p>` : ''}${surveyView(P)}`; }
  const HOW = { clear: 'اجعل الصياغة أوضح وأبسط دون تغيير المعنى', neutral: 'اجعل السؤال محايداً لا يوحي بإجابة معينة', single: 'إن كان السؤال يسأل عن أمرين فاجعله عن أمر واحد', formal: 'استخدم لغة رسمية مهذبة' };
  function surveyView(P){ const s = U[P].survey; if (!s) return '';
    return `${label()}<div class="scroll"><table><thead><tr><th>السؤال الحالي</th><th>الاقتراح</th><th></th></tr></thead><tbody>${s.map((x, i) => `<tr><td class="small">${esc(x.text)}</td><td class="small">${esc(x.sug)}</td><td>${x.applied ? '<span class="pill ok">اعتُمد</span>' : `<button type="button" id="${P}-apply-${i}" data-ai-apply="${i}">اعتمد</button>`}</td></tr>`).join('')}</tbody></table></div><p class="muted small">لا يُطبَّق أي اقتراح إلا بضغطك «اعتمد».</p>`; }

  /* ---- documents and corpus ---- */
  function docPassages(){ return D ? passagesFromBlocks(D.blocks, D.name) : []; }
  function corpusPassages(){
    const c = MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current(); if (!c) return [];
    const out = []; for (const it of c.items) { if (!it.text || it.type === 'table' || it.type === 'skipped') continue;
      const ps = chunkText(it.text, 700).slice(0, 400); ps.forEach(p => out.push({ id: 'P' + (out.length + 1), text: p.text, source: it.path || it.name, start: p.start })); }
    return out;
  }
  const passagesFor = P => P === 'aid' ? docPassages() : corpusPassages();
  async function vecsFor(P, ps){ const k = ps.length + ':' + ps.map(p => p.text.length).join(','); if (U[P].vk === k && U[P].vecs) return U[P].vecs; const v = await embed(ps.map(p => p.text), { kind: 'passage' }); U[P].vk = k; U[P].vecs = v; return v; }
  async function doNER(P){
    const units = P === 'aid' ? D.blocks.map((b, i) => ({ text: b.text, where: b.page ? 'ص ' + b.page : 'فقرة ' + (i + 1), key: i })) :
      (MB.api.corpus.current() ? MB.api.corpus.current().items.filter(it => it.text && it.type !== 'skipped').map(it => ({ text: it.text.slice(0, 60000), where: it.path || it.name, key: it.path || it.name })) : []);
    const all = [], per = new Map();
    for (let i = 0; i < units.length; i++) { guard(); busy(`استخراج الأسماء: ${i + 1} من ${units.length}`); const e = await ner(units[i].text); e.forEach(x => all.push({ ...x, where: units[i].where })); per.set(units[i].key, e); }
    U[P].ner = { tally: tallyEntities(all), per, units: units.map(u => ({ key: u.key, where: u.where })) };
  }
  async function redactExport(P){
    const n = U[P].ner; if (!n) return; const scr = typeof scrub === 'function' ? scrub : (s => s);
    const types = ['PER', 'ORG'];
    if (P === 'aid') { const txt = D.blocks.map((b, i) => (b.t === 'h' ? '\n' + '#'.repeat(b.level || 1) + ' ' : '') + scr(maskText(b.text, n.per.get(i) || [], types))).join('\n');
      return saveFile('mostabeen-redacted-ai.txt', `${LBL}\nحُجبت الأسماء والجهات بنموذج محلي والبيانات الشخصية بالقواعد؛ راجع النص قبل نشره.\n\n` + txt, 'text/plain'); }
    await MB.lib('jszip'); const z = new JSZip(), c = MB.api.corpus.current();
    for (const it of c.items) { const k = it.path || it.name; if (!n.per.has(k)) continue; z.file(String(k).replace(/[^\p{L}\p{N}._/-]+/gu, '_') + '.redacted.txt', scr(maskText(it.text.slice(0, 60000), n.per.get(k), types))); }
    z.file('README.txt', `${LBL}\nحُجبت الأسماء والجهات بنموذج محلي والبيانات الشخصية بالقواعد؛ راجع كل ملف قبل نشره. النص مقتطع عند 60000 حرف لكل ملف.`);
    saveFile('mostabeen-redacted-ai.zip', await z.generateAsync({ type: 'blob' }), 'application/zip');
  }
  async function doDup(P){
    const c = MB.api.corpus.current(); const sents = [];
    for (const it of c.items) { if (!it.text || it.type === 'table' || it.type === 'skipped') continue; const ss = (it.sents && it.sents.length ? it.sents : chunkText(it.text, 300).map(x => x.text)).slice(0, 300); ss.forEach(s => sents.push({ s, f: it.path || it.name })); if (sents.length > 3000) break; }
    const th = U[P].th || 0.92, v = await embed(sents.map(x => x.s));
    const group = sents.map(x => x.f), pairs = similarPairs(v, null, th, group).filter(p => sents[p.i].f !== sents[p.j].f).slice(0, 300);
    const nrm = s => s.replace(DIAC, '').replace(/\s+/g, ' ').trim();
    U[P].dup = { threshold: th, n: sents.length, pairs: pairs.map(p => ({ score: p.score, a: sents[p.i].s, b: sents[p.j].s, fa: sents[p.i].f, fb: sents[p.j].f, exact: nrm(sents[p.i].s) === nrm(sents[p.j].s) })) };
  }
  function docTab(P){
    const ok = P === 'aid' ? !!D : !!(MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current());
    if (!ok) return statusPanel(P) + '<div class="sheet"><p class="muted">افتح مستنداً أو مجموعة ملفات أولاً.</p></div>';
    const u = U[P];
    return statusPanel(P) + `<div class="sheet"><h3>ملخص بالاستشهاد</h3><div class="row"><label>الحد الأقصى للكلمات <input id="${P}-maxw" type="number" min="40" max="400" value="${u.maxw || 120}" style="width:6em"></label><button id="${P}-sum" type="button">لخّص</button></div>${summaryView(P)}
      <p class="muted small">يختار المقاطع الأكثر تمثيلاً ثم يطلب من النموذج نقاطاً تنتهي برقم المقطع؛ نقطة بلا استشهاد تُعلَّم ولا يُعتمد عليها.</p></div>
      <div class="sheet"><h3>اسأل المستندات</h3><div class="row"><input id="${P}-q" type="text" style="flex:1;min-width:12em" placeholder="اكتب سؤالك" value="${esc(u.q || '')}"><button id="${P}-ask" type="button">أجب</button></div>${askView(P)}
      <p class="muted small">يسترجع أقرب المقاطع بالتضمينات ثم يجيب النموذج منها مع ذكر أرقامها؛ يرفض حين لا يوجد مقطع قريب أو حين لا تستشهد الإجابة بمقطع.</p></div>
      <div class="sheet"><h3>الأسماء والجهات والأماكن</h3><button id="${P}-ner" type="button">استخرج الأسماء</button>${nerView(P)}</div>
      ${P === 'aic' ? `<div class="sheet"><h3>تقارب المعنى وإعادة الصياغة بين الملفات</h3><div class="row"><label>عتبة التشابه <select id="${P}-th">${[0.88, 0.9, 0.92, 0.95].map(t => `<option value="${t}"${(u.th || 0.92) === t ? ' selected' : ''}>${t}</option>`).join('')}</select></label><button id="${P}-dup" type="button">ابحث عن التقارب</button></div>${dupView(P)}
      <p class="muted small">يكمّل فحص التكرار الحرفي في تبويب «التكرار والتلاعب» ولا يحل محله.</p></div>` : `<div class="sheet">${rewriteBox(P)}</div>`}`;
  }

  /* ---- tables: AI sentiment and themes beside the lexicon ---- */
  function tableTab(){
    const P = 'ai', u = U.ai, cols = typeof byType === 'function' ? byType('text') : [];
    let body = '';
    if (!cols.length) body = '<p class="muted">لا يحتوي الجدول أعمدة نصية مفتوحة.</p>';
    else {
      const ci = Math.min(u.col || 0, cols.length - 1);
      body = `<div class="row"><label style="max-width:100%">العمود <select id="${P}-col" style="max-width:100%">${cols.map((c, i) => `<option value="${i}"${i === ci ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label style="max-width:100%">طريقة الذكاء <select id="${P}-meth" style="max-width:100%"><option value="clf"${u.meth !== 'llm' ? ' selected' : ''}>المصنِّف (سريع)</option><option value="llm"${u.meth === 'llm' ? ' selected' : ''}>النموذج اللغوي (أبطأ، يراعي السياق)</option></select></label>
        <button id="${P}-sent" type="button">قارن المشاعر</button><button id="${P}-themes" type="button">قارن المحاور</button><button id="${P}-tner" type="button">ابحث عن أسماء في الإجابات</button></div>`;
      const s = u.sent; if (s) {
        const L = { pos: 'إيجابي', neg: 'سلبي', neu: 'محايد', mix: 'مختلط' }, ag = s.ag;
        body += `${label()}<p>اتفاق المعجم والذكاء: <span class="stat">${ag.agree == null ? '—' : pf(ag.agree * 100) + '%'}</span> · كابا كوهين <span class="stat">${ag.kappa == null ? '—' : f(ag.kappa, 2)}</span> · عدد الإجابات <span class="stat">${ag.n}</span>${s.sampled ? ` (عينة أولى من ${s.total})` : ''}</p>
          <div class="scroll"><table><thead><tr><th>المعجم \\ الذكاء</th>${ag.labels.map(l => `<th>${L[l] || esc(l)}</th>`).join('')}</tr></thead><tbody>${ag.labels.map(r => `<tr><th>${L[r] || esc(r)}</th>${ag.labels.map(c => `<td class="num">${ag.table[r][c]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
          <details><summary class="small">أمثلة اختلاف (<span class="num">${s.diff.length}</span>)</summary><ul class="small">${s.diff.slice(0, 25).map(d => `<li>${esc(d.t)} — المعجم: ${L[d.a] || '—'}، الذكاء: ${L[d.b] || '—'}</li>`).join('')}</ul></details>
          <p class="muted small">نتائج المعجم في تبويب النصوص تبقى كما هي؛ هذا الجدول للمقارنة فقط. الاختلاف يدل على حاجة لقراءة بشرية لا على خطأ أحدهما بعينه.</p>`; }
      const t = u.themes; if (t) body += `${label()}<div class="scroll"><table><thead><tr><th>المحور</th><th>المعجم</th><th>الذكاء (تشابه دلالي ≥ <span class="num">${t.th}</span>)</th><th>كلاهما</th></tr></thead><tbody>${t.rows.map(r => `<tr><td>${esc(r.theme)}</td><td class="num">${r.lex}</td><td class="num">${r.ai}</td><td class="num">${r.both}</td></tr>`).join('')}</tbody></table></div>
          <p class="muted small">الذكاء يقارن معنى كل إجابة باسم المحور وكلماته المفتاحية؛ قد يُلحق إجابة بمحور قريب المعنى دون أن تذكره صراحة.</p>`;
      if (u.tner) body += `${label()}<p>إجابات تذكر اسم شخص: <span class="stat">${u.tner.per}</span> · جهة: <span class="stat">${u.tner.org}</span> من <span class="stat">${u.tner.n}</span>.</p><p class="muted small">الأسماء لا تُعرض هنا حفاظاً على الخصوصية؛ احجبها قبل مشاركة البيانات.</p>`;
    }
    return statusPanel(P) + `<div class="sheet"><h3>المشاعر والمحاور في الإجابات المفتوحة</h3>${body}<p class="muted small">يقارن نتائج المعجم (القواعد) بنتائج النموذج المحلي جنباً إلى جنب ولا يستبدلها.</p></div><div class="sheet">${rewriteBox(P)}</div>`;
  }
  const textsOf = () => { const cols = byType('text'), c = cols[Math.min(U.ai.col || 0, cols.length - 1)]; return c ? c.raw.map(v => String(v == null ? '' : v).trim()).filter(Boolean) : []; };
  async function doSent(){
    const all = textsOf(), cap = U.ai.meth === 'llm' ? 150 : 2000, xs = all.slice(0, cap), T = MB.api.text;
    const lex = xs.map(x => T && T.sentiment ? T.sentiment(x).label : null), ai = (await sentiment(xs, { method: U.ai.meth === 'llm' ? 'llm' : 'clf' })).map(r => r.label);
    const ag = agreement(lex, ai); const scr = typeof scrub === 'function' ? scrub : (s => s);
    U.ai.sent = { ag, total: all.length, sampled: all.length > cap, diff: xs.map((t, i) => ({ t: scr(t).slice(0, 200), a: lex[i], b: ai[i] })).filter(d => d.a && d.b && d.a !== d.b) };
  }
  async function doThemes(){
    const xs = textsOf().slice(0, 2000), T = MB.api.text; if (!T || !T.themes) throw Object.assign(new Error('no text'), { ar: 'وحدة النصوص غير متاحة للمقارنة.' });
    const lexAll = T.themes(xs), names = lexAll.map(x => x.theme); if (!names.length) { U.ai.themes = { th: 0.85, rows: [] }; return; }
    const perLex = xs.map(x => new Set(T.themes([x]).map(t => t.theme)));
    const tv = await embed(names), v = await embed(xs), th = 0.85;
    const rows = names.map((n, k) => { let lex = 0, ai = 0, both = 0; xs.forEach((x, i) => { const a = perLex[i].has(n), b = cosine(v[i], tv[k]) >= th; lex += a; ai += b; both += a && b; }); return { theme: n, lex, ai, both }; });
    U.ai.themes = { th, rows };
  }
  async function doTNER(){ const xs = textsOf().slice(0, 1500); let per = 0, org = 0; for (let i = 0; i < xs.length; i++) { guard(); const e = await ner(xs[i]); if (e.some(x => x.type === 'PER')) per++; if (e.some(x => x.type === 'ORG')) org++; if (i % 10 === 0) busy(`فحص الأسماء: ${i + 1} من ${xs.length}`); } U.ai.tner = { per, org, n: xs.length }; }

  async function bench(P){
    const sample = 'أعلنت وزارة الصحة في الرياض أن الدكتور خالد العتيبي سيقود فريق التطوير. وأشاد الموظفون بسرعة الإجراءات الجديدة.';
    await ner(sample); const t1 = performance.now(); await ner(sample); timed('ner', 0, 0);
    await embed([sample, sample, sample, sample]);
    if (have('sentiment')) await sentiment([sample]);
    if (have(KIND_OF('llm'))) await generate([{ role: 'user', content: 'اكتب جملة واحدة عن أهمية الاستبيانات.' }], 32);
    void t1;
  }

  function click(t){
    const id = t.id || ''; const m = id.match(/^(aid|aic|ai)-(.+)$/); if (!m && t.dataset.aiApply == null) return false;
    const P = m ? m[1] : PFX[S.mode], a = m ? m[2] : 'apply';
    if (a === 'cancel') { cancel(); toast('سيتوقف التنفيذ عند أقرب نقطة'); return true; }
    if (a === 'folder-lbl') { const i = document.getElementById(P + '-folder'); if (i) i.click(); return true; }
    if (a === 'dl') { const kinds = PACKS[R.tier === 'full' ? 'full' : 'light'].concat(R.tier === 'full' ? ['ner', 'embed', 'sentiment'] : []).filter(k => !have(k)); if (!kinds.length) { toast('النماذج متوفرة بالفعل'); return true; }
      const size = kinds.reduce((x, k) => x + SIZES[k], 0);
      if (!confirm(`سيُنزَّل ${fmtBytes(size)} من huggingface.co ويُحفظ في هذا المتصفح. لا يُرسل أي من بياناتك. متابعة؟`)) return true;
      run(P, 'تنزيل النماذج', async () => { await download(kinds); await refreshAvail(); toast('اكتمل التنزيل؛ النماذج تعمل الآن دون إنترنت في هذا المتصفح'); }); return true; }
    if (a === 'clear') { if (!confirm('حذف النماذج المخزنة في هذا المتصفح؟')) return true; run(P, 'حذف', async () => { await IDB.clear(); R.idbKeys.clear(); Object.keys(R.pipes).forEach(k => { if (!have(k)) delete R.pipes[k]; }); }); return true; }
    if (a === 'bench') { run(P, 'قياس السرعة', () => bench(P)); return true; }
    if (a === 'unmask') { U[P].unmask = !U[P].unmask; rerender(); return true; }
    if (a === 'redact') { redactExport(P).catch(e => toast(errAr(e))); return true; }
    if (a === 'sum') { run(P, 'التلخيص', async () => { U[P].sum = await summarize(passagesFor(P), { maxWords: U[P].maxw || 120 }); }); return true; }
    if (a === 'ask') { const q = (document.getElementById(P + '-q') || {}).value || U[P].q || ''; U[P].q = q; if (!q.trim()) { toast('اكتب سؤالاً'); return true; }
      run(P, 'الإجابة', async () => { const ps = passagesFor(P); U[P].ans = await ask(q, ps, { vecs: await vecsFor(P, ps) }); }); return true; }
    if (a === 'ner') { run(P, 'استخراج الأسماء', () => doNER(P)); return true; }
    if (a === 'dup') { run(P, 'التقارب الدلالي', () => doDup(P)); return true; }
    if (a === 'sent') { run(P, 'مقارنة المشاعر', doSent); return true; }
    if (a === 'themes') { run(P, 'مقارنة المحاور', doThemes); return true; }
    if (a === 'tner') { run(P, 'فحص الأسماء', doTNER); return true; }
    if (a === 'rw') { const tx = (document.getElementById(P + '-rwtext') || {}).value || ''; U[P].rwText = tx; if (!tx.trim()) { toast('اكتب نصاً'); return true; }
      const how = HOW[(document.getElementById(P + '-rwhow') || {}).value] || HOW.clear; run(P, 'إعادة الصياغة', async () => { U[P].rw = await rewrite(tx, how); }); return true; }
    if (a === 'rwsurvey') { run(P, 'اقتراح صياغة الأسئلة', async () => { const s = MB.api.collect.getSurvey(); const qs = (s.questions || []).filter(q => q.type !== 'consent' && q.text).slice(0, 15); const out = [];
      for (let i = 0; i < qs.length; i++) { guard(); busy(`صياغة السؤال ${i + 1} من ${qs.length}`); out.push({ qid: qs[i].id, text: qs[i].text, sug: await rewrite(qs[i].text, HOW.neutral + '، وأوضح') }); } U[P].survey = out; }); return true; }
    if (t.dataset.aiApply != null) { const x = (U[P].survey || [])[+t.dataset.aiApply]; if (!x) return true; const s = MB.api.collect.getSurvey(); const q = (s.questions || []).find(q => q.id === x.qid); if (q) { q.text = x.sug; MB.api.collect.setSurvey(s); x.applied = true; toast('اعتُمدت الصياغة'); } rerender(); return true; }
    return false;
  }
  function change(t){
    const m = (t.id || '').match(/^(aid|aic|ai)-(.+)$/); if (!m) return false; const P = m[1], a = m[2];
    if (a === 'tier') { R.tier = t.value === 'full' ? 'full' : 'light'; rerender(); return true; }
    if (a === 'device') { R.force = t.value === 'wasm' ? 'wasm' : 'auto'; R.pipes = {}; R.device = null; rerender(); return true; }
    if (a === 'folder') { const n = useFolder(t.files); toast(n ? `قُرئ ${n} ملفاً من مجلد النماذج` : 'لم يُعثر على ملفات نماذج معروفة في المجلد المختار'); rerender(); return true; }
    if (a === 'col') { U.ai.col = +t.value || 0; U.ai.sent = U.ai.themes = U.ai.tner = null; rerender(); return true; }
    if (a === 'meth') { U.ai.meth = t.value; return true; }
    if (a === 'th') { U[P].th = +t.value; return true; }
    if (a === 'maxw') { U[P].maxw = Math.max(40, Math.min(400, +t.value || 120)); return true; }
    if (a === 'q') { U[P].q = t.value; return true; }
    if (a === 'rwtext') { U[P].rwText = t.value; return true; }
    return false;
  }
  function input(t){ const m = (t.id || '').match(/^(aid|aic|ai)-(q|rwtext)$/); if (!m) return false; if (m[2] === 'q') U[m[1]].q = t.value; else U[m[1]].rwText = t.value; return true; }
  function report(P){
    const u = U[P], parts = [];
    if (u.sum && u.sum.bullets.length) parts.push(`<h4>ملخص بالاستشهاد</h4><ul>${u.sum.bullets.map(b => `<li>${esc(b.text)} ${b.cites.map(c => '[' + esc(c) + ']').join(' ')}</li>`).join('')}</ul>`);
    if (u.ans) parts.push(`<h4>سؤال: ${esc(u.q || '')}</h4><p>${u.ans.refused ? 'لا إجابة: ' + esc(u.ans.reason) : esc(u.ans.answer) + ' ' + u.ans.citations.map(c => '[' + esc(c.id) + ']').join(' ')}</p>`);
    if (u.ner) parts.push(`<h4>الأسماء والجهات</h4><p>أشخاص: <span class="num">${u.ner.tally.filter(x => x.type === 'PER').length}</span> · جهات: <span class="num">${u.ner.tally.filter(x => x.type === 'ORG').length}</span> · أماكن: <span class="num">${u.ner.tally.filter(x => x.type === 'LOC').length}</span> (الأسماء محجوبة في التقرير)</p>`);
    if (u.dup) parts.push(`<h4>تقارب المعنى بين الملفات</h4><p>أزواج فوق العتبة <span class="num">${u.dup.threshold}</span>: <span class="num">${u.dup.pairs.length}</span></p>`);
    if (u.sent) parts.push(`<h4>المشاعر: المعجم مقابل الذكاء</h4><p>اتفاق <span class="num">${u.sent.ag.agree == null ? '—' : pf(u.sent.ag.agree * 100) + '%'}</span>، كابا <span class="num">${u.sent.ag.kappa == null ? '—' : f(u.sent.ag.kappa, 2)}</span>، ن = <span class="num">${u.sent.ag.n}</span></p>`);
    if (u.themes) parts.push(`<h4>المحاور: المعجم مقابل الذكاء</h4><ul>${u.themes.rows.map(r => `<li>${esc(r.theme)}: المعجم <span class="num">${r.lex}</span>، الذكاء <span class="num">${r.ai}</span>، كلاهما <span class="num">${r.both}</span></li>`).join('')}</ul>`);
    if (!parts.length) return '';
    const sp = Object.keys(R.speed).map(k => `${CATALOG[k].ar}: ${speedLine(k).replace(/<[^>]+>/g, '')}`).join('؛ ');
    return `<div class="sheet"><h3>الذكاء الاصطناعي المحلي</h3><p class="small"><span class="pill warn">${LBL}</span> نماذج: ${Object.keys(R.pipes).map(k => esc(CATALOG[k].id)).join('، ') || '—'}. الجهاز: ${R.device === 'webgpu' ? 'معالج الرسوميات (WebGPU)' : 'المعالج المركزي (WASM)'}. ${esc(sp)}</p>${parts.join('')}<p class="muted small">نواتج نموذج لغوي صغير يعمل على الجهاز؛ قد تخطئ ولا تُعدّ نتيجة معتمدة.</p></div>`;
  }
  // Auto-probe only over http(s) (a local server); on file:// a missing folder would log an error, so the user picks it instead.
  function probeOnce(){ if (!R.checked && isHttp()) refreshAvail(true).then(() => { if (R.packIdx) rerender(); }).catch(() => {}); }
  function onData(){ const k = S.mode + ':' + (S.mode === 'doc' ? (D && D.name) : S.name) + ':' + (S.n || 0); if (k !== ctxKey) { ctxKey = k; const P = PFX[S.mode]; if (P) U[P] = { maxw: U[P].maxw, th: U[P].th }; } }

  if (typeof addModule === 'function') {
    const tail = 'يفترض توفّر النماذج على الجهاز؛ لا يتحقق من صحة ما يكتبه النموذج، ويعرض الأدلة لتتحقق منها بنفسك.';
    addModule({ id: 'ai', label: 'الذكاء الاصطناعي', mode: 'table', render(){ onData(); probeOnce(); return tableTab() + `<p class="muted small">${tail}</p>`; }, click, change, input, onAnalyze(){ onData(); }, report: () => report('ai') });
    addModule({ id: 'aid', label: 'الذكاء الاصطناعي', mode: 'doc', render(){ onData(); probeOnce(); return docTab('aid') + `<p class="muted small">${tail}</p>`; }, click: () => false, change: () => false, onAnalyzeDoc(){ onData(); }, report: () => report('aid') });
    addModule({ id: 'aic', label: 'الذكاء الاصطناعي', mode: 'corpus', render(){ onData(); probeOnce(); return docTab('aic') + `<p class="muted small">${tail}</p>`; }, click: () => false, change: () => false, report: () => report('aic') });
  }
  if (typeof MB !== 'undefined' && MB.api) MB.api.ai = { status, ready, ner, embed, similar, summarize, ask, sentiment, rewrite, cancel, refresh: refreshAvail, useFolder, download, label: LBL };
  if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(() => { refreshAvail(false).then(() => { if (S && ['table', 'doc', 'corpus'].includes(S.mode) && typeof cur !== 'undefined' && /^ai/.test(cur)) rerender(); }).catch(() => {}); }, 0);
  if (typeof module !== 'undefined' && module.exports) module.exports = { autoCite, cleanGen, sentLabel, workerMain, CATALOG, SIZES, PACKS, PACK_ROOT, packFiles, packIndex, cacheKey, folderKey, makeCache, chunkText, passagesFromBlocks, groupEntities, dedupeEntities, maskText, maskName, tallyEntities, cosine, retrieve, similarPairs, parseCitations, stripCites, parseBullets, overlap, askPrompt, summaryPrompt, pickCentral, llmLabel, agreement, LBL, REFUSAL };
})();
