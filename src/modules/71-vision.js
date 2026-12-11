// فهم الصور بالذكاء المحلي: وصف الصورة وكشف الأشياء وقراءة النص (Florence-2)، تصنيف دون تدريب وبحث نصّي ومقارنة دلالية (CLIP)،
// وسؤال وجواب عن الصورة (SmolVLM-256M). كل النماذج ONNX تعمل في المتصفح عبر transformers.js على WASM، دون إنترنت.
// يعيد استعمال محرك 70-ai.js: ملف التشغيل vendor/ai/worker-src.js، ومخزن المتصفح «mostabeen-ai» نفسه، ومجلد ai-models نفسه.
(function(){
  const LBL = 'مولَّد بنموذج محلي — راجعه';
  const PACK_ROOT = 'ai-models';

  /* ================= catalogue (for tools/build-model-pack.js: pack "vision") ================= */
  const VCATALOG = {
    florence: { id: 'onnx-community/Florence-2-base-ft', arch: 'florence', dtype: 'q8',
      files: ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'added_tokens.json',
        'onnx/vision_encoder_quantized.onnx', 'onnx/embed_tokens_quantized.onnx', 'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'],
      licence: 'MIT (microsoft/Florence-2-base-ft)', ar: 'نموذج وصف الصور وكشف الأشياء وقراءة النص (Florence-2 base)' },
    clip: { id: 'Xenova/clip-vit-base-patch32', arch: 'clip', dtype: 'q8',
      files: ['config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'onnx/vision_model_quantized.onnx', 'onnx/text_model_quantized.onnx'],
      licence: 'MIT (openai/clip-vit-base-patch32)', ar: 'نموذج مطابقة الصور والنصوص للتصنيف والبحث (CLIP ViT-B/32)' },
    vlm: { id: 'HuggingFaceTB/SmolVLM-256M-Instruct', arch: 'vlm', dtype: { embed_tokens: 'q8', vision_encoder: 'q8', decoder_model_merged: 'q8' },
      files: ['config.json', 'generation_config.json', 'preprocessor_config.json', 'processor_config.json', 'chat_template.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'added_tokens.json',
        'onnx/vision_encoder_quantized.onnx', 'onnx/embed_tokens_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'],
      licence: 'Apache-2.0 (HuggingFaceTB/SmolVLM-256M-Instruct)', ar: 'نموذج السؤال والجواب عن الصورة (SmolVLM، 256 مليون معامل)' },
  };
  // Measured download sizes in bytes (Hugging Face, 2026-12; all files of each model).
  const VSIZES = { florence: 277496000, clip: 156250000, vlm: 264300000 };
  const VPACKS = { vision: ['florence', 'clip', 'vlm'] };

  /* ================= pure helpers (exported for tests) ================= */
  function visionPackFiles(kinds){ return kinds.flatMap(k => VCATALOG[k].files.map(f => ({ kind: k, model: VCATALOG[k].id, file: f, path: `${PACK_ROOT}/${VCATALOG[k].id}/${f}` }))); }
  // URL or folder path -> "owner/name/file" of a vision model file, or null.
  function vKey(u){
    let s = String(u && u.url != null ? u.url : u || ''); try { s = decodeURIComponent(s); } catch (e) {}
    s = '/' + s.replace(/[?#].*$/, '').replace(/\\/g, '/').replace(/\/resolve\/[^/]+\//, '/').replace(/^[a-z]+:\/\/[^/]*\//i, '').replace(/^\/+/, '');
    for (const c of Object.values(VCATALOG)) { const i = s.indexOf('/' + c.id + '/'); if (i >= 0) return c.id + '/' + s.slice(i + c.id.length + 2); }
    return null;
  }
  const DEFAULT_LABELS = [
    ['مستند ممسوح ضوئياً', 'a scanned page of a printed document', 'a photocopy of a text document'],
    ['صورة أشخاص', 'a photo of people', 'a group photo of persons'],
    ['بطاقة هوية', 'an identity card with a face photo', 'a passport or ID card'],
    ['إيصال أو فاتورة', 'a shopping receipt', 'an invoice with prices'],
    ['رسم بياني', 'a chart or graph', 'a bar chart or line plot'],
    ['لقطة شاشة', 'a screenshot of a computer screen', 'a screenshot of a phone app'],
    ['خريطة', 'a map', 'a street map or geographic map'],
    ['خط يد', 'handwritten notes on paper', 'a page of handwriting'],
    ['توقيع', 'a handwritten signature', 'a signature on a white background'],
    ['حيوانات', 'a photo of an animal', 'a photo of pets such as cats or dogs'],
    ['منظر أو مكان', 'a photo of a landscape', 'a photo of a building or street'],
  ].map(([ar, ...en]) => ({ ar, en }));
  const labelsText = labels => labels.map(l => l.ar + ' | ' + l.en.join('; ')).join('\n');
  // "عربي | english prompt; another prompt" per line. Lines without English keep en: [] (translated at run time).
  function parseLabels(text){
    const out = [], seen = new Set();
    for (const line of String(text || '').split(/\n+/)) {
      const [a, b] = line.split(/[|｜]/); const ar = String(a || '').trim(); if (!ar || seen.has(ar)) continue; seen.add(ar);
      out.push({ ar, en: String(b || '').split(/[;؛]/).map(s => s.trim()).filter(Boolean).slice(0, 6) });
    }
    return out.slice(0, 40);
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const cosine = (a, b) => { const d = Math.sqrt(dot(a, a) * dot(b, b)); return d ? dot(a, b) / d : 0; };
  function l2norm(v){ const n = Math.sqrt(dot(v, v)) || 1; const o = new Float32Array(v.length); for (let i = 0; i < v.length; i++) o[i] = v[i] / n; return o; }
  function mean(vs){ if (!vs.length) return null; const o = new Float32Array(vs[0].length); vs.forEach(v => { for (let i = 0; i < o.length; i++) o[i] += v[i]; }); return l2norm(o); }
  function softmax(xs, scale = 1){ const m = Math.max(...xs.map(x => x * scale)), e = xs.map(x => Math.exp(x * scale - m)), s = e.reduce((a, b) => a + b, 0); return e.map(x => x / s); }
  // Zero-shot ranking: image vector vs one (averaged) text vector per label; CLIP's logit scale is 100.
  function rankLabels(img, labelVecs, labels, scale = 100){
    const sims = labelVecs.map(v => cosine(img, v)), p = softmax(sims, scale);
    return labels.map((l, i) => ({ ar: l.ar, sim: sims[i], p: p[i] })).sort((a, b) => b.p - a.p);
  }
  // A ranking is "uncertain" when the top label is not clearly ahead.
  const confident = r => r.length > 1 ? r[0].p >= 0.5 && r[0].p - r[1].p >= 0.2 : !!r.length;
  function topK(q, vecs, k = 10, min = -1){ return vecs.map((v, i) => ({ i, score: v ? cosine(q, v) : -2 })).filter(x => x.score >= min).sort((a, b) => b.score - a.score).slice(0, k); }
  // Near-duplicate pairs (cosine >= thr) and groups (union-find).
  function nearDuplicates(vecs, thr = 0.95){
    const pairs = [], par = vecs.map((_, i) => i), find = i => par[i] === i ? i : (par[i] = find(par[i]));
    for (let i = 0; i < vecs.length; i++) for (let j = i + 1; j < vecs.length; j++) { if (!vecs[i] || !vecs[j]) continue; const s = Math.min(1, cosine(vecs[i], vecs[j])); if (s >= thr) { pairs.push({ i, j, score: s }); par[find(i)] = find(j); } }
    const g = new Map(); pairs.forEach(p => [p.i, p.j].forEach(x => { const r = find(x); if (!g.has(r)) g.set(r, new Set()); g.get(r).add(x); }));
    return { pairs: pairs.sort((a, b) => b.score - a.score), groups: [...g.values()].map(s => [...s].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]) };
  }
  const OD_AR = { person: 'شخص', man: 'رجل', woman: 'امرأة', boy: 'صبي', girl: 'فتاة', child: 'طفل', 'human face': 'وجه', face: 'وجه', 'human head': 'رأس', 'human hand': 'يد', 'human hair': 'شعر', clothing: 'ملابس', footwear: 'حذاء', shoe: 'حذاء', hat: 'قبعة', glasses: 'نظارة',
    car: 'سيارة', 'land vehicle': 'مركبة', vehicle: 'مركبة', truck: 'شاحنة', bus: 'حافلة', bicycle: 'دراجة', motorcycle: 'دراجة نارية', wheel: 'عجلة', tire: 'إطار', airplane: 'طائرة', boat: 'قارب', train: 'قطار',
    cat: 'قطة', dog: 'كلب', bird: 'طائر', horse: 'حصان', camel: 'جمل', animal: 'حيوان', tree: 'شجرة', plant: 'نبات', flower: 'زهرة', 'houseplant': 'نبتة منزلية',
    building: 'مبنى', house: 'منزل', window: 'نافذة', door: 'باب', tower: 'برج', skyscraper: 'ناطحة سحاب', 'street light': 'عمود إنارة', 'traffic light': 'إشارة مرور', 'traffic sign': 'لافتة مرور', sign: 'لافتة',
    table: 'طاولة', chair: 'كرسي', desk: 'مكتب', bed: 'سرير', couch: 'أريكة', sofa: 'أريكة', bottle: 'زجاجة', cup: 'كوب', 'coffee cup': 'كوب قهوة', food: 'طعام', fruit: 'فاكهة', book: 'كتاب', poster: 'ملصق', paper: 'ورقة',
    'mobile phone': 'هاتف محمول', phone: 'هاتف', laptop: 'حاسوب محمول', computer: 'حاسوب', 'computer monitor': 'شاشة', television: 'تلفاز', 'computer keyboard': 'لوحة مفاتيح', 'computer mouse': 'فأرة', 'remote control': 'جهاز تحكم',
    football: 'كرة قدم', ball: 'كرة', 'sports equipment': 'معدات رياضية', flag: 'علم', clock: 'ساعة', bag: 'حقيبة', handbag: 'حقيبة يد', umbrella: 'مظلة', toy: 'لعبة', 'picture frame': 'إطار صورة', logo: 'شعار' };
  const arLabel = en => OD_AR[String(en || '').toLowerCase().trim()] || null;
  const FACE = /^(human face|face)$/i, PERSON = /^(person|man|woman|boy|girl|child|human)$/i;
  // Florence <OD> -> object counts with Arabic names, faces and persons.
  function summarizeOD(od){
    const labels = (od && od.labels) || [], m = new Map();
    labels.forEach(l => { const k = String(l).toLowerCase(); m.set(k, (m.get(k) || 0) + 1); });
    const objects = [...m.entries()].map(([en, n]) => ({ en, ar: arLabel(en), n })).sort((a, b) => b.n - a.n || a.en.localeCompare(b.en));
    return { objects, faces: labels.filter(l => FACE.test(l)).length, persons: labels.filter(l => PERSON.test(l)).length, boxes: ((od && od.bboxes) || []).map((b, i) => ({ label: labels[i], box: b })) };
  }
  // Privacy flags from detection and category (no recognition: only counts and kinds).
  function privacyFlags(r){
    const out = [], top = r.cls && r.cls[0];
    if (r.faces > 0) out.push({ id: 'faces', t: `تظهر ${r.faces} ${r.faces === 1 ? 'وجه' : 'وجوه'}`, severity: r.faces > 3 ? 4 : 3 });
    else if (r.persons > 0) out.push({ id: 'persons', t: `يظهر ${r.persons} ${r.persons === 1 ? 'شخص' : 'أشخاص'}`, severity: 2 });
    if (top && top.p >= 0.35 && /هوية|توقيع|إيصال|فاتورة|خط يد/.test(top.ar)) out.push({ id: 'cat', t: `قد تحوي بيانات شخصية (${top.ar})`, severity: /هوية|توقيع/.test(top.ar) ? 4 : 3 });
    return out;
  }
  const NORM = s => String(s || '').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase();
  const AR_EN = { 'صوره': 'photo', 'صور': 'photos', 'شخص': 'person', 'اشخاص': 'people', 'ناس': 'people', 'رجل': 'man', 'رجال': 'men', 'امراه': 'woman', 'نساء': 'women', 'طفل': 'child', 'اطفال': 'children', 'وجه': 'face', 'وجوه': 'faces',
    'سياره': 'car', 'سيارات': 'cars', 'شاحنه': 'truck', 'حافله': 'bus', 'دراجه': 'bicycle', 'طائره': 'airplane', 'قارب': 'boat', 'سفينه': 'ship', 'قطار': 'train', 'طريق': 'road', 'شارع': 'street', 'مبني': 'building', 'مباني': 'buildings', 'بيت': 'house', 'منزل': 'house', 'مسجد': 'mosque', 'مدرسه': 'school', 'مستشفي': 'hospital', 'مكتب': 'office', 'غرفه': 'room',
    'قطه': 'cat', 'قطط': 'cats', 'كلب': 'dog', 'كلاب': 'dogs', 'طائر': 'bird', 'طيور': 'birds', 'حصان': 'horse', 'جمل': 'camel', 'ابل': 'camels', 'حيوان': 'animal', 'حيوانات': 'animals', 'شجره': 'tree', 'اشجار': 'trees', 'نخله': 'palm tree', 'نخيل': 'palm trees', 'زهره': 'flower', 'زهور': 'flowers', 'ورد': 'roses',
    'بحر': 'sea', 'شاطئ': 'beach', 'سماء': 'sky', 'غيوم': 'clouds', 'جبل': 'mountain', 'جبال': 'mountains', 'صحراء': 'desert', 'رمل': 'sand', 'ثلج': 'snow', 'مطر': 'rain', 'ليل': 'night', 'نهار': 'daytime', 'غروب': 'sunset', 'شمس': 'sun', 'ماء': 'water', 'نهر': 'river', 'حديقه': 'garden', 'مدينه': 'city',
    'طعام': 'food', 'اكل': 'food', 'طاوله': 'table', 'كرسي': 'chair', 'كتاب': 'book', 'كتب': 'books', 'ورقه': 'paper', 'اوراق': 'papers', 'مستند': 'document', 'وثيقه': 'document', 'نص': 'text', 'كتابه': 'writing', 'خط': 'handwriting', 'يد': 'hand', 'توقيع': 'signature', 'ختم': 'stamp', 'شعار': 'logo', 'علم': 'flag',
    'بطاقه': 'card', 'هويه': 'identity card', 'جواز': 'passport', 'ايصال': 'receipt', 'فاتوره': 'invoice', 'فواتير': 'invoices', 'رسم': 'drawing', 'بياني': 'chart', 'مخطط': 'diagram', 'جدول': 'table', 'خريطه': 'map', 'شاشه': 'screen', 'لقطه': 'screenshot', 'هاتف': 'phone', 'جوال': 'mobile phone', 'حاسوب': 'computer', 'كمبيوتر': 'computer',
    'اجتماع': 'meeting', 'مؤتمر': 'conference', 'حفل': 'ceremony', 'ملعب': 'stadium', 'كره': 'ball', 'قدم': 'football', 'رياضه': 'sport', 'حشد': 'crowd', 'مظاهره': 'protest', 'لافته': 'sign', 'ملصق': 'poster', 'اعلان': 'advertisement',
    'احمر': 'red', 'حمراء': 'red', 'خضراء': 'green', 'زرقاء': 'blue', 'صفراء': 'yellow', 'بيضاء': 'white', 'سوداء': 'black', 'كبيره': 'big', 'صغيره': 'small', 'قديمه': 'old', 'جديده': 'new', 'اخضر': 'green', 'ازرق': 'blue', 'اصفر': 'yellow', 'ابيض': 'white', 'اسود': 'black', 'رمادي': 'gray', 'بني': 'brown', 'برتقالي': 'orange', 'وردي': 'pink', 'بنفسجي': 'purple', 'كبير': 'big', 'صغير': 'small', 'قديم': 'old', 'جديد': 'new', 'داخل': 'indoor', 'خارج': 'outdoor', 'مع': 'with', 'علي': 'on', 'في': 'in', 'تحت': 'under', 'بجانب': 'next to', 'امام': 'in front of' };
  const STOP_AR = new Set(['من', 'الي', 'عن', 'او', 'ثم', 'هذه', 'هذا', 'التي', 'الذي', 'فيها', 'فيه', 'به', 'بها', 'لها', 'له']);
  // Arabic query -> English words by a small built-in dictionary (used when no language model is available). Unknown words are reported.
  function queryToEnglish(q){
    const words = NORM(q).match(/[\p{L}\p{N}]+/gu) || [], en = [], unknown = [];
    for (const w0 of words) {
      if (/^[a-z0-9]+$/.test(w0)) { en.push(w0); continue; }
      if (STOP_AR.has(w0)) continue;
      const cands = [w0, w0.replace(/^(و|ف|ب|ل|ك)/, ''), w0.replace(/^(وال|فال|بال|كال|لل|ال)/, ''), w0.replace(/^(و|ف|ب|ل|ك)?(ال)?/, '').replace(/(ات|ون|ين|ان)$/, '')];
      const hit = cands.map(c => AR_EN[c] || AR_EN[c + 'ه']).find(Boolean); if (hit) en.push(hit); else unknown.push(w0);
    }
    return { en: en.join(' '), unknown };
  }
  const isLatin = s => { const t = String(s || ''); const l = (t.match(/[A-Za-z]/g) || []).length, a = (t.match(/[؀-ۿ]/g) || []).length; return l > 0 && a === 0; };
  const hasArabic = s => /[؀-ۿ]/.test(String(s || ''));
  // Size of the image sent to the models (longest side <= max, never upscaled).
  function fitSize(w, h, max = 768){ const s = Math.min(1, max / Math.max(w, h || 1)); return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)), s }; }
  // Florence <OCR_WITH_REGION> -> lines with boxes, top-to-bottom.
  function ocrRegions(r){ const labels = (r && r.labels) || [], q = (r && r.quad_boxes) || [];
    return labels.map((t, i) => { const b = q[i] || []; const xs = b.filter((_, k) => k % 2 === 0), ys = b.filter((_, k) => k % 2 === 1);
      return { text: String(t).replace(/<\/?s>/g, '').trim(), box: xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null }; })
      .filter(x => x.text).sort((a, b) => (a.box && b.box) ? (a.box[1] - b.box[1]) || (a.box[0] - b.box[0]) : 0); }
  const cleanAnswer = s => String(s || '').replace(/<\|?end[^>]*>|<end_of_utterance>/g, '').replace(/^\s*(Assistant:|Answer:)?\s*/i, '').replace(/^(Answer:)\s*/i, '').trim();
  const fmtBytes = b => b >= 1e9 ? (b / 1e9).toFixed(2) + ' غ.ب' : b >= 1e6 ? (b / 1e6).toFixed(0) + ' م.ب' : Math.round(b / 1e3) + ' ك.ب';
  const csvCell = v => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function toCSV(list){
    const head = ['الملف', 'الفئة', 'الاحتمال', 'الوصف (إنجليزي)', 'الوصف (عربي)', 'الأشياء', 'الوجوه', 'الأشخاص', 'النص المقروء', 'تنبيهات الخصوصية'];
    return '﻿' + [head].concat(list.map(x => [x.name, x.cls && x.cls[0] ? x.cls[0].ar : '', x.cls && x.cls[0] ? x.cls[0].p.toFixed(3) : '', x.cap || '', x.capAr || '', (x.objects || []).map(o => (o.ar || o.en) + '×' + o.n).join('، '), x.faces != null ? x.faces : '', x.persons != null ? x.persons : '', x.ocr || '', (x.flags || []).map(f => f.t).join('، ')]))
      .map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  /* ================= worker (stringified; self-contained) ================= */
  function visionWorkerMain(){
    const T = self.Transformers, W = self.MB_AI_WASM; const waits = new Map(); let rseq = 0; const M = {};
    const ask = msg => new Promise(ok => { const rid = ++rseq; waits.set(rid, ok); postMessage({ ...msg, rid }); });
    const file = async u => { const r = await ask({ type: 'file', url: String(u && u.url != null ? u.url : u) }); return r.buf || null; };
    const resp = b => new Response(b, { status: 200, headers: { 'content-length': String(b.byteLength) } });
    const cache = { async match(q){ const b = await file(q); return b ? resp(b) : undefined; }, async put(){}, async delete(){ return false; } };
    let ready = null;
    function init(){
      return ready || (ready = (async () => {
        const bin = atob(W.gz), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); W.gz = null;
        const wasm = await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
        Object.assign(T.env, { allowRemoteModels: false, allowLocalModels: true, localModelPath: 'ai-models/', useBrowserCache: false, useFSCache: false, useCustomCache: true, customCache: cache, useWasmCache: false,
          fetch: async q => { const b = await file(q); return b ? resp(b) : new Response(null, { status: 404 }); } });
        const w = T.env.backends.onnx.wasm; w.wasmPaths = undefined; w.wasmBinary = wasm; w.numThreads = 1; w.proxy = false;
      })());
    }
    const img = a => new T.RawImage(new Uint8ClampedArray(a.buf), a.w, a.h, 4).rgb();
    const ops = {
      async load(id, a){
        await init(); if (M[a.kind]) return {};
        const o = { dtype: a.dtype, device: 'wasm', progress_callback: p => { if (p && p.status === 'progress' && p.total) postMessage({ type: 'progress', id, loaded: p.loaded, total: p.total, file: p.file }); } };
        if (a.arch === 'florence') M[a.kind] = { model: await T.Florence2ForConditionalGeneration.from_pretrained(a.model, o), proc: await T.AutoProcessor.from_pretrained(a.model), tok: await T.AutoTokenizer.from_pretrained(a.model) };
        else if (a.arch === 'clip') M[a.kind] = { vis: await T.CLIPVisionModelWithProjection.from_pretrained(a.model, o), txt: await T.CLIPTextModelWithProjection.from_pretrained(a.model, o), proc: await T.AutoProcessor.from_pretrained(a.model), tok: await T.AutoTokenizer.from_pretrained(a.model) };
        else if (a.arch === 'vlm') M[a.kind] = { proc: await T.AutoProcessor.from_pretrained(a.model), model: await T.AutoModelForVision2Seq.from_pretrained(a.model, o) };
        return {};
      },
      async florence(id, a){
        const m = M[a.kind], im = img(a), prompts = m.proc.construct_prompts(a.task + (a.text || '')), inp = await m.proc(im, prompts);
        const g = await m.model.generate({ ...inp, max_new_tokens: a.max || 256, num_beams: 1, do_sample: false });
        const txt = m.tok.batch_decode(g, { skip_special_tokens: false })[0];
        return m.proc.post_process_generation(txt, a.task, im.size)[a.task];
      },
      async clipImage(id, a){ const m = M[a.kind]; const { image_embeds } = await m.vis(await m.proc(img(a))); const data = Float32Array.from(image_embeds.data); return { data, transfer: [data.buffer] }; },
      async clipText(id, a){ const m = M[a.kind]; const { text_embeds } = await m.txt(m.tok(a.texts, { padding: true, truncation: true })); const data = Float32Array.from(text_embeds.data); return { data, dims: text_embeds.dims, transfer: [data.buffer] }; },
      async vlm(id, a){
        const m = M[a.kind], msgs = [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: a.question }] }];
        const inp = await m.proc(m.proc.apply_chat_template(msgs, { add_generation_prompt: true }), [img(a)], { do_image_splitting: false });
        const g = await m.model.generate({ ...inp, max_new_tokens: a.max || 64, do_sample: false, repetition_penalty: 1.1 });
        return m.proc.batch_decode(g.slice(null, [inp.input_ids.dims.at(-1), null]), { skip_special_tokens: true })[0];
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

  /* ================= runtime (browser only) ================= */
  const R = { folder: new Map(), idbKeys: new Set(), server: null, checked: false, loaded: {}, loading: {}, speed: {}, cancel: false, dl: null, emb: new Map(), textEmb: new Map() };
  const AIAPI = () => (typeof MB !== 'undefined' && MB.api && MB.api.ai) || null;
  const RT = () => { const a = AIAPI(); return a && a.runtime || null; };   // extension point requested from 70-ai.js (see CORE REQUESTS)
  // Same IndexedDB store as 70-ai.js ("mostabeen-ai"/"files", keys "owner/model/file"), so downloads are shared.
  const IDB = {
    db: null,
    open(){ if (this.db) return this.db; this.db = new Promise((ok, no) => { if (typeof indexedDB === 'undefined') return no(new Error('no idb')); const r = indexedDB.open('mostabeen-ai', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); this.db.catch(() => { this.db = null; }); return this.db; },
    async tx(mode, fn){ const db = await this.open(); return new Promise((ok, no) => { const t = db.transaction('files', mode), s = t.objectStore('files'); let res; const r = fn(s); if (r) r.onsuccess = () => { res = r.result; }; t.oncomplete = () => ok(res); t.onerror = () => no(t.error); t.onabort = () => no(t.error); }); },
    get(k){ return this.tx('readonly', s => s.get(k)); }, put(k, v){ return this.tx('readwrite', s => s.put(v, k)); }, keys(){ return this.tx('readonly', s => s.getAllKeys()); }
  };
  const isHttp = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
  function addScript(src){ return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('script ' + src)); }; document.head.appendChild(s); }); }
  async function lookup(k){
    const rt = RT(); if (rt && rt.lookup) { try { const b = await rt.lookup(k); if (b) return b; } catch (e) {} }
    if (R.folder.has(k)) return R.folder.get(k);
    if (R.idbKeys.has(k)) { try { const b = await IDB.get(k); if (b) return b; } catch (e) {} }
    if (R.server && R.server.has(k)) { try { const r = await fetch(PACK_ROOT + '/' + k); if (r.ok) return await r.blob(); } catch (e) {} }
    return null;
  }
  async function refresh(probe){
    try { R.idbKeys = new Set(await IDB.keys()); } catch (e) { R.idbKeys = new Set(); }
    // A vision pack unzipped next to the app announces itself through ai-models/index-vision.js (only probed over http, as in 70-ai.js).
    if (probe && !R.checked && isHttp()) { R.checked = true; try { if (!window.MB_AI_PACK_VISION) await addScript(PACK_ROOT + '/index-vision.js'); } catch (e) {}
      const idx = window.MB_AI_PACK_VISION; if (idx) { R.server = new Set(); Object.values(idx.models || {}).forEach(m => Object.keys(m.files || {}).forEach(f => R.server.add(m.id + '/' + f))); } }
  }
  const hasFile = k => R.folder.has(k) || R.idbKeys.has(k) || (R.server && R.server.has(k));
  function have(kind){ const c = VCATALOG[kind]; return !!c && c.files.every(f => hasFile(c.id + '/' + f)); }
  function where(kind){ const c = VCATALOG[kind], k = c.id + '/' + c.files[c.files.length - 1]; return R.folder.has(k) ? 'المجلد المختار' : R.idbKeys.has(k) ? 'مخزن المتصفح' : R.server && R.server.has(k) ? 'مجلد ai-models' : null; }
  function useFolder(files){ let n = 0; for (const f of files || []) { const k = vKey(f.webkitRelativePath || f.relPath || f.name); if (k) { R.folder.set(k, f); n++; } } const a = AIAPI(); if (a && a.useFolder) { try { a.useFolder(files); } catch (e) {} } return n; }
  async function download(kinds){
    const files = visionPackFiles(kinds).filter(x => !hasFile(x.model + '/' + x.file));
    const total = kinds.reduce((a, k) => a + VSIZES[k], 0) || 1; let done = 0; R.dl = { ctrl: new AbortController() };
    try { for (const x of files) {
      const res = await fetch(`https://huggingface.co/${x.model}/resolve/main/${x.file}`, { signal: R.dl.ctrl.signal });
      if (!res.ok) throw Object.assign(new Error('http ' + res.status), { ar: `تعذّر تنزيل ${x.file} (${res.status})` });
      const rd = res.body.getReader(), parts = []; let got = 0, last = 0;
      for (;;) { const { done: d, value } = await rd.read(); if (d) break; parts.push(value); got += value.length; if (performance.now() - last > 400) { last = performance.now(); busy(`تنزيل نماذج الصور: ${Math.round(100 * Math.min(1, (done + got) / total))}% (${fmtBytes(done + got)} من ${fmtBytes(total)})`); } }
      done += got; await IDB.put(x.model + '/' + x.file, new Blob(parts)); R.idbKeys.add(x.model + '/' + x.file);
    } } finally { R.dl = null; busy(); }
  }
  // Worker pool built from Blobs (works on file://), with the same runtime file as 70-ai.js. Lane "gen" runs Florence-2 and SmolVLM;
  // lanes "clip0".."clipN" run CLIP in parallel (N = min(2, cores/2)), each with its own copy of the small CLIP model.
  const WK = { seq: 0, lanes: {} };
  const CLIP_LANES = () => Math.max(1, Math.min(2, Math.floor(((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) / 2)));
  async function worker(lane){
    const L = WK.lanes[lane] || (WK.lanes[lane] = { w: null, up: null, calls: new Map(), loaded: {}, busy: 0 }); if (L.w) return L.up;
    busy('جارٍ تهيئة محرك فهم الصور…');
    const rt = RT();
    if (rt && rt.spawn) L.w = await rt.spawn(visionWorkerMain);   // preferred: 70-ai.js builds the worker
    else { if (!window.MB_AI_WORKER_SRC) await addScript('vendor/ai/worker-src.js');
      if (!WK.url) WK.url = URL.createObjectURL(new Blob(['self.window=self;\n', window.MB_AI_WORKER_SRC, '\n;(', visionWorkerMain.toString(), ')();'], { type: 'text/javascript' }));
      L.w = new Worker(WK.url); }
    const w = L.w;
    L.up = new Promise((ok, no) => {
      w.onerror = e => no(Object.assign(new Error(e.message || 'worker'), { ar: 'تعذّر تشغيل محرك فهم الصور في هذا المتصفح.' }));
      w.onmessage = async e => { const m = e.data;
        if (m.type === 'up') return ok(w);
        if (m.type === 'file') { const k = vKey(m.url); let buf = null; try { const b = k ? await lookup(k) : null; if (b) buf = await b.arrayBuffer(); } catch (err) {} if (L.w === w) w.postMessage({ type: 'reply', rid: m.rid, buf }, buf ? [buf] : []); return; }
        const c = L.calls.get(m.id); if (!c) return;
        if (m.type === 'progress') { if (c.onProgress) c.onProgress(m); return; }
        if (m.type === 'done') { L.calls.delete(m.id); L.busy--; m.error ? c.no(Object.assign(new Error(m.error), { ar: /bad_alloc|memory/i.test(m.error) ? 'لا تكفي ذاكرة المتصفح لهذا النموذج على هذا الجهاز.' : undefined })) : c.ok(m.result); } };
    });
    L.up.catch(() => {}); return L.up;
  }
  // kind "clip" -> least busy CLIP lane; others -> "gen".
  // Lanes per model: CLIP gets up to CLIP_LANES() parallel workers; Florence-2 and SmolVLM one each (measured: two Florence workers on 4 cores were slower, 59 s vs 38 s per image).
  function pickLane(kind){ const pre = kind === 'clip' ? 'clip' : kind === 'florence' ? 'flor' : 'vlm', k = kind === 'clip' ? CLIP_LANES() : 1; let best = pre + '0', b = 1e9;
    for (let i = 0; i < k; i++) { const L = WK.lanes[pre + i], n = L ? L.busy : 0; if (n < b) { b = n; best = pre + i; } } return best; }
  async function callLane(lane, op, args, hooks = {}, transfer = []){ const w = await worker(lane), L = WK.lanes[lane]; return new Promise((ok, no) => { const id = ++WK.seq; L.busy++; L.calls.set(id, { ok, no, ...hooks }); w.postMessage({ type: 'call', id, op, args }, transfer); }); }
  async function call(op, args, hooks = {}, transfer = []){ const lane = pickLane(args.kind); await ensureLoaded(lane, args.kind); return callLane(lane, op, args, hooks, transfer); }
  function stop(){ R.cancel = true; if (R.dl) R.dl.ctrl.abort(); const err = Object.assign(new Error('cancelled'), { ar: 'أُلغيت العملية.' });
    for (const L of Object.values(WK.lanes)) { if (!L.w || !L.calls.size) continue; L.w.terminate(); L.calls.forEach(c => c.no(err)); L.calls.clear(); L.w = null; L.up = null; L.loaded = {}; L.busy = 0; } R.loaded = {}; }
  const missing = kind => Object.assign(new Error('missing ' + kind), { ar: `النموذج «${VCATALOG[kind].ar}» غير موجود على هذا الجهاز. اختر مجلد النماذج أو نزّله.`, missing: kind });
  async function load(kind){ if (R.loaded[kind]) return; await refresh(true); if (!have(kind)) throw missing(kind); R.loaded[kind] = true; }
  async function ensureLoaded(lane, kind){
    const L = WK.lanes[lane] || (await worker(lane), WK.lanes[lane]); if (L.loaded[kind] === true) return; if (L.loaded[kind]) return L.loaded[kind];
    if (!have(kind)) throw missing(kind);
    const c = VCATALOG[kind], t0 = performance.now(); busy(`جارٍ تحميل ${c.ar}…`);
    L.loaded[kind] = callLane(lane, 'load', { kind, arch: c.arch, model: c.id, dtype: c.dtype }, { onProgress: p => busy(`جارٍ قراءة ${c.ar}: ${Math.round(100 * p.loaded / p.total)}%`) })
      .then(() => { L.loaded[kind] = true; R.speed[kind] = Object.assign(R.speed[kind] || {}, { loadMs: performance.now() - t0 }); }, e => { delete L.loaded[kind]; throw e; });
    return L.loaded[kind];
  }
  function timed(kind, op, ms){ const s = R.speed[kind] = R.speed[kind] || {}; const o = s[op] = s[op] || { n: 0, ms: 0 }; o.n++; o.ms += ms; }
  function guard(){ if (R.cancel) { R.cancel = false; throw Object.assign(new Error('cancelled'), { ar: 'أُلغيت العملية.' }); } }
  // Blob -> RGBA pixels (longest side <= max), decoded in the page (the worker never decodes files).
  async function pixels(blob, max = 768){
    const bmp = await createImageBitmap(blob); const { w, h, s } = fitSize(bmp.width, bmp.height, max);
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h); const d = g.getImageData(0, 0, w, h);
    const r = { buf: d.data.buffer, w, h, ow: bmp.width, oh: bmp.height, s }; if (bmp.close) bmp.close(); return r;
  }
  async function thumb(blob, max = 320){ try { const bmp = await createImageBitmap(blob), { w, h } = fitSize(bmp.width, bmp.height, max), c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(bmp, 0, 0, w, h); if (bmp.close) bmp.close(); return c.toDataURL('image/jpeg', 0.8); } catch (e) { return ''; } }
  const keyOf = b => b ? [b.name || '', b.size, b.lastModified || ''].join('|') : '';
  async function florence(blob, task, max){ await load('florence'); guard(); const px = await pixels(blob, 768), t0 = performance.now();
    const r = await call('florence', { kind: 'florence', task, max, buf: px.buf, w: px.w, h: px.h }, {}, [px.buf]); timed('florence', task, performance.now() - t0); return { r, size: [px.w, px.h] }; }
  async function caption(blob, opts = {}){ const task = opts.detail === 'more' ? '<MORE_DETAILED_CAPTION>' : opts.detail ? '<DETAILED_CAPTION>' : '<CAPTION>'; const { r } = await florence(blob, task, opts.detail ? 160 : 60); return { text: String(r || '').trim(), task, label: LBL }; }
  async function detect(blob){ const { r, size } = await florence(blob, '<OD>', 256); return { ...summarizeOD(r), size, label: LBL }; }
  async function ocr(blob){ const { r, size } = await florence(blob, '<OCR_WITH_REGION>', 512); const lines = ocrRegions(r); return { text: lines.map(l => l.text).join('\n'), lines, size, label: LBL }; }
  // Image embeddings are cached per file content (SHA-256) in IndexedDB "mostabeen-vision" (own DB, nothing leaves the device).
  const EDB = {
    db: null,
    open(){ if (this.db) return this.db; this.db = new Promise((ok, no) => { if (typeof indexedDB === 'undefined') return no(new Error('no idb')); const r = indexedDB.open('mostabeen-vision', 1); r.onupgradeneeded = () => r.result.createObjectStore('emb'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); this.db.catch(() => { this.db = null; }); return this.db; },
    async get(k){ try { const db = await this.open(); return await new Promise(ok => { const r = db.transaction('emb').objectStore('emb').get(k); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); }); } catch (e) { return null; } },
    async put(k, v){ try { const db = await this.open(); await new Promise(ok => { const t = db.transaction('emb', 'readwrite'); t.objectStore('emb').put(v, k); t.oncomplete = ok; t.onerror = ok; }); } catch (e) {} }
  };
  const HASH = new WeakMap();
  async function hashOf(blob){ if (HASH.has(blob)) return HASH.get(blob); let h = keyOf(blob);
    try { const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()); h = [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join(''); } catch (e) {}
    HASH.set(blob, h); return h; }
  async function embedImage(blob){
    const k = await hashOf(blob), ck = VCATALOG.clip.id + ':' + k; if (R.emb.has(ck)) return R.emb.get(ck);
    const stored = await EDB.get(ck); if (stored) { const v = new Float32Array(stored); R.emb.set(ck, v); return v; }
    await load('clip'); guard(); const px = await pixels(blob, 448), t0 = performance.now();
    const r = await call('clipImage', { kind: 'clip', buf: px.buf, w: px.w, h: px.h }, {}, [px.buf]); timed('clip', 'image', performance.now() - t0);
    const v = l2norm(r.data); R.emb.set(ck, v); EDB.put(ck, v.buffer.slice(0)); return v;
  }
  // Embeddings of many images in parallel over the CLIP lanes (order kept; failures -> null).
  async function embedMany(blobs, onStep){ const out = new Array(blobs.length).fill(null); let next = 0, done = 0;
    const lane = async () => { while (next < blobs.length) { const i = next++; guard(); try { out[i] = await embedImage(blobs[i]); } catch (e) { if (e.missing || /cancel/.test(e.message)) throw e; } done++; if (onStep) onStep(done, blobs.length); } };
    await Promise.all(Array.from({ length: CLIP_LANES() }, lane)); return out; }
  async function embedTexts(texts){
    const need = texts.filter(t => !R.textEmb.has(t)); if (need.length) { await load('clip'); const t0 = performance.now();
      for (let i = 0; i < need.length; i += 32) { const part = need.slice(i, i + 32), r = await call('clipText', { kind: 'clip', texts: part }), d = r.dims[1]; part.forEach((t, j) => R.textEmb.set(t, l2norm(r.data.slice(j * d, (j + 1) * d)))); }
      timed('clip', 'text', performance.now() - t0); }
    return texts.map(t => R.textEmb.get(t));
  }
  async function embedText(text){ return (await embedTexts([String(text || '')]))[0]; }
  // Labels [{ar, en:[prompts]}] (or text lines "عربي | english") -> ranked [{ar, p, sim}].
  async function labelVecs(labels){
    const ls = typeof labels === 'string' ? parseLabels(labels) : (labels || DEFAULT_LABELS);
    const fixed = []; for (const l of ls) { let en = (l.en || []).filter(Boolean); if (!en.length) { const t = await toEnglish(l.ar); if (t.en) en = [t.en]; } if (en.length) fixed.push({ ar: l.ar, en }); }
    const vecs = []; for (const l of fixed) vecs.push(mean(await embedTexts(l.en))); return { labels: fixed, vecs, skipped: ls.length - fixed.length };
  }
  async function classify(blob, labels){ const L = await labelVecs(labels), v = await embedImage(blob); const r = rankLabels(v, L.vecs, L.labels); return { ranking: r, confident: confident(r), skipped: L.skipped, label: LBL }; }
  async function askImage(blob, question){
    await load('vlm'); guard(); let q = String(question || '').trim(), qEn = q; if (!q) throw Object.assign(new Error('no question'), { ar: 'اكتب سؤالاً.' });
    if (hasArabic(q)) { const t = await toEnglish(q); qEn = t.en || q; }
    const px = await pixels(blob, 512), t0 = performance.now();
    const out = await call('vlm', { kind: 'vlm', question: qEn, max: 64, buf: px.buf, w: px.w, h: px.h }, {}, [px.buf]); timed('vlm', 'ask', performance.now() - t0);
    const en = cleanAnswer(out); return { question: q, questionEn: qEn, answer: en, answerAr: await toArabic(en), label: LBL };
  }
  // Language model of 70-ai.js (optional): Arabic <-> English. Without it, Arabic stays empty / the dictionary is used.
  const llmReady = () => { const a = AIAPI(); try { return !!(a && (a.translate || a.rewrite) && (!a.ready || a.ready('llm'))); } catch (e) { return false; } };
  async function toArabic(en){
    if (!en || !llmReady()) return null; const a = AIAPI();
    try { const r = a.translate ? await a.translate(en, 'ar') : await a.rewrite(en, 'ترجم هذا النص الإنجليزي إلى العربية الفصحى ترجمة أمينة دون إضافة أو حذف، وأعد الترجمة فقط'); return hasArabic(r) ? String(r).trim() : null; } catch (e) { return null; }
  }
  async function toEnglish(ar){
    const q = String(ar || '').trim(); if (!q || isLatin(q)) return { en: q, via: 'none', unknown: [] };
    const d = queryToEnglish(q); if (!d.unknown.length && d.en) return { ...d, via: 'dict' };
    if (llmReady()) { const a = AIAPI(); try { const r = a.translate ? await a.translate(q, 'en') : await a.rewrite(q, 'Translate this Arabic text into short plain English. Output English words only, no Arabic and no explanation'); const s = String(r || '').split('\n')[0].replace(/["“”]/g, '').trim(); if (isLatin(s)) return { en: s, via: 'llm', unknown: [] }; } catch (e) {} }
    return { ...d, via: 'dict' };
  }
  // items: [{blob|file, name}] -> ranked hits for an Arabic or English text query.
  async function search(items, query, opts = {}){
    const t = await toEnglish(query); if (!t.en) return { hits: [], en: '', unknown: t.unknown, via: t.via };
    const q = await embedText(t.en.length < 40 && !/^(a|an|the)\s/i.test(t.en) ? 'a photo of ' + t.en : t.en), vecs = [];
    for (let i = 0; i < items.length; i++) { guard(); if (items.length > 4) busy(`حساب بصمات الصور: ${i + 1} من ${items.length}`); try { vecs.push(items[i].vec || await embedImage(items[i].blob || items[i].file)); } catch (e) { if (e.missing) throw e; vecs.push(null); } }
    busy(); const hits = topK(q, vecs, opts.k || 12, opts.min != null ? opts.min : 0.22).map(h => ({ ...h, name: items[h.i].name }));
    return { hits, en: t.en, unknown: t.unknown, via: t.via, label: LBL };
  }
  async function duplicates(items, thr = 0.95){ const vecs = await embedMany(items.map(x => x.blob || x.file), (d, n) => busy(`حساب بصمات الصور: ${d} من ${n}`)); busy(); return nearDuplicates(vecs, thr); }
  const ready = kind => { try { return kind ? have(kind) : Object.keys(VCATALOG).some(have); } catch (e) { return false; } };
  function status(){ return { models: Object.keys(VCATALOG).map(k => ({ kind: k, id: VCATALOG[k].id, available: have(k), where: where(k), loaded: !!R.loaded[k], bytes: VSIZES[k], speed: R.speed[k] || null })), device: 'wasm', llm: llmReady() }; }

  /* ================= analysis of a list of images ================= */
  // Default batch = CLIP only (fast, parallel). Captions/objects run on demand when an image's details are opened, unless ticked for the batch.
  const OPTS0 = { cap: false, detail: false, od: false, ocr: false, cls: true, ar: false, max: 200 };
  async function analyzeOne(it, o, labels){
    const blob = it.blob, x = it.res; x.err = []; const t0 = performance.now();
    if (!x.thumb) x.thumb = await thumb(blob);
    const step = async (name, fn) => { try { guard(); await fn(); } catch (e) { if (/cancel/.test(e.message)) throw e; if (e.missing) x.err.push(e.ar); else { console.warn(e); x.err.push(`${name}: ${(e.ar || String(e.message || e)).slice(0, 120)}`); } } };
    if (o.cap) await step('الوصف', async () => { const c = await caption(blob, { detail: o.detail ? 'more' : false }); x.cap = c.text; x.capAr = null; });
    if (o.od) await step('كشف الأشياء', async () => { const d = await detect(blob); Object.assign(x, { objects: d.objects, faces: d.faces, persons: d.persons, boxes: d.boxes, size: d.size }); });
    if (o.ocr) await step('قراءة النص', async () => { const r = await ocr(blob); x.ocr = r.text; x.lines = r.lines; x.size = r.size; });
    if (o.cls) await step('التصنيف', async () => { const L = labels || await labelVecs(V.labels); const v = await embedImage(blob); x.cls = rankLabels(v, L.vecs, L.labels); x.sure = confident(x.cls); });
    if (o.ar && x.cap) await step('الترجمة', async () => { x.capAr = await toArabic(x.cap); });
    x.flags = privacyFlags(x); x.ms = performance.now() - t0; x.done = true;
  }

  /* ================= UI ================= */
  const V = { labels: labelsText(DEFAULT_LABELS), o: { ...OPTS0 }, tab: {}, panel: {} };
  const ST = P => V.tab[P] || (V.tab[P] = { items: [], key: '', sel: -1, running: false, prog: '', err: '', q: '', hits: null, dupThr: 0.95, dups: null, vqa: {} });
  let running = false;
  const rerender = () => { if (typeof render === 'function' && !MB.quiet) render(); };
  const errAr = e => (e && e.ar) || 'تعذّر تنفيذ العملية: ' + String(e && e.message || e).slice(0, 160);
  const lbl = () => `<span class="pill warn">${LBL}</span>`;
  async function run(P, fn){
    if (running) { toast('عملية فهم صور أخرى قيد التنفيذ'); return; }
    running = true; R.cancel = false; const s = ST(P); s.err = ''; s.running = true; rerender();
    try { await fn(s); } catch (e) { if (!/cancel/.test(e.message)) console.warn(e); s.err = errAr(e); }
    finally { running = false; s.running = false; s.prog = ''; busy(); rerender(); }
  }
  // Images of the current corpus, or inside the current document (Word/PowerPoint media, HTML data: images, PDF pages).
  function corpusItems(){ let c = null; try { c = MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current(); } catch (e) {}
    return ((c && c.items) || []).filter(it => it && (it.file || it.blob) && (it.type === 'image' || /^image\//.test((it.file || it.blob).type || '') || /\.(jpe?g|png|gif|webp|bmp)$/i.test(it.name || ''))).map(it => ({ name: it.path || it.name || (it.file && it.file.name) || 'صورة', blob: it.file || it.blob })); }
  async function docItems(){
    const d = typeof D !== 'undefined' ? D : null, out = []; if (!d) return out;
    if (d.bytes && /Word|PowerPoint|Excel/.test(d.kind || '')) { try { await MB.lib('jszip'); const z = await JSZip.loadAsync(d.bytes);
      for (const n of Object.keys(z.files).filter(n => /^(word|ppt|xl)\/media\/[^/]+\.(png|jpe?g|gif|bmp|webp)$/i.test(n)).sort()) { const b = await z.file(n).async('blob'); out.push({ name: n.split('/').pop(), blob: new Blob([b], { type: /png$/i.test(n) ? 'image/png' : 'image/jpeg' }) }); } } catch (e) {} }
    (d.images || []).forEach((im, i) => { const m = /^data:(image\/[a-z+]+);base64,(.*)$/i.exec(im.src || ''); if (m) { try { const bin = atob(m[2]), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); out.push({ name: im.alt || 'صورة ' + (i + 1), blob: new Blob([u], { type: m[1] }) }); } catch (e) {} } });
    if (d.pdf && !out.length) { const N = Math.min(d.pdf.numPages, 20);
      for (let p = 1; p <= N; p++) { try { const page = await d.pdf.getPage(p), vp = page.getViewport({ scale: 1.5 }), c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); await page.render({ canvasContext: g, viewport: vp }).promise;
        out.push({ name: 'صفحة ' + p, blob: await new Promise(ok => c.toBlob(ok, 'image/png')) }); c.width = c.height = 0; } catch (e) {} } }
    return out;
  }
  async function collect(P){ const s = ST(P), list = P === 'visiondoc' ? await docItems() : corpusItems(), key = list.map(x => x.name + ':' + (x.blob && x.blob.size)).join('|');
    if (key !== s.key) { s.key = key; s.items = list.map(x => ({ ...x, res: { name: x.name } })); s.sel = -1; s.hits = null; s.dups = null; } return s.items; }
  async function analyzeAll(P){ await run(P, async s => {
    const items = await collect(P), o = V.o, n = Math.min(items.length, Math.max(1, o.max | 0)); if (!items.length) throw Object.assign(new Error('none'), { ar: 'لا صور لتحليلها.' });
    const labels = o.cls ? await (async () => { try { return await labelVecs(V.labels); } catch (e) { if (e.missing) return null; throw e; } })() : null; if (o.cls && !labels) o.cls = false;
    const t0 = performance.now(), sub = items.slice(0, n);
    if (labels) { await embedMany(sub.map(x => x.blob), (d, m) => { s.prog = `تصنيف الصور: ${d} من ${m}…`; busy(s.prog); const el = document.getElementById(P + '-prog'); if (el) el.textContent = s.prog; }); }
    const heavy = o.cap || o.od || o.ocr;
    let next = 0, fin = 0; const lane = async () => { while (next < n) { const i = next++; await analyzeOne(items[i], o, labels); fin++;
      if (heavy) { s.prog = `وصف الصور: ${fin} من ${n}…`; busy(s.prog); const el = document.getElementById(P + '-prog'); if (el) el.textContent = s.prog; } await new Promise(r => setTimeout(r, 0)); } };
    await Promise.all(Array.from({ length: 1 }, lane));
    s.batchMs = performance.now() - t0; s.batchN = n;
    if (o.cls === false && V.o.cls === false && !labels) V.o.cls = true;
  }); }
  const pct = x => `<span class="stat">${Math.round(100 * x)}%</span>`;
  function modelsHTML(P){
    const st = status(), miss = st.models.filter(m => !m.available), sp = (k, op) => { const s = R.speed[k] && R.speed[k][op]; return s ? `<span class="stat">${(s.ms / s.n / 1000).toFixed(1)}</span> ث` : '—'; };
    return `<details ${miss.length ? 'open' : ''}><summary>النماذج المحلية (${st.models.length - miss.length} من ${st.models.length} متاحة)</summary>
      <div class="scroll"><table><thead><tr><th>النموذج</th><th>الحالة</th><th class="n">الحجم</th><th class="n">زمن التحميل</th><th class="n">زمن العملية لكل صورة</th></tr></thead><tbody>
      ${st.models.map(m => `<tr><td>${esc(VCATALOG[m.kind].ar)}<br><span class="small muted" dir="ltr">${esc(m.id)}</span></td><td>${m.available ? `<span class="pill ok">متاح</span> <span class="small muted">${esc(m.where || '')}</span>` : '<span class="pill warn">غير موجود</span>'}${m.loaded ? ' <span class="pill">محمَّل</span>' : ''}</td>
        <td class="n">${fmtBytes(m.bytes)}</td><td class="n">${m.speed && m.speed.loadMs ? `<span class="stat">${(m.speed.loadMs / 1000).toFixed(1)}</span> ث` : '—'}</td>
        <td class="n small">${m.kind === 'florence' ? `وصف ${sp('florence', '<CAPTION>')} · أشياء ${sp('florence', '<OD>')} · نص ${sp('florence', '<OCR_WITH_REGION>')}` : m.kind === 'clip' ? `صورة ${sp('clip', 'image')}` : `سؤال ${sp('vlm', 'ask')}`}</td></tr>`).join('')}</tbody></table></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn" for="${P}-folder" id="${P}-folder-lbl" tabindex="0">اختر مجلد النماذج (ai-models)</label><input id="${P}-folder" type="file" webkitdirectory multiple hidden>
        ${miss.length ? `<button type="button" id="${P}-dl">نزّل الناقص من الإنترنت (${fmtBytes(miss.reduce((a, m) => a + m.bytes, 0))})</button>` : ''}</div>
      <p class="muted small">تعمل النماذج على المعالج المركزي (WASM بخيط واحد) دون أي اتصال؛ التنزيل لا يحدث إلا بضغطة صريحة ويُحفظ في مخزن المتصفح. على جهاز بلا إنترنت: فكّ ضغط حزمة «vision» بجوار app.html ثم اختر مجلد ai-models. ${st.llm ? 'الترجمة إلى العربية بالنموذج اللغوي المحلي متاحة.' : 'الترجمة إلى العربية تحتاج النموذج اللغوي من تبويب الذكاء الاصطناعي؛ بدونه يبقى الوصف بالإنجليزية.'}</p></details>`;
  }
  function boxesSVG(x){ if (!x.thumb || !x.size || !(x.boxes || []).length) return x.thumb ? `<img src="${x.thumb}" alt="${esc('معاينة ' + x.name)}" style="max-width:100%;max-height:300px;border-radius:6px">` : '';
    const [w, h] = x.size; return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;max-width:480px;height:auto;border-radius:6px" role="img" aria-label="${esc('الأشياء المكتشفة في ' + x.name)}"><image href="${x.thumb}" width="${w}" height="${h}"/>${x.boxes.slice(0, 60).map(b => { const [x1, y1, x2, y2] = b.box; return `<rect x="${x1}" y="${y1}" width="${Math.max(1, x2 - x1)}" height="${Math.max(1, y2 - y1)}" fill="none" stroke="#e0a800" stroke-width="${Math.max(2, w / 250)}"/><text x="${x1 + 3}" y="${y1 + Math.max(12, w / 40)}" font-size="${Math.max(12, w / 40)}" fill="#ffd54a" stroke="#000" stroke-width="0.6">${esc(arLabel(b.label) || b.label)}</text>`; }).join('')}</svg>`; }
  function clsHTML(x){ if (!x.cls) return ''; return `<p>الفئة: <b>${esc(x.cls[0].ar)}</b> ${pct(x.cls[0].p)} ${x.sure ? '' : '<span class="pill warn">غير حاسم</span>'} <span class="small muted">· التالية: ${x.cls.slice(1, 3).map(c => esc(c.ar) + ' ' + Math.round(100 * c.p) + '%').join('، ')}</span></p>`; }
  function objHTML(x){ return x.objects ? `<p>الأشياء: ${x.objects.length ? x.objects.slice(0, 12).map(o => `${esc(o.ar || o.en)} <span class="num">×${o.n}</span>`).join('، ') : '<span class="muted">لم يُكشف شيء</span>'} · الوجوه <span class="stat">${x.faces}</span> · الأشخاص <span class="stat">${x.persons}</span></p>` : ''; }
  function capHTML(x, P, i){ return x.cap ? `<p dir="ltr" lang="en" class="small" style="text-align:left">${esc(x.cap)}</p>${x.capAr ? `<p dir="rtl">${esc(x.capAr)}</p>` : llmReady() ? `<button type="button" id="${P}-tr-${i}" data-vision-tr="${i}">ترجم الوصف إلى العربية</button>` : ''}` : ''; }
  function detailHTML(P, i){ const s = ST(P), it = s.items[i]; if (!it) return ''; const x = it.res, q = s.vqa[i] || {};
    return `<div class="sheet"><h3>${esc(x.name)}</h3><p>${lbl()}</p><div class="grid2"><div>${boxesSVG(x)}</div><div>
      ${clsHTML(x)}${capHTML(x, P, i)}${objHTML(x)}${(x.flags || []).map(f => `<span class="pill ${f.severity >= 4 ? 'bad' : 'warn'}">${esc(f.t)}</span>`).join(' ')}
      ${x.ocr != null ? `<h4>النص المقروء (Florence-2، للنص اللاتيني)</h4><div class="paper small" dir="auto" style="white-space:pre-wrap;max-height:200px;overflow:auto">${esc(x.ocr) || '<span class="muted">لا نص</span>'}</div>` : ''}
      ${x.cls ? `<details><summary>كل الفئات</summary>${barList ? '' : ''}<table><tbody>${x.cls.map(c => `<tr><td>${esc(c.ar)}</td><td class="n">${pct(c.p)}</td><td class="n small muted">تشابه <span class="num">${c.sim.toFixed(3)}</span></td></tr>`).join('')}</tbody></table></details>` : ''}
      ${(x.err || []).length ? `<p class="small muted">${x.err.map(esc).join(' · ')}</p>` : ''}
      <h4>اسأل عن الصورة</h4><div class="row" style="gap:6px;flex-wrap:wrap"><input id="${P}-q-${i}" data-vision-qi="${i}" type="text" value="${esc(q.q || '')}" placeholder="مثال: كم شخصاً في الصورة؟" style="flex:1;min-width:160px"><button type="button" id="${P}-ask-${i}" data-vision-ask="${i}" ${s.running ? 'disabled' : ''}>اسأل</button></div>
      ${q.answer ? `<p>${lbl()}</p><p class="small muted">السؤال المرسل للنموذج: <span dir="ltr">${esc(q.questionEn)}</span></p><p dir="ltr" lang="en" style="text-align:left">${esc(q.answer)}</p>${q.answerAr ? `<p>${esc(q.answerAr)}</p>` : ''}` : ''}
      <p class="muted small">السؤال والجواب بنموذج صغير جداً (256 مليون معامل، إنجليزي): يصيب في الأسئلة البسيطة (ما الرياضة؟ كم قطة؟) ويخطئ كثيراً في الأرقام الدقيقة والنصوص الصغيرة، فلا تعتمد إجابته دون نظر.</p></div></div></div>`; }
  function tabHTML(P){
    const s = ST(P), o = V.o, list = s.items, done = list.filter(it => it.res.done);
    if (!s.key && !s.collecting) { s.collecting = true; setTimeout(() => collect(P).then(() => { s.collecting = false; rerender(); }), 0); }
    const flags = done.filter(it => (it.res.flags || []).length).length, faces = done.reduce((a, it) => a + (it.res.faces || 0), 0);
    const cats = {}; done.forEach(it => { if (it.res.cls) cats[it.res.cls[0].ar] = (cats[it.res.cls[0].ar] || 0) + 1; });
    return `<div class="sheet"><h2>فهم الصور بالذكاء المحلي</h2>
      <p class="muted small">يصف كل صورة بجملة أو فقرة، ويكشف الأشياء ويعدّ الوجوه والأشخاص (عدّ فقط، دون أي تعرّف على الهوية)، ويقرأ النص اللاتيني، ويصنّف الصورة في فئات عربية تعدّلها، ويبحث في الصور بنص عربي، ويكشف الصور المتقاربة دلالياً. يفترض صوراً واضحة؛ النماذج مدرَّبة على الإنجليزية ولا تقرأ النص العربي (استعمل التعرّف الضوئي في تبويب الصور لذلك)، وكل ناتج تقديري يحتاج مراجعتك.</p>
      ${modelsHTML(P)}
      <p>${list.length ? `<span class="stat">${list.length}</span> صورة ${P === 'visiondoc' ? 'في المستند' : 'في المجموعة'}` : '<span class="muted">لا صور هنا بعد.</span>'}</p>
      <fieldset><legend>التحليل</legend><div class="row" style="gap:10px;flex-wrap:wrap">
        ${[['cap', 'وصف الصورة'], ['detail', 'وصف مفصّل (أبطأ)'], ['od', 'كشف الأشياء وعدّ الوجوه'], ['ocr', 'قراءة النص اللاتيني'], ['cls', 'التصنيف في الفئات'], ['ar', 'ترجمة الوصف إلى العربية']].map(([k, t]) => `<label class="check"><input type="checkbox" id="${P}-o-${k}" data-vision-opt="${k}" ${o[k] ? 'checked' : ''}${k === 'ar' && !llmReady() ? ' disabled' : ''}> ${t}</label>`).join('')}
        <label>أقصى عدد صور <input type="number" id="${P}-o-max" data-vision-opt="max" min="1" max="500" value="${o.max}" style="width:5em"></label></div>
        <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:6px"><button type="button" class="primary" id="${P}-run" ${s.running || !list.length ? 'disabled' : ''}>حلّل الصور</button>${s.running ? `<button type="button" id="${P}-stop">إيقاف</button>` : ''}
        ${done.length && !s.running ? `<button type="button" id="${P}-csv">تنزيل النتائج CSV</button><button type="button" id="${P}-json">تنزيل النتائج JSON</button>` : ''}</div>
        <p class="small" id="${P}-prog" aria-live="polite">${esc(s.prog)}</p>${s.batchN && !s.running ? `<p class="small muted">آخر دفعة: <span class="stat">${s.batchN}</span> صورة في <span class="stat">${(s.batchMs / 1000).toFixed(1)}</span> ث (<span class="stat">${Math.round(s.batchMs / s.batchN)}</span> م.ث لكل صورة). الوصف وكشف الأشياء يُحسبان عند فتح «التفاصيل» ما لم تُفعّلهما للدفعة.</p>` : ''}${s.err ? `<p class="pill bad" style="white-space:normal">${esc(s.err)}</p>` : ''}</fieldset>
      <details><summary>الفئات (عربي | أوصاف إنجليزية للنموذج، سطر لكل فئة)</summary><textarea id="${P}-labels" data-vision-labels="1" rows="8" style="width:100%" dir="auto">${esc(V.labels)}</textarea>
        <button type="button" id="${P}-labels-reset">استعد الفئات الافتراضية</button><p class="muted small">النموذج يفهم الإنجليزية: اكتب بعد «|» وصفاً أو أكثر مفصولاً بـ«;». الفئة بلا وصف إنجليزي تُترجم بالقاموس المدمج أو بالنموذج اللغوي إن توفّر، وإلا تُهمل. النسب تُقارن الفئات المكتوبة فقط: صورة لا تنتمي لأيّ منها ستُنسب لأقربها.</p></details>
      ${done.length ? `<div class="tiles"><div class="tile"><b class="num">${done.length}</b><span>صورة حُلّلت</span></div><div class="tile"><b class="num">${faces}</b><span>وجهاً مكتشفاً</span></div><div class="tile"><b class="num">${flags}</b><span>صورة بتنبيه خصوصية</span></div><div class="tile"><b class="num">${Object.keys(cats).length}</b><span>فئة ظاهرة</span></div></div>
        <p>${lbl()}</p>${Object.keys(cats).length ? barList(Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v]), done.length) : ''}
        <div class="scroll"><table><thead><tr><th>الصورة</th><th>الاسم</th><th>الفئة</th><th>الوصف</th><th class="n">وجوه</th><th>تنبيه</th><th></th></tr></thead><tbody>
        ${list.map((it, i) => { const x = it.res; if (!x.done) return ''; return `<tr><td>${x.thumb ? `<img src="${x.thumb}" alt="" style="width:64px;max-height:48px;object-fit:contain">` : ''}</td><td>${esc(x.name)}</td><td>${x.cls ? esc(x.cls[0].ar) + ' ' + pct(x.cls[0].p) : '—'}</td><td class="small"><span dir="ltr">${esc((x.cap || '').slice(0, 140))}</span>${x.capAr ? '<br>' + esc(x.capAr.slice(0, 140)) : ''}</td><td class="n">${x.faces != null ? x.faces : '—'}</td><td>${(x.flags || []).map(f => `<span class="pill ${f.severity >= 4 ? 'bad' : 'warn'}">${esc(f.t)}</span>`).join(' ')}</td>
          <td><button type="button" id="${P}-show-${i}" data-vision-show="${i}">${s.sel === i ? 'إخفاء' : 'التفاصيل'}</button></td></tr>`; }).join('')}</tbody></table></div>` : ''}</div>
      ${s.sel >= 0 ? detailHTML(P, s.sel) : ''}
      <div class="sheet"><h2>البحث في الصور بالنص</h2><p class="muted small">يحوّل سؤالك إلى الإنجليزية (بالقاموس المدمج أو بالنموذج اللغوي المحلي) ثم يرتّب الصور بتشابه CLIP. يصلح لأوصاف بصرية (قطة، سيارة حمراء، خريطة)، لا للأسماء ولا للنص المكتوب داخل الصورة.</p>
        <div class="row" style="gap:6px;flex-wrap:wrap"><input type="search" id="${P}-q" data-vision-q="1" value="${esc(s.q)}" placeholder="مثال: سيارة حمراء في شارع" style="flex:1;min-width:180px"><button type="button" id="${P}-search" ${s.running || !list.length ? 'disabled' : ''}>ابحث</button></div>
        ${s.hits ? `<p>${lbl()}</p><p class="small muted">النص المستخدم: <span dir="ltr">${esc(s.hits.en || '—')}</span>${s.hits.unknown && s.hits.unknown.length ? ` · كلمات لم تُفهم: ${esc(s.hits.unknown.join('، '))}` : ''}</p>
          ${s.hits.hits.length ? `<div class="row" style="gap:8px;flex-wrap:wrap">${s.hits.hits.map(h => { const x = list[h.i].res; return `<figure style="margin:0;width:130px"><img src="${x.thumb || ''}" alt="${esc(x.name)}" style="width:130px;height:96px;object-fit:contain"><figcaption class="small">${esc(x.name)}<br>تشابه <span class="num">${h.score.toFixed(3)}</span></figcaption></figure>`; }).join('')}</div>` : '<p class="muted">لا نتائج فوق حدّ التشابه (0.22).</p>'}` : ''}</div>
      <div class="sheet"><h2>الصور المتقاربة دلالياً</h2><p class="muted small">يقارن بصمات CLIP (جيب تمام التمام بين المتجهات): يلتقط نسخاً معدّلة القصّ أو اللون أو الحجم التي تفوتها البصمة الإدراكية، لكنه قد يجمع صورتين مختلفتين لمشهد متشابه جداً. الحدّ الافتراضي 0.95.</p>
        <div class="row" style="gap:6px;flex-wrap:wrap"><label>الحدّ <input type="number" id="${P}-thr" data-vision-thr="1" min="0.8" max="0.999" step="0.005" value="${s.dupThr}" style="width:6em"></label><button type="button" id="${P}-dups" ${s.running || list.length < 2 ? 'disabled' : ''}>اكشف المتقارب</button></div>
        ${s.dups ? (s.dups.pairs.length ? `<p>${lbl()}</p><ul class="clean">${s.dups.pairs.slice(0, 100).map(p => `<li>${esc(list[p.i].name)} ↔ ${esc(list[p.j].name)} · تشابه <span class="stat">${p.score.toFixed(3)}</span></li>`).join('')}</ul><p class="small muted"><span class="num">${s.dups.groups.length}</span> مجموعة متقاربة.</p>` : '<p class="muted">لا أزواج فوق الحد.</p>') : ''}</div>`;
  }
  // Section for the single-image view of 62-images (MB.api.image.render may call MB.api.vision.panel(info)).
  function panel(info){ if (!info || !info.name) return ''; const x = V.panel[info.name];
    return `<div class="sheet"><h3>الوصف والتصنيف بالذكاء المحلي</h3>${x && x.done ? `<p>${lbl()}</p>${clsHTML(x)}${x.cap ? `<p dir="ltr" lang="en" class="small" style="text-align:left">${esc(x.cap)}</p>${x.capAr ? `<p>${esc(x.capAr)}</p>` : ''}` : ''}${objHTML(x)}${(x.flags || []).map(f => `<span class="pill warn">${esc(f.t)}</span>`).join(' ')}${(x.err || []).length ? `<p class="small muted">${x.err.map(esc).join(' · ')}</p>` : ''}`
      : `<button type="button" id="vision-panel-run" data-vision-panel="${esc(info.name)}" ${running ? 'disabled' : ''}>صِف الصورة وصنّفها (على الجهاز)</button>`}<p class="muted small">وصف وتصنيف تقديريان بنماذج Florence-2 وCLIP المحلية؛ لا تعرّف على الأشخاص.</p></div>`; }
  function blobByName(name){ const c = corpusItems().find(x => x.name === name || x.name.endsWith('/' + name)); if (c) return c.blob; for (const P of ['vision', 'visiondoc']) { const it = ST(P).items.find(x => x.name === name); if (it) return it.blob; } return null; }
  function click(t){
    const id = t.id || ''; if (!/^vision/.test(id)) return false;
    if (t.dataset.visionPanel != null) { const name = t.dataset.visionPanel, b = blobByName(name); if (!b) { toast('تعذّر الوصول إلى ملف الصورة'); return true; }
      run('vision', async () => { const x = V.panel[name] = { name }; const L = await labelVecs(V.labels).catch(e => { if (e.missing) return null; throw e; }); await analyzeOne({ blob: b, res: x }, { cap: true, od: true, cls: !!L, ar: llmReady() }, L); }); return true; }
    const P = id.startsWith('visiondoc') ? 'visiondoc' : 'vision', a = id.slice(P.length + 1), s = ST(P);
    if (a === 'folder-lbl') { const i = document.getElementById(P + '-folder'); if (i) i.click(); return true; }
    if (a === 'dl') { const kinds = Object.keys(VCATALOG).filter(k => !have(k)); run(P, async () => { await download(kinds); toast('نُزّلت نماذج الصور وحُفظت في المتصفح'); }); return true; }
    if (a === 'run') { analyzeAll(P); return true; }
    if (a === 'stop') { stop(); return true; }
    if (a === 'labels-reset') { V.labels = labelsText(DEFAULT_LABELS); rerender(); return true; }
    if (a === 'csv') { saveFile('mostabeen-vision.csv', toCSV(s.items.filter(x => x.res.done).map(x => x.res)), 'text/csv'); return true; }
    if (a === 'json') { saveFile('mostabeen-vision.json', JSON.stringify({ note: LBL, models: Object.values(VCATALOG).map(c => c.id), images: s.items.filter(x => x.res.done).map(x => { const { thumb, ...r } = x.res; return r; }) }, null, 1), 'application/json'); return true; }
    if (t.dataset.visionShow != null) { const i = +t.dataset.visionShow; s.sel = s.sel === i ? -1 : i; rerender();
      const it = s.items[i]; if (s.sel === i && it && it.res.cap == null && !running && have('florence')) run(P, async () => { const L = it.res.cls ? null : await labelVecs(V.labels).catch(() => null); const keep = it.res.cls; await analyzeOne(it, { cap: true, od: true, detail: V.o.detail, ocr: V.o.ocr, cls: !keep && !!L, ar: V.o.ar }, L); if (keep) { it.res.cls = keep; it.res.flags = privacyFlags(it.res); } });
      return true; }
    if (t.dataset.visionTr != null) { const it = s.items[+t.dataset.visionTr]; run(P, async () => { it.res.capAr = await toArabic(it.res.cap); if (!it.res.capAr) throw Object.assign(new Error('tr'), { ar: 'تعذّرت الترجمة بالنموذج اللغوي.' }); }); return true; }
    if (t.dataset.visionAsk != null) { const i = +t.dataset.visionAsk, inp = document.getElementById(`${P}-q-${i}`), q = inp ? inp.value : ''; s.vqa[i] = { q };
      run(P, async () => { s.vqa[i] = { q, ...await askImage(s.items[i].blob, q) }; }); return true; }
    if (a === 'search') { const inp = document.getElementById(P + '-q'); s.q = inp ? inp.value : s.q; if (!s.q.trim()) { toast('اكتب ما تبحث عنه'); return true; }
      run(P, async () => { const items = await collect(P); s.hits = await search(items.map(x => ({ name: x.name, blob: x.blob })), s.q); s.hits.hits.forEach(h => { const r = items[h.i].res; if (!r.thumb) r.thumb = ''; }); for (const h of s.hits.hits) { const r = items[h.i].res; if (!r.thumb) r.thumb = await thumb(items[h.i].blob); } }); return true; }
    if (a === 'dups') { run(P, async () => { const items = await collect(P); s.dups = await duplicates(items.map(x => ({ name: x.name, blob: x.blob })), s.dupThr); }); return true; }
    return false;
  }
  function change(t){
    const id = t.id || ''; if (!/^vision/.test(id)) return false; const P = id.startsWith('visiondoc') ? 'visiondoc' : 'vision', s = ST(P);
    if (id === P + '-folder') { const n = useFolder(t.files); toast(n ? `قُرئ ${n} ملفاً من ملفات نماذج الصور` : 'لم يُعثر على ملفات نماذج صور معروفة في المجلد المختار'); rerender(); return true; }
    if (t.dataset.visionOpt) { const k = t.dataset.visionOpt; V.o[k] = k === 'max' ? Math.max(1, Math.min(500, +t.value || 30)) : t.checked; return true; }
    if (t.dataset.visionLabels) { V.labels = t.value; R.labelCache = null; return true; }
    if (t.dataset.visionThr) { const v = +t.value; if (v >= 0.5 && v < 1) s.dupThr = v; return true; }
    if (t.dataset.visionQ) { s.q = t.value; return true; }
    if (t.dataset.visionQi != null) { s.vqa[+t.dataset.visionQi] = { ...(s.vqa[+t.dataset.visionQi] || {}), q: t.value }; return true; }
    return false;
  }
  function report(P){ const s = ST(P), done = s.items.filter(it => it.res.done); if (!done.length) return '';
    return `<section><h2>فهم الصور بالذكاء المحلي</h2><p>${LBL}.</p><ul class="clean">${done.slice(0, 40).map(it => { const x = it.res; return `<li><b>${esc(x.name)}</b>: ${x.cls ? esc(x.cls[0].ar) + ' (' + Math.round(100 * x.cls[0].p) + '%)' : ''} ${x.capAr ? esc(x.capAr) : `<span dir="ltr">${esc(x.cap || '')}</span>`}${(x.flags || []).length ? ' — ' + x.flags.map(f => esc(f.t)).join('، ') : ''}</li>`; }).join('')}</ul></section>`; }

  const api = { ready, status, caption, detect, classify, ocr, ask: askImage, embedImage, embedText, search, duplicates, panel, useFolder, download, refresh, cancel: stop, toArabic, toEnglish, labels: () => parseLabels(V.labels), label: LBL };
  if (typeof MB !== 'undefined' && MB.api) MB.api.vision = api;
  if (typeof addModule === 'function') {
    addModule({ id: 'vision', label: 'فهم الصور', mode: 'corpus', after: 'image', render: () => tabHTML('vision'), click, change, report: () => report('vision') });
    addModule({ id: 'visiondoc', label: 'فهم الصور', mode: 'doc', after: 'imagedoc', render: () => tabHTML('visiondoc'), click: () => false, change: () => false, report: () => report('visiondoc'),
      onAnalyzeDoc(){ const s = ST('visiondoc'); s.key = ''; s.items = []; s.sel = -1; s.hits = null; s.dups = null; } });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { VCATALOG, VSIZES, VPACKS, PACK_ROOT, visionPackFiles, vKey, DEFAULT_LABELS, labelsText, parseLabels, cosine, l2norm, mean, softmax, rankLabels, confident, topK, nearDuplicates,
    OD_AR, arLabel, summarizeOD, privacyFlags, queryToEnglish, isLatin, hasArabic, fitSize, ocrRegions, cleanAnswer, toCSV, visionWorkerMain };
})();
