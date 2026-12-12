// Tests for src/modules/70-ai.js: pure helpers in Node, plus an optional smoke test that runs the NER and embedding
// models through transformers.js when both the library and a local model folder exist
// (AI_MODELS_DIR=<folder holding Xenova/...>, default ./ai-models; library from node_modules or AI_TRANSFORMERS=<path>).
const { close, ok, done } = require('./helpers');
const path = require('path'), fs = require('fs');
const AI = require('../src/modules/70-ai.js');

/* pack layout */
const files = AI.packFiles(AI.PACKS.light);
ok('pack paths under ai-models/<owner>/<model>/', files.every(x => x.path === `ai-models/${x.model}/${x.file}`));
ok('light pack has 4 onnx files', files.filter(x => /\.onnx$/.test(x.file)).length === 4);
ok('full pack is the 1.5B LLM only', AI.PACKS.full.length === 1 && AI.CATALOG.llmFull.id.includes('1.5B'));
const idx = AI.packIndex(['ner'], { 'Xenova/bert-base-multilingual-cased-ner-hrl/config.json': 10 }, 'light');
ok('pack index', idx.format === 'mostabeen-ai-pack/1' && idx.models.ner.files['config.json'] === 10 && idx.models.ner.files['onnx/model_quantized.onnx'] === 0);
ok('packs under 2 GiB each', Object.values(AI.PACKS).every(k => k.reduce((a, x) => a + AI.SIZES[x], 0) < 2 * 1024 ** 3));

/* cache keys */
const K = 'Xenova/multilingual-e5-small/onnx/model_quantized.onnx';
ok('remote url key', AI.cacheKey('https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_quantized.onnx') === K);
ok('local path key', AI.cacheKey('ai-models/Xenova/multilingual-e5-small/onnx/model_quantized.onnx') === K);
ok('file url key', AI.cacheKey('file:///C:/x/ai-models/Xenova/multilingual-e5-small/onnx/model_quantized.onnx') === K);
ok('request object key', AI.cacheKey({ url: '/models/Xenova/multilingual-e5-small/onnx/model_quantized.onnx' }) === K);
ok('folder key with outer folder', AI.folderKey('mostabeen-ai-light/ai-models/Xenova/multilingual-e5-small/onnx/model_quantized.onnx') === K);
ok('folder key ignores other files', AI.folderKey('ai-models/MODELS.txt') === null && AI.folderKey('ai-models/index.js') === null);

/* chunking */
const txt = 'الجملة الأولى قصيرة. الجملة الثانية أطول قليلاً من الأولى؟ ' + 'كلمة '.repeat(200) + '\nسطر أخير.';
const ch = AI.chunkText(txt, 120);
ok('chunks within limit', ch.every(c => c.text.length <= 120));
ok('chunk offsets', ch.every(c => txt.slice(c.start, c.end) === c.text));
ok('chunk ids', ch.every((c, i) => c.id === 'P' + (i + 1)));
ok('chunk covers words', ch.map(c => c.text).join(' ').split(/\s+/).filter(w => w === 'كلمة').length === 200);
ok('empty text', AI.chunkText('   ').length === 0);
const ps = AI.passagesFromBlocks([{ t: 'h', text: 'العنوان', page: 1 }, { t: 'p', text: 'فقرة أ', page: 1 }, { t: 'p', text: 'ب'.repeat(50), page: 2 }], 'f.docx', 40);
ok('passages carry source/page', ps.length === 3 && ps[0].source === 'f.docx' && ps[0].page === 1 && ps[1].page === 2);

/* entity grouping (real token output of bert-base-multilingual-cased-ner-hrl) */
const s = 'التقى محمد بن سلمان في الرياض، وأعلنت شركة أرامكو. Sarah Johnson works at Microsoft.';
const toks = [{ entity: 'B-PER', score: .99, index: 2, word: 'محمد' }, { entity: 'I-PER', score: .99, index: 3, word: 'بن' }, { entity: 'I-PER', score: .99, index: 4, word: 'س' }, { entity: 'I-PER', score: .99, index: 5, word: '##لمان' },
  { entity: 'B-LOC', score: .99, index: 7, word: 'الرياض' }, { entity: 'B-ORG', score: .99, index: 11, word: 'أ' }, { entity: 'I-ORG', score: .99, index: 12, word: '##رام' }, { entity: 'I-ORG', score: .99, index: 13, word: '##كو' },
  { entity: 'B-PER', score: .9, index: 15, word: 'Sarah' }, { entity: 'I-PER', score: .8, index: 16, word: 'Johnson' }, { entity: 'B-ORG', score: .99, index: 19, word: 'Microsoft' }];
const E = AI.groupEntities(toks, s, 100);
ok('entities grouped', E.length === 5 && E.map(e => e.type).join() === 'PER,LOC,ORG,PER,ORG');
ok('entity text', E[0].text === 'محمد بن سلمان' && E[2].text === 'أرامكو' && E[3].text === 'Sarah Johnson');
ok('entity offsets', E.every(e => s.slice(e.start - 100, e.end - 100) === e.text));
close('mean score', E[3].score, 0.85, 1e-9);
const Ed = AI.groupEntities([{ entity: 'B-PER', score: 1, index: 1, word: 'محمد' }], 'قال مُحَمَّد', 0);
ok('diacritics tolerated', Ed.length === 1 && Ed[0].text === 'مُحَمَّد');

/* masking */
const local = AI.groupEntities(toks, s, 0);
const m = AI.maskText(s, local);
ok('mask names and orgs', m.includes('[اسم]') && m.includes('[جهة]') && !m.includes('محمد') && !m.includes('Microsoft') && m.includes('الرياض'));
ok('mask places when asked', AI.maskText(s, local, ['LOC']).includes('[مكان]'));
ok('maskName', AI.maskName('محمد') === 'م•••' && AI.maskName('') === '');
const T = AI.tallyEntities([{ type: 'PER', text: 'مُحمد', where: 'a' }, { type: 'PER', text: 'محمد', where: 'b' }, { type: 'ORG', text: 'X', where: 'a' }]);
ok('tally merges diacritics', T[0].count === 2 && T[0].where.join() === 'a,b');

/* retrieval / similarity */
close('cosine', AI.cosine([1, 0], [1, 1]), Math.SQRT1_2);
const r = AI.retrieve([1, 0], [[0, 1], [1, 0.1], [0.5, 0.5]], 2);
ok('retrieve order', r[0].i === 1 && r[1].i === 2);
const pr = AI.similarPairs([[1, 0], [0.99, 0.1], [0, 1]], null, 0.9);
ok('similar pairs within', pr.length === 1 && pr[0].i === 0 && pr[0].j === 1);
ok('similar pairs excludes same group', AI.similarPairs([[1, 0], [0.99, 0.1]], null, 0.9, ['a', 'a']).length === 0);

/* citations */
ok('parse citations', AI.parseCitations('يصرف في اليوم 25 [P2]، وأيضاً (P3, P9) [p2]', ['P2', 'P3']).join() === 'P2,P3');
ok('strip citations', AI.stripCites('يصرف في اليوم 25 [P2].') === 'يصرف في اليوم 25.');
const bl = AI.parseBullets('- النقطة الأولى [P1]\n- نقطة بلا مصدر\n2) ثالثة [P7]', ['P1']);
ok('bullets', bl.length === 3 && bl[0].supported && !bl[1].supported && !bl[2].supported);
ok('overlap grounded', AI.overlap('تصرف الرواتب يوم 25', ['تصرف الرواتب في اليوم 25 من كل شهر']) > 0.5 && AI.overlap('عاصمة اليابان طوكيو', ['تصرف الرواتب']) === 0);
const pick = AI.pickCentral([[1, 0], [0.9, 0.1], [0, 1]], null, [10, 10, 10], 20);
ok('central picks in document order', pick.join() === '0,1');

/* sentiment labels and agreement (kappa from sklearn.metrics.cohen_kappa_score) */
ok('llm label', AI.llmLabel('التصنيف: سلبي') === 'neg' && AI.llmLabel('positive') === 'pos' && AI.llmLabel('؟') === null);
const a = ['pos', 'pos', 'neg', 'neu', 'neg', 'pos', 'neu', 'neu', 'neg', 'pos'], b = ['pos', 'neg', 'neg', 'neu', 'neg', 'pos', 'pos', 'neu', 'neu', 'pos'];
const ag = AI.agreement(a, b);
close('agreement', ag.agree, 0.7); close('kappa', ag.kappa, 0.5454545454545454, 1e-9);
ok('agreement drops nulls', AI.agreement(['pos', null], ['pos', 'neg']).n === 1);

/* worker-era helpers */
const ac = AI.autoCite({ text: 'تصرف الرواتب في اليوم الخامس والعشرين', cites: [], supported: false }, [{ id: 'P1', text: 'يحق للموظف إجازة' }, { id: 'P2', text: 'تصرف الرواتب في اليوم الخامس والعشرين من كل شهر' }]);
ok('autoCite picks the overlapping passage', ac.cites.join() === 'P2' && ac.auto && ac.supported);
ok('autoCite leaves weak bullets alone', AI.autoCite({ text: 'كلام آخر تماماً', cites: [], supported: false }, [{ id: 'P1', text: 'الرواتب' }]).cites.length === 0);
ok('cleanGen strips thinking', AI.cleanGen('<think>x y</think>\nالجواب') === 'الجواب' && AI.cleanGen('<think>بلا نهاية') === '');
ok('sentLabel', AI.sentLabel('Positive') === 'pos' && AI.sentLabel('negative') === 'neg' && AI.sentLabel('LABEL_1') === 'neu');
const mb = AI.parseBullets('**ملخص:**\n\n*   النقطة الأولى [P1]\n**نقطة:** الثانية هنا', ['P1']);
ok('bullets drop markdown headers', mb.length === 2 && mb[0].text === 'النقطة الأولى' && mb[1].text === 'الثانية هنا');
ok('CAMeL PERS tag maps to PER', AI.groupEntities([{ entity: 'B-PERS', score: 1, index: 1, word: 'أحمد' }], 'قال أحمد')[0].type === 'PER');
ok('worker bootstrap is self-contained source', (() => { try { new Function('(' + AI.workerMain.toString() + ')'); return !/\b(CATALOG|cacheKey|R\.|U\[)/.test(AI.workerMain.toString()); } catch (e) { return false; } })());
ok('light pack under 2 GiB with int8 gemma', AI.PACKS.light.reduce((a, k) => a + AI.SIZES[k], 0) < 2 * 1024 ** 3 && AI.CATALOG.llmLight.files.includes('onnx/model_int8.onnx') && AI.CATALOG.llmLight.ext === false);

/* cache adapter (Node 18+ has Response) */
/* ---- native desktop tier, Arabic tools (pure helpers) ---- */
{
  // catalogue and packs: every shipped GGUF part stays < 2 GiB after splitting; non-redistributable models are never packed
  ok('native packs reference known models', Object.values(AI.NATIVE_PACKS).flat().every(k => AI.NATIVE[k]));
  ok('qwen2.5-3b (research licence) is not in any pack', !Object.values(AI.NATIVE_PACKS).flat().includes('qwen2.5-3b') && AI.NATIVE['qwen2.5-3b'].noRedistribute);
  ok('every packed model has a licence', Object.values(AI.NATIVE_PACKS).flat().every(k => /Apache-2\.0/.test(AI.NATIVE[k].licence)));
  ok('nativeInfo by file name', AI.nativeInfo({ file: 'qwen2.5-7b-instruct-q4_k_m.gguf' }).key === 'qwen2.5-7b' && AI.nativeInfo({ file: 'foo.gguf' }) === null);
  const ms = [{ id: 'a', file: 'qwen2.5-7b-instruct-q4_k_m.gguf', bytes: 4.7e9, complete: true, kind: 'chat' }, { id: 'b', file: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf', bytes: 2.5e9, complete: true, kind: 'chat' },
    { id: 'c', file: 'mystery.gguf', bytes: 9e9, complete: true, kind: 'chat' }, { id: 'd', file: 'x-e5.gguf', bytes: 1e8, complete: true, kind: 'embed' }, { id: 'e', file: 'allam-7b-instruct-preview-q4_k_m.gguf', bytes: 4e9, complete: false, kind: 'chat' }];
  ok('pick: 4B on CPU (faster), 7B with a GPU', AI.pickNative(ms, 16 * 1024 ** 3).id === 'b' && AI.pickNative(ms, 16 * 1024 ** 3, null, 'vulkan').id === 'a');
  ok('pick: small model on an 8 GB laptop even with a GPU', AI.pickNative(ms, 8 * 1024 ** 3, null, 'vulkan').id === 'b');
  ok('pick: user choice wins, incomplete sets never picked', AI.pickNative(ms, null, 'c').id === 'c' && AI.pickNative(ms, null, 'e', 'cuda').id === 'a');
  ok('pick: none without chat models', AI.pickNative([ms[3]]) === null);
  // BM25 retrieval
  const docs = ['تصرف الرواتب في اليوم الخامس والعشرين من كل شهر', 'يستحق الموظف إجازة سنوية مدتها ثلاثون يوماً', 'تقدم طلبات الإجازة عبر النظام الإلكتروني'];
  const b = AI.bm25('متى تُصرف الرواتب؟', docs); ok('bm25 finds the salary passage first', b[0].i === 0 && b.length === 1);
  const b2 = AI.bm25('كم مدة الإجازة السنوية', docs); ok('bm25 ranks annual leave first', b2[0].i === 1 && b2.length === 2);
  ok('bm25 returns nothing for unrelated words', AI.bm25('الطقس في لندن', docs).length === 0);
  // word diff and applying accepted changes
  const src = 'ذهبت الى المدرسه  في الصباح.', cor = 'ذهبت إلى المدرسة في الصباح.';
  const h = AI.wordDiff(src, cor); ok('diff: one hunk for two adjacent words', h.length === 1 && h[0].del === 'الى المدرسه' && h[0].ins === 'إلى المدرسة');
  ok('apply all keeps original spacing elsewhere', AI.applyHunks(src, h) === 'ذهبت إلى المدرسة  في الصباح.');
  ok('apply none returns the original', AI.applyHunks(src, h, []) === src);
  const h2 = AI.wordDiff('أ ب ج د', 'أ س ج د هـ'); ok('diff: substitution and insertion at end', h2.length === 2 && h2[0].del === 'ب' && h2[0].ins === 'س' && h2[1].insert && h2[1].ins === 'هـ');
  ok('apply only the second change', AI.applyHunks('أ ب ج د', h2, [1]) === 'أ ب ج د هـ');
  const h3 = AI.wordDiff('قال الرجل', 'قال لي الرجل'); ok('diff: insertion in the middle', AI.applyHunks('قال الرجل', h3) === 'قال لي الرجل');
  ok('diff: identical texts give no hunks', AI.wordDiff('نص سليم.', 'نص سليم.').length === 0);
  // facts table
  const t = AI.parsePipeTable('| النوع | القيمة | الدليل |\n|---|---|---|\n| رقم | 25 | تصرف في اليوم 25 |\n| جهة | **وزارة الصحة** | أعلنت وزارة الصحة |\nكلام آخر');
  ok('pipe table parsed, header skipped', t.length === 2 && t[0][1] === '25' && t[1][1] === 'وزارة الصحة');
  ok('inSource ignores hamza and digits', AI.inSource('٢٥', 'في اليوم 25') && AI.inSource('الى المدرسة', 'إلى المدرسه') && !AI.inSource('الرياض', 'في جدة'));
  // dialect, questions
  const d = AI.parseDialect('اللهجة: خليجية\nالسجل: عامي\nالدليل: «وش»، «بكرة»'); ok('dialect parsed', d.dialect === 'خليجية' && d.register === 'عامي' && /وش/.test(d.evidence));
  ok('register "شبه رسمي" not confused with "رسمي"', AI.parseDialect('اللهجة: فصحى\nالسجل: شبه رسمي').register === 'شبه رسمي');
  const q = AI.parseQuestions('1. متى تصرف الرواتب؟ [اليوم 25]\n2) ما مدة الإجازة؟\nملاحظة عامة'); ok('questions parsed with answers', q.length === 2 && q[0].a === 'اليوم 25' && q[1].q === 'ما مدة الإجازة؟');
  // statistics digest: aggregates only, small groups suppressed
  const Afake = { q: { missRate: 0.04 }, rel: { alpha: 0.8765, k: 8, n: 230 }, nps: { name: 'التوصية', score: 12.5, lo: 3.1, hi: 21.9, n: 240 },
    scan: [{ test: 'اختبار ت لويلش', a: 'الجنس', b: 'الرضا', line: 't(200.1) = 2.31, p = 0.022, d = 0.31', padj: 0.044, esName: 'd كوهين', esL: 'صغير', detail: { kind: 'groups', rows: [{ g: 'ذكر', n: 120, mean: 3.9 }, { g: 'أنثى', n: 118, mean: 3.6 }, { g: 'آخر', n: 2, mean: 1 }] } }],
    ins: { cn: [{ t: 'الرضا العام مرتفع' }], st: [], wk: [], df: [] } };
  const dg = AI.statsDigest(Afake, { n: 242 });
  ok('digest has n, alpha, NPS, test and finding', /242/.test(dg.text) && /0\.877/.test(dg.text) && /12\.5/.test(dg.text) && /0\.044/.test(dg.text) && /الرضا العام مرتفع/.test(dg.text));
  ok('digest suppresses groups with n < 5', /ذكر = 3\.9/.test(dg.text) && !/آخر/.test(dg.text));
  ok('numbersNotIn flags invented numbers only', JSON.stringify(AI.numbersNotIn('ألفا 0.877 وNPS 12.5 والفرق 0.73 بين 242 شخصاً و3 فئات', dg.text)) === '["0.73"]');
  ok('numbersNotIn accepts percentages of shares', AI.numbersNotIn('نسبة المفقود 4%', 'نسبة الخلايا المفقودة: 4%').length === 0);
  // coding open answers
  const th = AI.parseThemes('1. الرواتب: شكاوى من الأجور\n2. بيئة العمل: الزملاء والمكان\n٣. الترقية\nمقدمة لا تُحسب');
  ok('themes parsed (Arabic-Indic numbering too)', th.length === 3 && th[0].name === 'الرواتب' && th[2].name === 'الترقية');
  const cm = AI.parseCodes('1: 2\n2 - 1\n٣: ٩\n4: 0\n9: 1', 4, [1, 2, 3]);
  ok('codes parsed; unknown theme -> other; out-of-range answer ignored', cm.get(0) === 2 && cm.get(1) === 1 && cm.get(2) === 0 && cm.get(3) === 0 && !cm.has(8));
  ok('code prompt lists themes and "other"', /0\. أخرى/.test(AI.codePrompt(th, ['أ']).map(m => m.content).join()));
  ok('tool prompts exist for every tool', ['correct', 'formal', 'simple', 'toEn', 'toAr', 'facts', 'dialect', 'questions', 'summary'].every(k => AI.TOOL_PROMPTS[k]('نص').slice(-1)[0].role === 'user'));
}
ok('CJK detector', AI.CJK.test('بلغ 71%，而晋升') && !AI.CJK.test('نص عربي English 123'));
ok('language rule appended to the system message only', /الصينية/.test(AI.withLangRule([{ role: 'system', content: 'x' }, { role: 'user', content: 'y' }])[0].content) && AI.withLangRule([{ role: 'system', content: 'x' }, { role: 'user', content: 'y' }])[1].content === 'y');
/* ---- GGUF splitter (tools/gguf-split.js) on a synthetic model ---- */
{
  const G = require('../tools/gguf-split.js'), os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gguf-'));
  const enc = (k, v) => { const t = Buffer.alloc(4); t.writeUInt32LE(8); return Buffer.concat([G.encStr(k), t, G.encStr(v)]); };
  const ts = [0, 1, 2, 3].map(i => ({ name: 'blk.' + i + '.w', dims: [64, 4], type: 0, data: Buffer.alloc(1024, i + 1) }));   // F32 64x4 = 1024 bytes
  let off = 0; const infos = ts.map(t => { const b = G.encTensor(t, off); off += 1024; return b; });
  const h = Buffer.alloc(24); h.writeUInt32LE(G.MAGIC, 0); h.writeUInt32LE(3, 4); h.writeBigUInt64LE(4n, 8); h.writeBigUInt64LE(1n, 16);
  let head = Buffer.concat([h, enc('general.name', 'اختبار'), ...infos]); head = Buffer.concat([head, Buffer.alloc(Math.ceil(head.length / 32) * 32 - head.length)]);
  const src = path.join(tmp, 'm.gguf'); fs.writeFileSync(src, Buffer.concat([head, ...ts.map(t => t.data)]));
  const hh = G.readHeader(src); ok('gguf header parsed', hh.tensors.length === 4 && hh.kv[0].value === 'اختبار');
  const parts = G.split([src], path.join(tmp, 'out'), 3000);
  ok('split into 2 parts', parts.length === 2 && /out-00001-of-00002\.gguf$/.test(parts[0].file));
  const p1 = G.readHeader(parts[0].file), p2 = G.readHeader(parts[1].file), kv = (x, k) => (x.kv.find(e => e.key === k) || {}).value;
  ok('part 1 keeps metadata and split keys', kv(p1, 'general.name') === 'اختبار' && kv(p1, 'split.no') === 0 && kv(p1, 'split.count') === 2 && kv(p1, 'split.tensors.count') === 4);
  ok('part 2 has split keys only', p2.kv.length === 3 && kv(p2, 'split.no') === 1);
  const back = []; [p1, p2].forEach(p => G.withSizes(p).forEach(t => { const fd = fs.openSync(p.file, 'r'), b = Buffer.alloc(t.size); fs.readSync(fd, b, 0, t.size, t.abs); fs.closeSync(fd); back.push([t.name, b[0], b[1023]]); }));
  ok('tensor bytes copied exactly', JSON.stringify(back) === JSON.stringify(ts.map((t, i) => [t.name, i + 1, i + 1])));
  ok('a re-split of the parts gives the same tensors', G.split(parts.map(p => p.file), path.join(tmp, 'again'), 1e9).length === 1);
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  const store = new Map([[K, new Blob([new Uint8Array([1, 2, 3])])]]); const put = new Map();
  const c = AI.makeCache(async k => store.get(k) || null, async (k, bl) => put.set(k, bl));
  const hit = await c.match('https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_quantized.onnx');
  ok('cache hit', hit && hit.status === 200 && hit.headers.get('content-length') === '3' && (await hit.arrayBuffer()).byteLength === 3);
  ok('cache miss undefined', (await c.match('ai-models/Xenova/multilingual-e5-small/config.json')) === undefined);
  await c.put('ai-models/Xenova/multilingual-e5-small/config.json', new Response('{}'));
  ok('cache put', put.has('Xenova/multilingual-e5-small/config.json'));

  /* optional smoke test with real models */
  const dir = path.resolve(process.env.AI_MODELS_DIR || path.join(__dirname, '..', 'ai-models'));
  let TR = null; try { TR = await import(process.env.AI_TRANSFORMERS || '@huggingface/transformers'); } catch (e) {}
  const has = k => AI.CATALOG[k].files.every(f => fs.existsSync(path.join(dir, AI.CATALOG[k].id, f)));
  if (!TR || !has('ner') || !has('embed')) { console.log(`skip model smoke test: ${!TR ? '@huggingface/transformers not installed (set AI_TRANSFORMERS)' : 'models not found in ' + dir + ' (set AI_MODELS_DIR)'}`); return done(); }
  TR.env.allowRemoteModels = false; TR.env.localModelPath = dir + path.sep;
  let t = Date.now(); const ner = await TR.pipeline('token-classification', AI.CATALOG.ner.id, { dtype: AI.CATALOG.ner.dtype });
  const ents = AI.groupEntities(await ner(s), s); console.log(`NER load+run ${Date.now() - t} ms:`, ents.map(e => e.type + ':' + e.text).join(' | '));
  ok('smoke NER finds a person and an org', ents.some(e => e.type === 'PER' && e.text.includes('محمد')) && ents.some(e => e.type === 'ORG'));
  t = Date.now(); const emb = await TR.pipeline('feature-extraction', AI.CATALOG.embed.id, { dtype: AI.CATALOG.embed.dtype });
  const o = await emb(['query: متى تصرف الرواتب؟', 'passage: تصرف الرواتب في اليوم الخامس والعشرين من كل شهر', 'passage: يحق للموظف إجازة سنوية'], { pooling: 'mean', normalize: true });
  const v = o.tolist(); console.log(`embed load+run ${Date.now() - t} ms, dim ${v[0].length}`);
  ok('smoke embedding ranks the right passage first', AI.cosine(v[0], v[1]) > AI.cosine(v[0], v[2]));
  done();
})();
