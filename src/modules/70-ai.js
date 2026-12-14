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
  const PACKS = { light: ['ner', 'embed', 'sentiment', 'llmLight'], full: ['llmFull'], mobile: ['ner', 'embed', 'sentiment'], 'mobile-llm': ['llmLight'] };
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
    return [{ role: 'system', content: `أنت مساعد يجيب بالعربية الفصحى من النصوص المعطاة فقط. اكتب الإجابة نفسها في جملة كاملة قصيرة (لا تكتفِ برقم المقطع)، ثم اذكر بعدها رقم المقطع الذي أخذتها منه بين قوسين مربعين، مثل: «تُصرف الرواتب في اليوم الخامس والعشرين [${passages[0] ? passages[0].id : 'P1'}]». لا تضف معلومات من خارج النصوص. إن لم تكن الإجابة موجودة في النصوص فاكتب فقط: ${REFUSAL}.` },
      { role: 'user', content: 'النصوص:\n' + passages.map(p => `[${p.id}] ${p.text}`).join('\n') + `\n\nالسؤال: ${question}\nالإجابة (جملة كاملة ثم رقم المقطع):` }];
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

  /* ================= native desktop tier (GGUF through llama.cpp; see apps/desktop) ================= */
  // Packs of GGUF files for the desktop app, published as raw llama.cpp split parts (each < 2 GiB). `src` = Hugging Face files,
  // `out` = name prefix of the re-split parts. Licences verified on the model cards (2026-12).
  const NATIVE = {
    'qwen2.5-7b': { repo: 'Qwen/Qwen2.5-7B-Instruct-GGUF', src: ['qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf', 'qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf'], out: 'qwen2.5-7b-instruct-q4_k_m', bytes: 4683073632, match: /qwen2\.5-7b-instruct/i, rank: 1, ram: 12,
      licence: 'Apache-2.0 (Qwen/Qwen2.5-7B-Instruct)', ar: 'Qwen2.5 بسبعة مليارات معامل (الأدق، أبطأ على المعالج؛ 12 غ.ب ذاكرة أو أكثر)' },
    'qwen3-4b': { repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF', src: ['Qwen3-4B-Instruct-2507-Q4_K_M.gguf'], out: 'qwen3-4b-instruct-2507-q4_k_m', bytes: 2497281120, match: /qwen3-4b-instruct/i, rank: 2, ram: 8,
      licence: 'Apache-2.0 (Qwen/Qwen3-4B-Instruct-2507; GGUF conversion by unsloth)', ar: 'Qwen3 بأربعة مليارات معامل (الافتراضي على المعالج: أسرع بمرتين، يكفيه 8 غ.ب)' },
    'allam-7b': { repo: 'bartowski/ALLaM-AI_ALLaM-7B-Instruct-preview-GGUF', src: ['ALLaM-AI_ALLaM-7B-Instruct-preview-Q4_K_M.gguf'], out: 'allam-7b-instruct-preview-q4_k_m', bytes: 4263194400, match: /allam-7b/i, rank: 3, ram: 12,
      licence: 'Apache-2.0 (humain-ai/ALLaM-7B-Instruct-preview)', ar: 'ALLaM بسبعة مليارات معامل (مدرَّب على العربية)' },
    'qwen2.5-3b': { repo: 'Qwen/Qwen2.5-3B-Instruct-GGUF', src: ['qwen2.5-3b-instruct-q4_k_m.gguf'], out: null, bytes: 2104932768, match: /qwen2\.5-3b-instruct/i, rank: 4, ram: 8, noRedistribute: true,
      licence: 'Qwen RESEARCH LICENSE (non-commercial only) — not shipped in a pack', ar: 'Qwen2.5 بثلاثة مليارات معامل (رخصة بحثية غير تجارية؛ لا نوزّعه)' },
    'qwen2.5-0.5b': { repo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF', src: ['qwen2.5-0.5b-instruct-q4_k_m.gguf'], out: 'qwen2.5-0.5b-instruct-q4_k_m', bytes: 491400032, match: /qwen2\.5-0\.5b-instruct/i, rank: 9, ram: 2,
      licence: 'Apache-2.0 (Qwen/Qwen2.5-0.5B-Instruct)', ar: 'Qwen2.5 بنصف مليار معامل (للاختبار فقط؛ ضعيف)' },
  };
  const NATIVE_PACKS = { native: ['qwen2.5-7b'], 'native-small': ['qwen3-4b'], 'native-arabic': ['allam-7b'], 'native-test': ['qwen2.5-0.5b'] };
  const nativeInfo = m => { const n = String(m && (m.file || m.name) || ''); for (const [k, c] of Object.entries(NATIVE)) if (c.match.test(n)) return { key: k, ...c }; return null; };
  // Default model. Measured here on 4 CPU cores: Qwen3-4B 4.9 tokens/s with 10/10 correct cited answers on our Arabic set,
  // Qwen2.5-7B 2.5 tokens/s and 10/10. So on CPU the 4B model is the default (twice as fast, same Q&A score); with a GPU
  // (Vulkan/CUDA, where speed is not the bottleneck) or by the user's choice the 7B model is used. RAM in bytes when known.
  function pickNative(models, ram, prefer, gpu){
    const ok = (models || []).filter(m => m.complete && m.kind !== 'embed'); if (!ok.length) return null;
    if (prefer) { const p = ok.find(m => m.id === prefer); if (p) return p; }
    const gb = ram ? ram / 1024 ** 3 : null, info = m => nativeInfo(m);
    const fits = ok.filter(m => { const i = info(m); return !gb || !i || i.ram <= gb + 0.5; });
    const pool = fits.length ? fits : ok;
    const rk = i => !i ? 5 : !gpu && i.key === 'qwen3-4b' ? 0 : i.rank;
    return pool.slice().sort((a, b) => rk(info(a)) - rk(info(b)) || b.bytes - a.bytes)[0];
  }

  /* ---- lexical retrieval (used when no embedding model is available) ---- */
  const normAr = s => String(s || '').replace(DIAC, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();
  const STOP = new Set('في من على الى إلى عن مع ما ماذا متى كيف كم هل هو هي هذا هذه ذلك التي الذي الذين او أو ثم قد لا لم لن ان أن إن كان كانت عند بعد قبل كل بين the of and to in is are what how when which a an'.split(' ').map(normAr));
  const terms = s => (normAr(s).match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 1 && !STOP.has(w)).map(w => w.length > 4 && /^(وال|بال|فال|كال)/.test(w) ? w.slice(3) : w.length > 3 && /^(ال|و|ب|ل|ف)/.test(w) ? w.replace(/^(ال|و|ب|ل|ف)/, '') : w);
  // BM25 (k1 1.2, b 0.75) with a light Arabic prefix strip. Returns [{i, score}] best first, score > 0 only.
  function bm25(query, texts, k = 4){
    const docs = texts.map(terms), N = docs.length, avg = docs.reduce((a, d) => a + d.length, 0) / (N || 1), df = new Map();
    docs.forEach(d => new Set(d).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
    const q = [...new Set(terms(query))];
    return docs.map((d, i) => { const tf = new Map(); d.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); let s = 0;
      for (const w of q) { const f0 = tf.get(w) || [...tf.keys()].filter(x => x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x))).reduce((a, x) => a + tf.get(x) * 0.7, 0); if (!f0) continue;
        const n = df.get(w) || 1, idf = Math.log(1 + (N - n + 0.5) / (n + 0.5)); s += idf * f0 * 2.2 / (f0 + 1.2 * (0.25 + 0.75 * d.length / (avg || 1))); }
      return { i, score: s }; }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }

  /* ---- Arabic text tools: prompts and parsers ---- */
  const SYS_AR = 'أنت محرر لغوي عربي دقيق. اكتب بالعربية الفصحى. لا تضف معلومات غير موجودة في النص.';
  const TOOL_PROMPTS = {
    correct: t => [{ role: 'system', content: 'أنت مدقق لغوي عربي. صحّح الأخطاء الإملائية والنحوية وعلامات الترقيم فقط، مثل الهمزات والتاء المربوطة والألف المقصورة والإعراب الظاهر. لا تغيّر الأسلوب ولا الكلمات الصحيحة ولا المعنى ولا ترتيب الجمل. أعد النص المصحح كاملاً فقط دون أي شرح.' }, { role: 'user', content: t }],
    formal: t => [{ role: 'system', content: SYS_AR + ' أعد صياغة النص بلغة رسمية مهنية مع الحفاظ على كل المعلومات. أعد النص فقط.' }, { role: 'user', content: t }],
    simple: t => [{ role: 'system', content: SYS_AR + ' أعد صياغة النص بلغة بسيطة واضحة لقارئ عام، بجمل قصيرة، مع الحفاظ على كل المعلومات. أعد النص فقط.' }, { role: 'user', content: t }],
    toEn: t => [{ role: 'system', content: 'Translate the Arabic text into clear, faithful English. Keep numbers, names and structure. Output only the translation.' }, { role: 'user', content: t }],
    toAr: t => [{ role: 'system', content: 'ترجم النص إلى العربية الفصحى ترجمة أمينة واضحة. حافظ على الأرقام والأسماء والبنية. أعد الترجمة فقط.' }, { role: 'user', content: t }],
    facts: t => [{ role: 'system', content: 'استخرج من النص الكيانات والحقائق الأساسية في جدول. كل سطر بالشكل: النوع | القيمة | الجملة الدالة من النص. الأنواع: شخص، جهة، مكان، تاريخ، رقم، حقيقة. انسخ القيمة كما وردت في النص. لا تكتب شيئاً غير موجود في النص ولا تكتب عنواناً للجدول.' }, { role: 'user', content: t }],
    dialect: t => [{ role: 'system', content: 'صنّف لغة النص. أجب بثلاثة أسطر فقط:\nاللهجة: واحدة من (فصحى، خليجية، مصرية، شامية، عراقية، مغاربية، سودانية، يمنية، مختلطة)\nالسجل: واحد من (رسمي، شبه رسمي، عامي)\nالدليل: كلمات أو تراكيب من النص تدل على ذلك' }, { role: 'user', content: t }],
    questions: (t, n = 6) => [{ role: 'system', content: `اكتب ${n} أسئلة متنوعة بالعربية الفصحى يمكن الإجابة عنها من النص وحده (فهم، وتفاصيل، واستنتاج). كل سؤال في سطر مستقل مرقّم وينتهي بعلامة استفهام، وبعده بين قوسين مربعين الإجابة المختصرة من النص.` }, { role: 'user', content: t }],
    summary: t => [{ role: 'system', content: 'لخّص النص بالعربية الفصحى في نقاط قصيرة، كل نقطة سطر يبدأ بشرطة. لا تضف شيئاً غير موجود في النص.' }, { role: 'user', content: t }],
  };
  // Words with character offsets (whitespace is kept from the original when changes are applied).
  function words(text){ const out = [], re = /\S+/g; let m; while ((m = re.exec(text))) out.push({ w: m[0], s: m.index, e: m.index + m[0].length }); return out; }
  // Word-level diff (LCS) between an original and a corrected text -> hunks {s,e (chars in original), del, ins}.
  function wordDiff(a, b){
    const A = words(a), B = words(b).map(x => x.w), n = A.length, m = B.length;
    if (n * m > 4e6) return [{ s: 0, e: a.length, del: a, ins: b, big: true }];
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i].w === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const hunks = []; let i = 0, j = 0, cur = null;
    const flush = () => { if (!cur) return; const del = A.slice(cur.i0, i), ins = B.slice(cur.j0, j);
      hunks.push(del.length ? { s: del[0].s, e: del[del.length - 1].e, del: del.map(x => x.w).join(' '), ins: ins.join(' ') } : { s: i < n ? A[i].s : a.length, e: i < n ? A[i].s : a.length, del: '', ins: ins.join(' '), insert: true, atEnd: i >= n }); cur = null; };
    while (i < n || j < m) {
      if (i < n && j < m && A[i].w === B[j]) { flush(); i++; j++; continue; }
      if (!cur) cur = { i0: i, j0: j };
      if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) j++; else i++;
    }
    flush(); return hunks;
  }
  // Applies the accepted hunks (indices into `hunks`) to the original text.
  function applyHunks(text, hunks, accepted){
    let out = text; const acc = accepted instanceof Set ? accepted : new Set(accepted || hunks.map((_, i) => i));
    hunks.map((h, i) => ({ h, i })).filter(x => acc.has(x.i)).sort((x, y) => y.h.s - x.h.s || y.i - x.i).forEach(({ h }) => {
      const rep = h.insert ? (h.atEnd ? (h.ins ? ' ' + h.ins : '') : (h.ins ? h.ins + ' ' : '')) : h.ins;
      out = out.slice(0, h.s) + rep + out.slice(h.e); });
    return out;
  }
  // "النوع | القيمة | الدليل" lines (markdown tables too) -> rows; the header and separator lines are skipped.
  function parsePipeTable(out, cols = 3){
    return String(out || '').split(/\n+/).map(l => l.trim().replace(/^\||\|$/g, '')).filter(l => l.includes('|') && !/^[\s|:-]+$/.test(l))
      .map(l => l.split('|').map(c => c.replace(/\*\*/g, '').trim())).filter(r => r.length >= 2 && !/^(النوع|type)$/i.test(r[0]))
      .map(r => r.slice(0, cols).concat(Array(Math.max(0, cols - r.length)).fill('')));
  }
  // Does a value occur in the source text (ignoring diacritics, hamza forms and Arabic-Indic digits)?
  const digits = s => String(s || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const inSource = (v, src) => { const a = normAr(digits(v)).replace(/\s+/g, ' ').trim(); return !!a && normAr(digits(src)).replace(/\s+/g, ' ').includes(a); };
  const DIALECTS = ['فصحى', 'خليجية', 'مصرية', 'شامية', 'عراقية', 'مغاربية', 'سودانية', 'يمنية', 'مختلطة'], REGISTERS = ['شبه رسمي', 'رسمي', 'عامي'];
  function parseDialect(out){
    const s = String(out || ''), line = k => { const m = s.match(new RegExp(k + '\\s*[:：]\\s*(.+)')); return m ? m[1].trim() : ''; };
    const d = line('اللهجة'), r = line('السجل'), pick = (x, list) => list.find(v => normAr(x).includes(normAr(v))) || null;
    return { dialect: pick(d || s, DIALECTS) || (/الفصحى/.test(s) ? 'فصحى' : null), register: pick(r || s, REGISTERS), evidence: line('الدليل'), raw: s };
  }
  function parseQuestions(out){
    return String(out || '').split(/\n+/).map(l => l.replace(/\*\*/g, '').replace(/^\s*(?:[-*•]|\d+[.)-]|[٠-٩]+[.)-])\s*/, '').trim()).filter(l => /[?؟]/.test(l))
      .map(l => { const m = l.match(/^(.*?[?؟])\s*(?:[\[(（](.*?)[\])）])?\s*$/); return m ? { q: m[1].trim(), a: (m[2] || '').trim() } : { q: l, a: '' }; });
  }
  // Aggregated statistics only (never rows): what is sent to the model to explain the results of a table.
  function statsDigest(A, S){
    if (!A || !S) return { lines: [], text: '' };
    const L = [], r3 = x => x == null || !isFinite(x) ? '—' : (Math.round(x * 1000) / 1000).toString(), pp = x => x == null ? '—' : x < 0.001 ? '< 0.001' : r3(x);
    L.push(`عدد الاستجابات: ${S.n}`);
    if (A.q) L.push(`نسبة الخلايا المفقودة في الأسئلة المغلقة: ${r3(100 * A.q.missRate)}%`);
    if (A.rel) L.push(`الاتساق الداخلي (ألفا كرونباخ) لعدد ${A.rel.k} بنود: ${r3(A.rel.alpha)} (ن = ${A.rel.n})`);
    if (A.nps) L.push(`صافي نقاط الترويج لـ «${A.nps.name}»: ${r3(A.nps.score)} (فترة ثقة 95%: ${r3(A.nps.lo)} إلى ${r3(A.nps.hi)}، ن = ${A.nps.n})`);
    (A.scan || []).slice(0, 8).forEach(t => {
      let s = `${t.test} بين «${t.a}» و«${t.b}»: ${t.line}؛ p المعدّلة (بنجاميني–هوخبرغ) = ${pp(t.padj)}؛ حجم الأثر ${t.esName || ''} ${t.esL || ''}`;
      if (t.detail && t.detail.kind === 'groups') s += '؛ المتوسطات: ' + t.detail.rows.filter(g => g.n >= 5).slice(0, 6).map(g => `${g.g} = ${r3(g.mean)} (ن ${g.n})`).join('، ');
      if (t.warn) s += `؛ تنبيه: ${t.warn}`; L.push(s); });
    const I = A.ins || {}; [['cn', 'استنتاج'], ['st', 'قوة'], ['wk', 'ضعف'], ['df', 'خلل']].forEach(([k, n]) => (I[k] || []).slice(0, 6).forEach(x => L.push(`${n}: ${x.t}`)));
    return { lines: L, text: L.join('\n') };
  }
  const explainPrompt = digest => [{ role: 'system', content: 'أنت إحصائي يشرح النتائج لمدير غير متخصص بالعربية الفصحى البسيطة. اكتب من 5 إلى 8 نقاط قصيرة تبدأ بشرطة. استخدم فقط الأرقام الواردة في الملخص ولا تخترع أرقاماً. فرّق بين الدلالة الإحصائية والأهمية العملية (حجم الأثر)، ونبّه إلى أن الارتباط لا يعني السببية، واذكر أهم تحفظ. لا تذكر معلومات غير موجودة.' },
    { role: 'user', content: 'ملخص النتائج الإحصائية:\n' + digest + '\n\nالشرح في نقاط:' }];
  const NUM = /\d+(?:[.,٫]\d+)?/g;
  // Numbers the model wrote that do not appear in the digest (after rounding to the shown precision): a hallucination check.
  function numbersNotIn(out, digest){
    const have = (digits(digest).match(NUM) || []).map(x => +x.replace(/[,٫]/, '.'));
    return [...new Set((digits(out).match(NUM) || []))].filter(x => { const v = +x.replace(/[,٫]/, '.'); if (v <= 10 && Number.isInteger(v)) return false;
      const dp = (x.split(/[.,٫]/)[1] || '').length, tol = 0.5 * Math.pow(10, -dp) + 1e-9; return !have.some(h => Math.abs(h - v) <= tol || Math.abs(100 * h - v) <= tol); });
  }
  const themesPrompt = (answers, k = 6) => [{ role: 'system', content: `أنت باحث يحلّل إجابات مفتوحة لاستبيان. اقترح من 3 إلى ${k} محاور (موضوعات) تغطي معظم الإجابات. كل محور في سطر مرقّم بالشكل: رقم. اسم المحور القصير: وصف في جملة. لا تكتب شيئاً آخر.` },
    { role: 'user', content: 'الإجابات:\n' + answers.map((a, i) => `- ${a}`).join('\n') }];
  function parseThemes(out){
    return String(out || '').split(/\n+/).map(l => l.replace(/\*\*/g, '').trim()).map(l => l.match(/^\s*(?:\d+|[٠-٩]+)\s*[.)\-:]\s*([^:：\n]{2,60})(?:[:：]\s*(.*))?$/)).filter(Boolean)
      .map((m, i) => ({ id: i + 1, name: m[1].trim(), desc: (m[2] || '').trim() })).slice(0, 10);
  }
  const codePrompt = (themes, answers) => [{ role: 'system', content: 'صنّف كل إجابة في المحور الأنسب من القائمة. أجب بسطر لكل إجابة بالشكل: رقم الإجابة: رقم المحور. استخدم 0 إن لم تناسب أي محور. لا تكتب شرحاً.\nالمحاور:\n' + themes.map(t => `${t.id}. ${t.name}${t.desc ? ': ' + t.desc : ''}`).join('\n') + '\n0. أخرى' },
    { role: 'user', content: answers.map((a, i) => `${i + 1}: ${a}`).join('\n') }];
  // "3: 2" lines -> Map(answerIndex 0-based -> theme id). Invalid ids become 0 (other); missing answers stay unset.
  function parseCodes(out, nAnswers, themeIds){
    const ok = new Set([0, ...themeIds]), m = new Map();
    for (const l of digits(out).split(/\n+/)) { const x = l.match(/^\s*(\d+)\s*[:\-–=)]\s*(\d+)/); if (!x) continue; const i = +x[1] - 1, t = +x[2]; if (i >= 0 && i < nAnswers && !m.has(i)) m.set(i, ok.has(t) ? t : 0); }
    return m;
  }

  /* ================= runtime (browser only) ================= */
  const R = { lib: null, device: null, gpu: null, pipes: {}, loading: {}, folder: new Map(), idbKeys: new Set(), server: null, packIdx: null, speed: {}, dl: null, cancel: false, stop: null, tier: 'light', force: 'auto', checked: false, err: '', provider: null, policy: null, backend: 'auto',
    native: { models: [], st: null, loaded: null, info: null, pick: null, err: '', speed: null, loading: null } };
  const KIND_OF = k => k === 'llm' ? (R.tier === 'full' ? 'llmFull' : 'llmLight') : k;
  const IDB = {
    db: null,
    open(){ if (this.db) return this.db; this.db = new Promise((ok, no) => { if (typeof indexedDB === 'undefined') return no(new Error('no idb')); const r = indexedDB.open('mostabeen-ai', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); this.db.catch(() => { this.db = null; }); return this.db; },
    async tx(mode, fn){ const db = await this.open(); return new Promise((ok, no) => { const t = db.transaction('files', mode), s = t.objectStore('files'); let res; const r = fn(s); if (r) r.onsuccess = () => { res = r.result; }; t.oncomplete = () => ok(res); t.onerror = () => no(t.error); t.onabort = () => no(t.error); }); },
    get(k){ return this.tx('readonly', s => s.get(k)); }, put(k, v){ return this.tx('readwrite', s => s.put(v, k)); }, keys(){ return this.tx('readonly', s => s.getAllKeys()); }, clear(){ return this.tx('readwrite', s => s.clear()); }
  };
  const isHttp = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  async function lookup(k){
    if (R.provider && R.provider.keys.has(k)) { try { const b = await R.provider.get(k); if (b) return b instanceof Blob ? b : new Blob([b]); } catch (e) {} }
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
    if (probe && !R.checked && typeof window !== 'undefined' && window.Capacitor) R.checked = true;
    if (probe && !R.checked) { R.checked = true;
      // A pack unzipped next to the app announces itself through ai-models/index.js (a script works even from file://).
      try { if (!window.MB_AI_PACK) await addScript(PACK_ROOT + '/index.js'); } catch (e) {}
      R.packIdx = window.MB_AI_PACK || null;
      if (R.packIdx && isHttp()) { R.server = new Set(); Object.values(R.packIdx.models || {}).forEach(m => Object.keys(m.files || {}).forEach(f => R.server.add(m.id + '/' + f))); }
    }
    await gpuOK();
  }
  function have(kind){ const c = CATALOG[kind]; return c.files.every(f => { const k = c.id + '/' + f; return (R.provider && R.provider.keys.has(k)) || R.folder.has(k) || R.idbKeys.has(k) || (R.server && R.server.has(k)); }); }
  function where(kind){ const c = CATALOG[kind], k = c.id + '/' + c.files[c.files.length - 1]; return R.provider && R.provider.keys.has(k) ? 'ذاكرة التطبيق' : R.folder.has(k) ? 'المجلد المختار' : R.idbKeys.has(k) ? 'مخزن المتصفح' : R.server && R.server.has(k) ? 'مجلد ai-models' : null; }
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
  /* ---- native backend (desktop app): window.mostabeenNative.ai ---- */
  const NB = () => { try { const n = typeof window !== 'undefined' && window.mostabeenNative, a = n && n.ai; return a && typeof a.generate === 'function' && typeof a.models === 'function' ? a : null; } catch (e) { return null; } };
  async function nativeRefresh(){
    const nb = NB(); if (!nb) return null;
    try { R.native.models = await nb.models() || []; R.native.st = await nb.status(); R.native.err = ''; } catch (e) { R.native.err = String(e && e.message || e); }
    return R.native;
  }
  const nativeChat = () => (R.native.models || []).filter(m => m.complete && m.kind !== 'embed');
  // Native is used when the bridge exists, a chat model is on disk, and the user did not force the browser tier.
  const useNative = () => !!NB() && R.backend !== 'browser' && nativeChat().length > 0;
  async function ensureNative(){
    const nb = NB(); if (!nb) throw Object.assign(new Error('no native'), { ar: 'المحرك المحلي متاح في تطبيق سطح المكتب فقط.' });
    if (!R.native.models.length) await nativeRefresh();
    const ram = R.native.st && R.native.st.totalMem, m = pickNative(R.native.models, ram, R.native.pick, R.native.st && R.native.st.gpu);
    if (!m) throw Object.assign(new Error('no gguf'), { ar: 'لا يوجد نموذج GGUF في مجلد النماذج. اختر المجلد من زر «اختر مجلد نماذج GGUF».' });
    if (R.native.loaded === m.id) return m;
    if (R.native.loading) return R.native.loading;
    return (R.native.loading = (async () => {
      const i = nativeInfo(m); busy(`جارٍ تحميل ${i ? i.ar : esc(m.name)} في الذاكرة…`);
      const t0 = Date.now(); R.native.info = await nb.load(m.id); R.native.loaded = m.id; R.native.info.loadMs = R.native.info.loadMs || Date.now() - t0;
      try { R.native.st = await nb.status(); } catch (e) {} return m;
    })().finally(() => { R.native.loading = null; }));
  }
  async function generateNative(messages, max, onToken, temperature = 0){
    await ensureNative(); const nb = NB(), t0 = Date.now(); let first = 0;
    const r = await nb.generate({ messages, maxTokens: max, temperature }, (text, n) => { if (!first) first = Date.now(); busy(`النموذج المحلي يكتب… ${n} وحدة نصية`); const f = onToken || R.onToken; if (f) f(cleanGen(text)); });
    const s = R.native.speed = R.native.speed || { calls: 0, toks: 0, genMs: 0 };
    s.calls++; s.last = r.tokPerSec || null; s.ttft = r.promptMs != null ? r.promptMs : (first ? first - t0 : null); if (r.tokPerSec && r.tokens > 1) { s.toks += r.tokens - 1; s.genMs += 1000 * (r.tokens - 1) / r.tokPerSec; }
    if (r.cancelled) throw Object.assign(new Error('cancelled'), { ar: 'أُلغيت العملية.' });
    return cleanGen(r.text);
  }
  const backendName = () => useNative() ? 'native' : R.tier === 'full' ? 'browser-full' : 'browser-light';
  // onToken(text so far) streams partial output to the page. opts.temperature applies to the native tier.
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
  const withLangRule = ms => ms.map((m, i) => i === 0 && m.role === 'system' ? { ...m, content: m.content + ' اكتب بلغة المطلوب فقط (العربية ما لم يُطلب غيرها)، ولا تستخدم الصينية أو أي لغة أخرى إطلاقاً.' } : m);
  async function generate(messages, max = 200, onToken, opts = {}){
    if (R.policy && R.policy.llm === false) throw Object.assign(new Error('llm disabled'), { ar: R.policy.reason || 'النموذج اللغوي غير متاح على هذا الجهاز.' });
    if (NB() && R.backend !== 'browser' && !R.native.models.length) await nativeRefresh();
    if (useNative()) { guard(); const out = await generateNative(messages, max, onToken, opts.temperature || 0);
      // Qwen models sometimes switch to Chinese mid-answer (seen once in 20 Arabic summaries with Qwen2.5-7B); retry once with an explicit rule.
      if (!CJK.test(out) || opts.retried) return out;
      return generate(withLangRule(messages), max, onToken, { ...opts, retried: true }); }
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
    if (NB() && !R.native.models.length) await nativeRefresh();
    const budget = opts.budget || (useNative() ? 9000 : R.tier === 'full' ? 3200 : 1200); let used = ps;
    if (ps.reduce((a, p) => a + p.text.length, 0) > budget) {
      if (have('embed')) { const v = await embed(ps.map(p => p.text), { kind: 'passage' }); used = pickCentral(v, null, ps.map(p => p.text.length), budget).map(i => ps[i]); }
      else used = spread(ps, budget); }
    busy('النموذج اللغوي يلخّص…'); const out = await generate(summaryPrompt(used, opts.maxWords || 120, opts.lang), Math.round((opts.maxWords || 120) * 2.6));
    const bullets = parseBullets(out, used.map(p => p.id)).map(b => autoCite(b, used)).map(b => ({ ...b, grounded: b.cites.length ? overlap(b.text, b.cites.map(id => (used.find(p => p.id === id) || {}).text)) : 0 }));
    return { bullets, raw: out, passages: ps, used: used.map(p => p.id), coverage: used.length / ps.length };
  }
  // Without an embedding model: passages evenly spread over the document within the budget (document order kept).
  function spread(ps, budget){ const tot = ps.reduce((a, p) => a + p.text.length, 0), step = Math.max(1, tot / budget), out = []; let used = 0;
    for (let i = 0; i < ps.length && used < budget; i += step) { const p = ps[Math.floor(i)]; if (!out.includes(p)) { out.push(p); used += p.text.length; } } return out; }
  async function ask(question, passages, opts = {}){
    const ps = normPassages(passages); if (!ps.length || !String(question || '').trim()) return { answer: null, refused: true, reason: 'لا نصوص أو لا سؤال', citations: [] };
    if (NB() && !R.native.models.length) await nativeRefresh();
    if (!have('embed') && !opts.vecs) {   // lexical retrieval (BM25) when no embedding model is available (e.g. desktop with GGUF only)
      const top = bm25(question, ps.map(p => p.text), opts.k || (useNative() ? 6 : 4));
      if (!top.length) return { answer: null, refused: true, reason: 'لا يشترك أي مقطع مع كلمات السؤال (بحث لفظي؛ نموذج التضمين غير متوفر)', citations: [], retrieved: [] };
      return answerFrom(question, ps, top.map(t => ({ i: t.i, score: t.score })), opts, 'lexical');
    }
    const vq = (await embed([question]))[0], vp = opts.vecs || await embed(ps.map(p => p.text), { kind: 'passage' });
    const top = retrieve(vq, vp, opts.k || 4), minSim = opts.minSim != null ? opts.minSim : 0.75;
    if (!top.length || top[0].score < minSim) return { answer: null, refused: true, reason: `لم يُعثر على مقطع قريب من السؤال (أعلى تشابه ${top[0] ? top[0].score.toFixed(2) : '—'} أقل من ${minSim})`, citations: [], retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
    return answerFrom(question, ps, top, opts, 'semantic');
  }
  async function answerFrom(question, ps, top, opts, how){
    const ctx = top.map(t => ps[t.i]); const out = await generate(askPrompt(question, ctx), opts.max || 160);
    const cites = parseCitations(out, ctx.map(p => p.id)), refusedByModel = /لا\s*(?:توجد|يوجد)\s*(?:أي\s*)?إجابة|ليست? (?:الإجابة )?موجودة/.test(out);
    const citations = cites.map(id => { const p = ctx.find(x => x.id === id); return { id, text: p.text, source: p.source, page: p.page }; });
    if (!refusedByModel && cites.length && stripCites(out).replace(/[^\p{L}\p{N}]/gu, '').length < 2) {   // the model only pointed at a passage
      return { answer: 'أشار النموذج إلى المقطع دون أن يصوغ إجابة؛ اقرأ المقطع المستشهد به.', citeOnly: true, raw: out, refused: false, retrieval: how, citations: cites.map(id => { const p = ctx.find(x => x.id === id); return { id, text: p.text, source: p.source, page: p.page }; }), grounded: 1, retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) }; }
    if (refusedByModel || !cites.length) return { answer: null, refused: true, reason: refusedByModel ? 'النموذج لم يجد الإجابة في المقاطع المسترجعة' : 'الإجابة لم تستشهد بأي مقطع فرُفضت', raw: out, citations: [], retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
    return { answer: stripCites(out), raw: out, refused: false, citations, retrieval: how, grounded: overlap(stripCites(out), citations.map(c => c.text)), retrieved: top.map(t => ({ id: ps[t.i].id, score: t.score })) };
  }
  // Faithful translation, chunked for long texts. to: 'ar' | 'en'.
  async function translate(text, to = 'ar'){
    const k = to === 'en' ? 'toEn' : 'toAr', cs = chunkText(String(text || ''), useNative() ? 2400 : 900), out = [];
    for (const c of cs) { guard(); out.push(await generate(TOOL_PROMPTS[k](c.text), Math.min(2048, Math.round(c.text.length * 1.1) + 64))); }
    return out.join('\n');
  }
  async function rewrite(text, instruction){
    return await generate([{ role: 'system', content: 'أعد صياغة النص بالعربية الفصحى وفق التعليمات. أعد النص المعاد صياغته فقط دون شرح.' }, { role: 'user', content: `التعليمات: ${instruction || 'اجعل الصياغة أوضح وأكثر حياداً'}\nالنص: ${String(text || '').slice(0, 1500)}` }], 160);
  }
  function status(){
    const kinds = Object.keys(CATALOG).map(k => ({ kind: k, id: CATALOG[k].id, available: have(k), where: where(k), loaded: !!R.pipes[k], bytes: SIZES[k], speed: R.speed[k] || null }));
    return { device: R.device, webgpu: R.gpu, tier: R.tier, runtime: !!(WK.lanes.enc.w || WK.lanes.llm.w), models: kinds, pack: R.packIdx ? R.packIdx.tier : null, folderFiles: R.folder.size,
      backend: backendName(), policy: R.policy, native: NB() ? { models: R.native.models, loaded: R.native.loaded, info: R.native.info, status: R.native.st, speed: R.native.speed, error: R.native.err } : null };
  }
  const ready = kind => { try { if (R.policy && R.policy.llm === false && (kind === 'llm' || /^llm/.test(kind || ''))) return false; if ((!kind || kind === 'llm') && useNative()) return true; if (!kind) return Object.keys(CATALOG).some(have); const k = KIND_OF(kind); return !!CATALOG[k] && have(k); } catch (e) { return false; } };
  function useFileProvider(keys, get){ R.provider = { keys: new Set(keys || []), get }; return R.provider.keys.size; }
  function setPolicy(p){ R.policy = p && typeof p === 'object' ? { llm: p.llm !== false, reason: String(p.reason || '') } : null; rerender(); return R.policy; }
  const cancel = () => { killWorker(); if (R.dl && R.dl.ctrl) R.dl.ctrl.abort(); const nb = NB(); if (nb) nb.cancel().catch(() => {}); };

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
        <span>الجهاز المستخدم: <b>${esc(useNative() ? 'المحرك الأصلي (llama.cpp)' : dev)}</b></span></div>
      ${nativePanel(P)}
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

  /* ---- native (desktop) panel ---- */
  function nativePanel(P){
    const nb = NB();
    if (!nb) return `<p class="muted small">تطبيق مستبين لسطح المكتب (ويندوز ولينكس) يشغّل نماذج أكبر وأقوى بالعربية (Qwen2.5 بسبعة مليارات معامل) بسرعة المعالج الأصلية ومعالج الرسوميات، من ملفات GGUF على جهازك.</p>`;
    const n = R.native, st = n.st || {}, ms = n.models || [], chat = ms.filter(m => m.kind !== 'embed'), cur = pickNative(ms, st.totalMem, n.pick, st.gpu);
    const gpu = st.gpu ? `${String(st.gpu).toUpperCase()}${st.gpuNames && st.gpuNames.length ? ' — ' + esc(st.gpuNames.join('، ')) : ''}` : st.running === false || st.gpu == null ? 'يُحدَّد عند تحميل النموذج' : 'المعالج المركزي فقط (لا يوجد معالج رسوميات مدعوم)';
    const sp = n.speed, tps = sp && sp.genMs ? sp.toks / (sp.genMs / 1000) : null;
    return `<div class="paper" id="${P}-native"><h4>المحرك الأصلي على هذا الحاسوب (llama.cpp)</h4>
      <div class="row small"><label style="max-width:100%">الخلفية <select id="${P}-backend" style="max-width:100%"><option value="auto"${R.backend !== 'browser' ? ' selected' : ''}>المحرك الأصلي إن وُجد نموذج (أسرع وأقوى)</option><option value="browser"${R.backend === 'browser' ? ' selected' : ''}>نماذج المتصفح فقط</option></select></label>
      ${chat.length ? `<label style="max-width:100%">النموذج <select id="${P}-nmodel" style="max-width:100%">${chat.map(m => { const i = nativeInfo(m); return `<option value="${esc(m.id)}"${cur && cur.id === m.id ? ' selected' : ''}${m.complete ? '' : ' disabled'}>${esc(i ? i.ar : m.name)} — ${fmtBytes(m.bytes)}${m.complete ? '' : ' (ناقص ' + m.missing + ' جزء)'}</option>`; }).join('')}</select></label>` : ''}</div>
      <div class="row"><button id="${P}-nfolder" type="button">اختر مجلد نماذج GGUF</button><button id="${P}-nload" type="button"${chat.some(m => m.complete) ? '' : ' disabled'}>حمّل النموذج الآن</button><button id="${P}-nrefresh" type="button">أعد الفحص</button></div>
      <p class="small" style="overflow-wrap:anywhere">الحالة: ${n.loaded ? `<span class="pill ok" style="white-space:normal;max-width:100%">محمَّل: ${esc((nativeInfo(ms.find(m => m.id === n.loaded) || {}) || {}).ar || n.loaded)}</span>` : chat.length ? '<span class="pill">غير محمَّل؛ يُحمَّل عند أول استخدام</span>' : '<span class="pill warn">لم يُعثر على نموذج GGUF</span>'}
        · الجهاز: <b>${gpu}</b>${n.info && n.info.gpuLayers ? ` (طبقات على معالج الرسوميات: <span class="num">${n.info.gpuLayers}</span>)` : ''}${st.cpuCores ? ` · أنوية المعالج: <span class="num">${st.cpuCores}</span>` : ''}${st.totalMem ? ` · الذاكرة: <span class="num">${(st.totalMem / 1024 ** 3).toFixed(1)}</span> غ.ب` : ''}</p>
      <p class="small">السرعة المقيسة هنا: ${tps ? `<span class="stat">${tps.toFixed(1)}</span> وحدة نصية/ث` : '<span class="muted">لم تُقس بعد</span>'}${sp && sp.ttft != null ? ` · زمن أول وحدة <span class="stat">${(sp.ttft / 1000).toFixed(2)}</span> ث` : ''}${n.info && n.info.loadMs ? ` · زمن التحميل <span class="stat">${(n.info.loadMs / 1000).toFixed(1)}</span> ث` : ''}${n.info && n.info.contextSize ? ` · سياق <span class="num">${n.info.contextSize}</span> وحدة` : ''}</p>
      ${n.err ? `<p class="small"><span class="pill bad">${esc(n.err).slice(0, 200)}</span></p>` : ''}
      <p class="muted small">ضع ملفات GGUF (أو أجزاءها ‎-00001-of-0000N‎ كلها) في مجلد ai-models بجوار البرنامج أو اختر أي مجلد؛ يُتذكّر اختيارك. النموذج يبقى في الذاكرة بين الطلبات، ويُعاد استخدام ما حُسب من السؤال السابق على المستند نفسه. يعمل دون إنترنت.</p></div>`;
  }

  /* ---- Arabic text tools (doc, table, corpus) ---- */
  const TOOLS = [['correct', 'التدقيق الإملائي والنحوي'], ['formal', 'صياغة رسمية'], ['simple', 'صياغة مبسطة'], ['summary', 'تلخيص'], ['toEn', 'ترجمة إلى الإنجليزية'], ['toAr', 'ترجمة إلى العربية'], ['facts', 'الكيانات والحقائق'], ['dialect', 'اللهجة والسجل'], ['questions', 'توليد أسئلة']];
  const toolLimit = () => useNative() ? 12000 : 2500;
  function toolSource(P){
    if (U[P].tText != null) return U[P].tText;
    if (P === 'aid' && D) return D.blocks.map(b => b.text).join('\n').slice(0, toolLimit());
    if (P === 'aic') { const c = MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current(); const it = c && c.items.find(x => x.text && x.type !== 'table' && x.type !== 'skipped'); return it ? it.text.slice(0, toolLimit()) : ''; }
    return '';
  }
  function toolsBox(P){
    const u = U[P], r = u.tool, llmOff = R.policy && R.policy.llm === false;
    if (llmOff) return `<h3>أدوات اللغة العربية</h3><p class="small"><span class="pill warn">${esc(R.policy.reason || 'النموذج اللغوي غير متاح على هذا الجهاز')}</span></p>`;
    let out = '';
    if (r && r.kind === 'correct') {
      const acc = r.acc; out = `${label()}<p class="small">التغييرات المقترحة: <span class="num">${r.hunks.length}</span> · المقبولة: <span class="num">${acc.size}</span>${r.ratio > 0.35 ? ' <span class="pill warn">غيّر النموذج كثيراً من النص؛ ربما أعاد الصياغة لا التصحيح</span>' : ''}</p>
        <div class="row"><button id="${P}-tacc-all" type="button">اقبل الكل</button><button id="${P}-tacc-none" type="button">ارفض الكل</button><button id="${P}-tapply" type="button">ضع النص المصحح في المربع</button><button id="${P}-tsave" type="button">احفظ النص (txt)</button></div>
        <div class="scroll"><table><thead><tr><th>قبل</th><th>بعد</th><th>القرار</th></tr></thead><tbody>${r.hunks.slice(0, 300).map((h, i) => `<tr><td><del>${esc(h.del || '∅')}</del></td><td><ins>${esc(h.ins || '∅')}</ins></td><td><label class="check"><input type="checkbox" id="${P}-thunk-${i}" data-ai-hunk="${i}"${acc.has(i) ? ' checked' : ''}> اقبل</label></td></tr>`).join('') || '<tr><td colspan="3" class="muted">لم يقترح النموذج أي تصحيح.</td></tr>'}</tbody></table></div>`;
    } else if (r && r.kind === 'facts') {
      out = `${label()}<div class="scroll"><table><thead><tr><th>النوع</th><th>القيمة</th><th>الدليل</th><th>في النص؟</th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x[0])}</td><td>${esc(x[1])}</td><td class="small">${esc(x[2])}</td><td>${x.found ? '<span class="pill ok">موجودة حرفياً</span>' : '<span class="pill warn">لم تُوجد حرفياً</span>'}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لم يُخرج النموذج جدولاً قابلاً للقراءة.</td></tr>'}</tbody></table></div><div class="row"><button id="${P}-tcsv" type="button">احفظ الجدول (csv)</button></div>`;
    } else if (r && r.kind === 'dialect') {
      out = `${label()}<p>اللهجة: <b>${esc(r.d.dialect || 'غير محددة')}</b> · السجل: <b>${esc(r.d.register || 'غير محدد')}</b></p>${r.d.evidence ? `<p class="small">الدليل: ${esc(r.d.evidence)}</p>` : ''}<p class="muted small">تصنيف تقريبي من نموذج لغوي؛ النصوص القصيرة والمختلطة يصعب تصنيفها.</p>`;
    } else if (r && r.kind === 'questions') {
      out = `${label()}<ol>${r.qs.map(q => `<li>${esc(q.q)}${q.a ? ` <span class="muted small">— ${esc(q.a)}</span>` : ''}</li>`).join('') || '<li class="muted">لم تُستخرج أسئلة.</li>'}</ol><div class="row"><button id="${P}-tsave" type="button">احفظ الأسئلة (txt)</button></div>`;
    } else if (r && r.text != null) {
      out = `${label()}<div class="paper" ${r.kind === 'toEn' ? 'dir="ltr"' : ''} style="white-space:pre-wrap">${esc(r.text)}</div><div class="row"><button id="${P}-tsave" type="button">احفظ (txt)</button></div>`;
    }
    return `<h3>أدوات اللغة العربية</h3><textarea id="${P}-ttext" rows="6" style="width:100%" aria-label="النص">${esc(toolSource(P))}</textarea>
      <p class="muted small">يُعالج حتى <span class="num">${toolLimit()}</span> حرف${useNative() ? ' بالمحرك الأصلي' : ' في المتصفح (المحرك الأصلي في تطبيق سطح المكتب يعالج أكثر)'}؛ النصوص الطويلة تُقسَّم إلى مقاطع.${r && r.cut ? ' <span class="pill warn">اقتُطع النص</span>' : ''}</p>
      <div class="row">${TOOLS.map(([k, n]) => `<button id="${P}-tool-${k}" type="button">${n}</button>`).join('')}</div>${out}
      <p class="muted small">كل ناتج اقتراح من نموذج لغوي محلي؛ لا يُطبَّق تصحيح إلا بقبولك، وتُعلَّم القيم التي لا توجد حرفياً في النص.</p>`;
  }
  async function runTool(P, kind){
    const el = document.getElementById(P + '-ttext'), src0 = el ? el.value : toolSource(P); U[P].tText = src0;
    if (!src0.trim()) throw Object.assign(new Error('empty'), { ar: 'اكتب نصاً أو افتح مستنداً أولاً.' });
    const lim = toolLimit(), src = src0.slice(0, lim), cut = src0.length > lim;
    const chunks = chunkText(src, useNative() ? 2400 : 900), mx = c => Math.min(2048, Math.round(c.length * (kind === 'toEn' ? 0.9 : 1.1)) + 64);
    if (['correct', 'formal', 'simple', 'toEn', 'toAr'].includes(kind)) {
      const outs = []; for (let i = 0; i < chunks.length; i++) { guard(); busy(`${TOOLS.find(t => t[0] === kind)[1]}: مقطع ${i + 1} من ${chunks.length}`); outs.push(await generate(TOOL_PROMPTS[kind](chunks[i].text), mx(chunks[i].text))); }
      if (kind !== 'correct') { U[P].tool = { kind, text: outs.join('\n\n'), cut }; return; }
      const hunks = []; let changed = 0;
      chunks.forEach((c, i) => wordDiff(c.text, outs[i].trim()).forEach(h => { changed += (h.del ? h.del.split(' ').length : 0) + (h.ins ? h.ins.split(' ').length : 0); hunks.push({ ...h, s: h.s + c.start, e: h.e + c.start }); }));
      U[P].tool = { kind, hunks, acc: new Set(hunks.map((_, i) => i).filter(i => !hunks[i].big)), src, ratio: changed / Math.max(1, 2 * words(src).length), cut }; return;
    }
    const head = chunks.length > 1 && kind !== 'facts' ? src.slice(0, useNative() ? 9000 : 2200) : src;
    if (kind === 'facts') { const rows = []; for (let i = 0; i < chunks.length; i++) { guard(); busy(`استخراج الحقائق: مقطع ${i + 1} من ${chunks.length}`);
        parsePipeTable(await generate(TOOL_PROMPTS.facts(chunks[i].text), 700)).forEach(x => { if (!rows.some(y => y[0] === x[0] && y[1] === x[1])) { x.found = inSource(x[1], src); rows.push(x); } }); }
      U[P].tool = { kind, rows, cut }; return; }
    if (kind === 'dialect') { U[P].tool = { kind, d: parseDialect(await generate(TOOL_PROMPTS.dialect(head.slice(0, 1500)), 120)), cut }; return; }
    if (kind === 'questions') { U[P].tool = { kind, qs: parseQuestions(await generate(TOOL_PROMPTS.questions(head), 600)), cut }; return; }
    if (kind === 'summary') { const s = await summarize(chunkText(src, 700)); U[P].tool = { kind, text: s.bullets.map(b => '- ' + b.text + (b.cites.length ? ' [' + b.cites.join(', ') + ']' : '')).join('\n') || s.raw || '', cut }; }
  }
  function toolSave(P){
    const r = U[P].tool; if (!r) return;
    if (r.kind === 'correct') return saveFile('mostabeen-corrected.txt', applyHunks(r.src, r.hunks, r.acc), 'text/plain');
    if (r.kind === 'questions') return saveFile('mostabeen-questions.txt', LBL + '\n\n' + r.qs.map((q, i) => `${i + 1}. ${q.q}${q.a ? ' [' + q.a + ']' : ''}`).join('\n'), 'text/plain');
    if (r.kind === 'facts') { const q = v => '"' + String(v).replace(/"/g, '""') + '"'; return saveFile('mostabeen-facts.csv', '﻿' + ['النوع,القيمة,الدليل,موجودة حرفياً'].concat(r.rows.map(x => [x[0], x[1], x[2], x.found ? 'نعم' : 'لا'].map(q).join(','))).join('\n'), 'text/csv'); }
    if (r.text != null) return saveFile('mostabeen-ai-text.txt', LBL + '\n\n' + r.text, 'text/plain');
  }

  /* ---- tables: plain-Arabic explanation of the statistics, and AI coding of open answers ---- */
  function tableAIBox(){
    const u = U.ai, e = u.explain, c = u.coding, llmOff = R.policy && R.policy.llm === false;
    if (llmOff) return '';
    const cols = typeof byType === 'function' ? byType('text') : [];
    return `<div class="sheet"><h3>شرح النتائج الإحصائية بلغة بسيطة</h3><button id="ai-explain" type="button">اشرح النتائج</button>
      ${e ? `${label()}<ul>${e.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>${e.bad.length ? `<p class="small"><span class="pill warn">أرقام في الشرح لا توجد في النتائج: ${e.bad.map(esc).join('، ')} — تحقق منها</span></p>` : '<p class="small"><span class="pill ok">كل الأرقام في الشرح موجودة في النتائج</span></p>'}
        <details><summary class="small">ما أُرسل إلى النموذج (ملخص إحصائي فقط، دون أي صف من البيانات)</summary><pre class="small" style="white-space:pre-wrap">${esc(e.digest)}</pre></details>` : ''}
      <p class="muted small">يُرسل إلى النموذج المحلي ملخص النتائج المحسوبة فقط (الاختبارات وأحجام الأثر والاستنتاجات)، ولا يرى أي إجابة فردية. الشرح لا يضيف تحليلاً جديداً.</p></div>
      ${cols.length ? `<div class="sheet"><h3>ترميز الإجابات المفتوحة في محاور</h3><div class="row"><label>عدد المحاور الأقصى <select id="ai-ck">${[4, 6, 8].map(k => `<option value="${k}"${(u.ck || 6) === k ? ' selected' : ''}>${k}</option>`).join('')}</select></label><button id="ai-code" type="button">رمّز الإجابات</button>${c ? '<button id="ai-codecsv" type="button">احفظ الترميز (csv)</button>' : ''}</div>
      ${c ? `${label()}<p class="small">العمود «${esc(c.col)}»: رُمّزت <span class="num">${c.coded}</span> من <span class="num">${c.n}</span> إجابة${c.total > c.n ? ` (عينة أولى من ${c.total})` : ''}.</p>
        <div class="scroll"><table><thead><tr><th>المحور</th><th>العدد</th><th>النسبة</th><th>أمثلة</th></tr></thead><tbody>${c.rows.map(r => `<tr><td><b>${esc(r.name)}</b><div class="muted small">${esc(r.desc)}</div></td><td class="num">${r.count}</td><td><span class="stat">${c.coded ? pf(100 * r.count / c.coded) : '—'}%</span></td><td class="small">${r.ex.map(esc).join('<br>')}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted small">يقترح النموذج المحاور من عينة ثم يصنّف كل إجابة؛ الإجابة قد تحمل أكثر من محور لكنها تُحسب هنا في محور واحد. البيانات الشخصية تُحجب قبل الإرسال. راجع عينة يدوياً قبل الاعتماد.</p></div>` : ''}`;
  }
  async function doExplain(){
    const d = statsDigest(A, S); if (!d.lines.length) throw Object.assign(new Error('no stats'), { ar: 'لا توجد نتائج إحصائية لشرحها.' });
    const out = await generate(explainPrompt(d.text), 700);
    const bullets = String(out).split(/\n+/).map(l => l.replace(/\*\*/g, '').replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(l => l.length > 3);
    U.ai.explain = { bullets, digest: d.text, bad: numbersNotIn(out, d.text) };
  }
  async function doCoding(){
    const cols = byType('text'), col = cols[Math.min(U.ai.col || 0, cols.length - 1)], scr = typeof scrub === 'function' ? scrub : (s => s);
    const all = textsOf(), cap = useNative() ? 400 : 80, xs = all.slice(0, cap).map(t => scr(t).replace(/\s+/g, ' ').slice(0, 300));
    if (xs.length < 3) throw Object.assign(new Error('few'), { ar: 'الإجابات المفتوحة أقل من أن تُرمَّز.' });
    busy('اقتراح المحاور…'); const sample = xs.filter((_, i) => i % Math.max(1, Math.floor(xs.length / 60)) === 0).slice(0, 60);
    const themes = parseThemes(await generate(themesPrompt(sample, U.ai.ck || 6), 400)).slice(0, U.ai.ck || 6);
    if (!themes.length) throw Object.assign(new Error('no themes'), { ar: 'لم يقترح النموذج محاور قابلة للقراءة؛ أعد المحاولة أو استخدم نموذجاً أكبر.' });
    const code = new Array(xs.length).fill(null), B = useNative() ? 20 : 10;
    for (let i = 0; i < xs.length; i += B) { guard(); busy(`ترميز الإجابات: ${Math.min(i + B, xs.length)} من ${xs.length}`);
      const part = xs.slice(i, i + B), m = parseCodes(await generate(codePrompt(themes, part), part.length * 8 + 20), part.length, themes.map(t => t.id)); m.forEach((t, j) => { code[i + j] = t; }); }
    const rows = [...themes, { id: 0, name: 'أخرى', desc: 'لا تناسب أي محور' }].map(t => ({ ...t, count: code.filter(c => c === t.id).length, ex: xs.filter((_, i) => code[i] === t.id).slice(0, 2).map(x => x.slice(0, 120)) })).filter(r => r.id !== 0 || r.count);
    U.ai.coding = { col: col.name, total: all.length, n: xs.length, coded: code.filter(c => c != null).length, rows, code, xs, themes };
  }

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
    const u = U[P], off = R.policy && R.policy.llm === false;
    if (off) return statusPanel(P) + `<div class="sheet"><p class="small"><span class="pill warn">${esc(R.policy.reason || 'النموذج اللغوي غير متاح على هذا الجهاز')}</span></p></div><div class="sheet"><h3>الأسماء والجهات والأماكن</h3><button id="${P}-ner" type="button">استخرج الأسماء</button>${nerView(P)}</div>`;
    return statusPanel(P) + `<div class="sheet"><h3>ملخص بالاستشهاد</h3><div class="row"><label>الحد الأقصى للكلمات <input id="${P}-maxw" type="number" min="40" max="400" value="${u.maxw || 120}" style="width:6em"></label><button id="${P}-sum" type="button">لخّص</button></div>${summaryView(P)}
      <p class="muted small">يختار المقاطع الأكثر تمثيلاً ثم يطلب من النموذج نقاطاً تنتهي برقم المقطع؛ نقطة بلا استشهاد تُعلَّم ولا يُعتمد عليها.</p></div>
      <div class="sheet"><h3>اسأل المستندات</h3><div class="row"><input id="${P}-q" type="text" style="flex:1;min-width:12em" placeholder="اكتب سؤالك" value="${esc(u.q || '')}"><button id="${P}-ask" type="button">أجب</button></div>${askView(P)}
      <p class="muted small">يسترجع أقرب المقاطع بالتضمينات ثم يجيب النموذج منها مع ذكر أرقامها؛ يرفض حين لا يوجد مقطع قريب أو حين لا تستشهد الإجابة بمقطع.</p></div>
      <div class="sheet"><h3>الأسماء والجهات والأماكن</h3><button id="${P}-ner" type="button">استخرج الأسماء</button>${nerView(P)}</div>
      ${P === 'aic' ? `<div class="sheet"><h3>تقارب المعنى وإعادة الصياغة بين الملفات</h3><div class="row"><label>عتبة التشابه <select id="${P}-th">${[0.88, 0.9, 0.92, 0.95].map(t => `<option value="${t}"${(u.th || 0.92) === t ? ' selected' : ''}>${t}</option>`).join('')}</select></label><button id="${P}-dup" type="button">ابحث عن التقارب</button></div>${dupView(P)}
      <p class="muted small">يكمّل فحص التكرار الحرفي في تبويب «التكرار والتلاعب» ولا يحل محله.</p></div>` : `<div class="sheet">${rewriteBox(P)}</div>`}
      <div class="sheet">${toolsBox(P)}</div>`;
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
    return statusPanel(P) + `<div class="sheet"><h3>المشاعر والمحاور في الإجابات المفتوحة</h3>${body}<p class="muted small">يقارن نتائج المعجم (القواعد) بنتائج النموذج المحلي جنباً إلى جنب ولا يستبدلها.</p></div>${tableAIBox()}<div class="sheet">${R.policy && R.policy.llm === false ? '' : rewriteBox(P)}</div><div class="sheet">${toolsBox(P)}</div>`;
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
    if (/^thunk-/.test(a)) return false;
    if (a === 'cancel') { cancel(); toast('سيتوقف التنفيذ عند أقرب نقطة'); return true; }
    if (a === 'folder-lbl') { const i = document.getElementById(P + '-folder'); if (i) i.click(); return true; }
    if (a === 'dl') { const kinds = PACKS[R.tier === 'full' ? 'full' : 'light'].concat(R.tier === 'full' ? ['ner', 'embed', 'sentiment'] : []).filter(k => !have(k)); if (!kinds.length) { toast('النماذج متوفرة بالفعل'); return true; }
      const size = kinds.reduce((x, k) => x + SIZES[k], 0);
      if (!confirm(`سيُنزَّل ${fmtBytes(size)} من huggingface.co ويُحفظ في هذا المتصفح. لا يُرسل أي من بياناتك. متابعة؟`)) return true;
      run(P, 'تنزيل النماذج', async () => { await download(kinds); await refreshAvail(); toast('اكتمل التنزيل؛ النماذج تعمل الآن دون إنترنت في هذا المتصفح'); }); return true; }
    if (a === 'clear') { if (!confirm('حذف النماذج المخزنة في هذا المتصفح؟')) return true; run(P, 'حذف', async () => { await IDB.clear(); R.idbKeys.clear(); Object.keys(R.pipes).forEach(k => { if (!have(k)) delete R.pipes[k]; }); }); return true; }
    if (a === 'nfolder') { run(P, 'اختيار مجلد النماذج', async () => { const r = await NB().chooseFolder(); if (r) { R.native.loaded = null; await nativeRefresh(); toast(r.models.length ? `وُجد ${r.models.length} نموذجاً` : 'لا توجد ملفات GGUF في هذا المجلد'); } }); return true; }
    if (a === 'nrefresh') { run(P, 'فحص النماذج', nativeRefresh); return true; }
    if (a === 'nload') { run(P, 'تحميل النموذج', async () => { await ensureNative(); await generateNative([{ role: 'user', content: 'اكتب جملة واحدة عن أهمية القراءة.' }], 32); }); return true; }
    if (a.startsWith('tool-')) { const k = a.slice(5); if (!TOOL_PROMPTS[k]) return true; run(P, TOOLS.find(x => x[0] === k)[1], () => runTool(P, k)); return true; }
    if (a === 'tacc-all' || a === 'tacc-none') { const r = U[P].tool; if (r && r.hunks) r.acc = new Set(a === 'tacc-all' ? r.hunks.map((_, i) => i) : []); rerender(); return true; }
    if (a === 'tapply') { const r = U[P].tool; if (r && r.hunks) { U[P].tText = applyHunks(r.src, r.hunks, r.acc); U[P].tool = null; toast('وُضع النص المصحح في المربع'); } rerender(); return true; }
    if (a === 'tsave' || a === 'tcsv') { toolSave(P); return true; }
    if (a === 'explain') { run(P, 'شرح النتائج', doExplain); return true; }
    if (a === 'code') { run(P, 'ترميز الإجابات', doCoding); return true; }
    if (a === 'codecsv') { const c = U.ai.coding; if (c) { const q = v => '"' + String(v).replace(/"/g, '""') + '"', nm = id => (c.rows.find(r => r.id === id) || { name: 'أخرى' }).name;
      saveFile('mostabeen-ai-coding.csv', '\ufeff' + ['رقم,الإجابة (محجوبة البيانات الشخصية),المحور'].concat(c.xs.map((x, i) => [i + 1, x, c.code[i] == null ? '' : nm(c.code[i])].map(q).join(','))).join('\n'), 'text/csv'); } return true; }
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
    if (a === 'col') { U.ai.col = +t.value || 0; U.ai.sent = U.ai.themes = U.ai.tner = U.ai.coding = null; rerender(); return true; }
    if (a === 'backend') { R.backend = t.value === 'browser' ? 'browser' : 'auto'; rerender(); return true; }
    if (a === 'nmodel') { R.native.pick = t.value; rerender(); return true; }
    if (a === 'ck') { U.ai.ck = +t.value || 6; return true; }
    if (a === 'ttext') { U[P].tText = t.value; return true; }
    if (t.dataset && t.dataset.aiHunk != null) { const r = U[P].tool; if (r && r.acc) { const i = +t.dataset.aiHunk; t.checked ? r.acc.add(i) : r.acc.delete(i); } return true; }
    if (a === 'meth') { U.ai.meth = t.value; return true; }
    if (a === 'th') { U[P].th = +t.value; return true; }
    if (a === 'maxw') { U[P].maxw = Math.max(40, Math.min(400, +t.value || 120)); return true; }
    if (a === 'q') { U[P].q = t.value; return true; }
    if (a === 'rwtext') { U[P].rwText = t.value; return true; }
    return false;
  }
  function input(t){ const m = (t.id || '').match(/^(aid|aic|ai)-(q|rwtext|ttext)$/); if (!m) return false; if (m[2] === 'q') U[m[1]].q = t.value; else if (m[2] === 'ttext') U[m[1]].tText = t.value; else U[m[1]].rwText = t.value; return true; }
  function report(P){
    const u = U[P], parts = [];
    if (u.sum && u.sum.bullets.length) parts.push(`<h4>ملخص بالاستشهاد</h4><ul>${u.sum.bullets.map(b => `<li>${esc(b.text)} ${b.cites.map(c => '[' + esc(c) + ']').join(' ')}</li>`).join('')}</ul>`);
    if (u.ans) parts.push(`<h4>سؤال: ${esc(u.q || '')}</h4><p>${u.ans.refused ? 'لا إجابة: ' + esc(u.ans.reason) : esc(u.ans.answer) + ' ' + u.ans.citations.map(c => '[' + esc(c.id) + ']').join(' ')}</p>`);
    if (u.ner) parts.push(`<h4>الأسماء والجهات</h4><p>أشخاص: <span class="num">${u.ner.tally.filter(x => x.type === 'PER').length}</span> · جهات: <span class="num">${u.ner.tally.filter(x => x.type === 'ORG').length}</span> · أماكن: <span class="num">${u.ner.tally.filter(x => x.type === 'LOC').length}</span> (الأسماء محجوبة في التقرير)</p>`);
    if (u.dup) parts.push(`<h4>تقارب المعنى بين الملفات</h4><p>أزواج فوق العتبة <span class="num">${u.dup.threshold}</span>: <span class="num">${u.dup.pairs.length}</span></p>`);
    if (u.sent) parts.push(`<h4>المشاعر: المعجم مقابل الذكاء</h4><p>اتفاق <span class="num">${u.sent.ag.agree == null ? '—' : pf(u.sent.ag.agree * 100) + '%'}</span>، كابا <span class="num">${u.sent.ag.kappa == null ? '—' : f(u.sent.ag.kappa, 2)}</span>، ن = <span class="num">${u.sent.ag.n}</span></p>`);
    if (u.themes) parts.push(`<h4>المحاور: المعجم مقابل الذكاء</h4><ul>${u.themes.rows.map(r => `<li>${esc(r.theme)}: المعجم <span class="num">${r.lex}</span>، الذكاء <span class="num">${r.ai}</span>، كلاهما <span class="num">${r.both}</span></li>`).join('')}</ul>`);
    if (u.explain) parts.push(`<h4>شرح النتائج الإحصائية</h4><ul>${u.explain.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>`);
    if (u.coding) parts.push(`<h4>ترميز «${esc(u.coding.col)}» في محاور</h4><ul>${u.coding.rows.map(r => `<li>${esc(r.name)}: <span class="num">${r.count}</span></li>`).join('')}</ul>`);
    if (!parts.length) return '';
    const sp = Object.keys(R.speed).map(k => `${CATALOG[k].ar}: ${speedLine(k).replace(/<[^>]+>/g, '')}`).join('؛ ');
    return `<div class="sheet"><h3>الذكاء الاصطناعي المحلي</h3><p class="small"><span class="pill warn">${LBL}</span> نماذج: ${Object.keys(R.pipes).map(k => esc(CATALOG[k].id)).concat(R.native.loaded ? [esc(((R.native.models.find(m => m.id === R.native.loaded)) || {}).name || '')] : []).join('، ') || '—'}. الجهاز: ${R.native.loaded ? 'المحرك الأصلي llama.cpp' : R.device === 'webgpu' ? 'معالج الرسوميات (WebGPU)' : 'المعالج المركزي (WASM)'}. ${esc(sp)}</p>${parts.join('')}<p class="muted small">نواتج نموذج لغوي صغير يعمل على الجهاز؛ قد تخطئ ولا تُعدّ نتيجة معتمدة.</p></div>`;
  }
  // Auto-probe only over http(s) (a local server); on file:// a missing folder would log an error, so the user picks it instead.
  let nativeChecked = false;
  function probeOnce(){
    if (!nativeChecked && NB()) { nativeChecked = true; nativeRefresh().then(rerender).catch(() => {}); try { NB().onChange && NB().onChange(() => { R.native.loaded = null; nativeRefresh().then(rerender); }); } catch (e) {} }
    if (!R.checked && isHttp()) refreshAvail(true).then(() => { if (R.packIdx) rerender(); }).catch(() => {}); }
  function onData(){ const k = S.mode + ':' + (S.mode === 'doc' ? (D && D.name) : S.name) + ':' + (S.n || 0); if (k !== ctxKey) { ctxKey = k; const P = PFX[S.mode]; if (P) U[P] = { maxw: U[P].maxw, th: U[P].th }; } }

  if (typeof addModule === 'function') {
    const tail = 'يفترض توفّر النماذج على الجهاز؛ لا يتحقق من صحة ما يكتبه النموذج، ويعرض الأدلة لتتحقق منها بنفسك.';
    addModule({ id: 'ai', label: 'الذكاء الاصطناعي', mode: 'table', render(){ onData(); probeOnce(); return tableTab() + `<p class="muted small">${tail}</p>`; }, click, change, input, onAnalyze(){ onData(); }, report: () => report('ai') });
    addModule({ id: 'aid', label: 'الذكاء الاصطناعي', mode: 'doc', render(){ onData(); probeOnce(); return docTab('aid') + `<p class="muted small">${tail}</p>`; }, click: () => false, change: () => false, onAnalyzeDoc(){ onData(); }, report: () => report('aid') });
    addModule({ id: 'aic', label: 'الذكاء الاصطناعي', mode: 'corpus', render(){ onData(); probeOnce(); return docTab('aic') + `<p class="muted small">${tail}</p>`; }, click: () => false, change: () => false, report: () => report('aic') });
  }
  if (typeof MB !== 'undefined' && MB.api) MB.api.ai = { status, ready, ner, embed, similar, summarize, ask, sentiment, rewrite, cancel, refresh: refreshAvail, useFolder, download, label: LBL,
    generate, backend: backendName, useFileProvider, setPolicy, native: { available: () => !!NB(), refresh: nativeRefresh, load: ensureNative }, translate,
    // For other AI modules (71-vision.js): model-file lookup (provider / folder / IndexedDB / local server) and a Blob worker
    // built from the same bundled runtime (vendor/ai/worker-src.js) plus the given function's source. Resolves to a Worker.
    runtime: { lookup, async spawn(mainFn){ if (!window.MB_AI_WORKER_SRC) await addScript('vendor/ai/worker-src.js');
      const u = URL.createObjectURL(new Blob(['self.window=self;\n', window.MB_AI_WORKER_SRC, '\n;(', String(mainFn), ')();'], { type: 'text/javascript' })); return new Worker(u); } } };
  if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(() => { refreshAvail(false).then(() => { if (S && ['table', 'doc', 'corpus'].includes(S.mode) && typeof cur !== 'undefined' && /^ai/.test(cur)) rerender(); }).catch(() => {}); }, 0);
  if (typeof module !== 'undefined' && module.exports) module.exports = { CJK, withLangRule, NATIVE, NATIVE_PACKS, nativeInfo, pickNative, bm25, terms, TOOL_PROMPTS, words, wordDiff, applyHunks, parsePipeTable, inSource, parseDialect, parseQuestions, statsDigest, explainPrompt, numbersNotIn, themesPrompt, parseThemes, codePrompt, parseCodes, autoCite, cleanGen, sentLabel, workerMain, CATALOG, SIZES, PACKS, PACK_ROOT, packFiles, packIndex, cacheKey, folderKey, makeCache, chunkText, passagesFromBlocks, groupEntities, dedupeEntities, maskText, maskName, tallyEntities, cosine, retrieve, similarPairs, parseCitations, stripCites, parseBullets, overlap, askPrompt, summaryPrompt, pickCentral, llmLabel, agreement, LBL, REFUSAL };
})();
