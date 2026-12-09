// Tests for src/modules/71-vision.js. Pure parts always; a smoke test with the real models when
// VISION_CACHE (folder laid out as owner/model/file) and VISION_TRANSFORMERS (path to @huggingface/transformers) are set.
const { close, ok, done } = require('./helpers');
const V = require('../src/modules/71-vision.js');

// cosine / softmax / ranking — reference values from numpy
close('cosine', V.cosine([0.3, 0.1, 0.5], [0.2, 0.4, 0.1]), 0.5532833351724882, 1e-9);
const sm = V.softmax([0.21, 0.25, 0.23], 100);
close('softmax0', sm[0], 0.01587624, 1e-6); close('softmax1', sm[1], 0.86681333, 1e-6); close('softmax2', sm[2], 0.11731043, 1e-6);
const r = V.rankLabels([0.3, 0.1, 0.5], [[0.2, 0.4, 0.1], [-0.1, 0.3, 0.3]], [{ ar: 'أ' }, { ar: 'ب' }]);
ok('rank order', r[0].ar === 'ب'); close('rank p', r[0].p, 0.94475624, 1e-6); ok('confident', V.confident(r));
ok('not confident', !V.confident([{ p: 0.45 }, { p: 0.4 }]));
const n = V.l2norm([3, 4]); close('l2norm', n[0], 0.6); close('l2norm1', n[1], 0.8);
const m = V.mean([[1, 0], [0, 1]]); close('mean', m[0], Math.SQRT1_2);

// labels
const L = V.parseLabels('بطاقة هوية | an ID card; a passport\nخريطة\n\nبطاقة هوية | dup\nرسم ｜ a chart');
ok('labels n', L.length === 3); ok('labels en', L[0].en.length === 2 && L[0].en[1] === 'a passport'); ok('labels no en', L[1].en.length === 0); ok('fullwidth bar', L[2].en[0] === 'a chart');
ok('labels roundtrip', V.parseLabels(V.labelsText(V.DEFAULT_LABELS)).length === V.DEFAULT_LABELS.length);

// near duplicates
const d = V.nearDuplicates([[1, 0, 0], [0.99, 0.05, 0], [0, 1, 0], null, [0.98, 0.1, 0]], 0.98);
ok('dup pairs', d.pairs.length === 3 && d.pairs[0].i === 0 && d.pairs[0].j === 1); ok('dup groups', d.groups.length === 1 && d.groups[0].join() === '0,1,4');
const tk = V.topK([1, 0], [[0, 1], [1, 0.1], null], 2); ok('topK', tk[0].i === 1 && tk.length === 2 && tk[1].i === 0);

// detection summary and privacy
const od = V.summarizeOD({ labels: ['person', 'human face', 'person', 'football', 'Human face', 'car'], bboxes: [[0, 0, 1, 1]] });
ok('faces', od.faces === 2); ok('persons', od.persons === 2); ok('objects', od.objects[0].n === 2 && od.objects.find(o => o.en === 'car').ar === 'سيارة');
const fl = V.privacyFlags({ faces: 5, persons: 5, cls: [{ ar: 'بطاقة هوية', p: 0.8 }] });
ok('flags', fl.length === 2 && fl[0].severity === 4 && fl[1].severity === 4);
ok('flags none', V.privacyFlags({ faces: 0, persons: 0, cls: [{ ar: 'خريطة', p: 0.9 }] }).length === 0);

// Arabic query -> English
const q = V.queryToEnglish('سيارة حمراء في الشارع');
ok('q2en', q.en === 'car red in street' && !q.unknown.length);
const q2 = V.queryToEnglish('القطط والكلاب');
ok('q2en prefixes', q2.en === 'cats dogs', q2.en);
ok('q2en unknown', V.queryToEnglish('زرافة').unknown.length === 1);
ok('latin', V.isLatin('a red car') && !V.isLatin('سيارة car'));

// misc
const fs0 = V.fitSize(2000, 1000, 768); ok('fit', fs0.w === 768 && fs0.h === 384); ok('fit noup', V.fitSize(100, 50).w === 100);
const reg = V.ocrRegions({ labels: ['</s>TOTAL', 'Hello'], quad_boxes: [[0, 50, 10, 50, 10, 60, 0, 60], [0, 5, 10, 5, 10, 15, 0, 15]] });
ok('ocr regions', reg[0].text === 'Hello' && reg[1].text === 'TOTAL' && reg[1].box[1] === 50);
ok('vKey hf', V.vKey('https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/text_model_quantized.onnx') === 'Xenova/clip-vit-base-patch32/onnx/text_model_quantized.onnx');
ok('vKey folder', V.vKey('ai-models/onnx-community/Florence-2-base-ft/config.json') === 'onnx-community/Florence-2-base-ft/config.json');
ok('vKey other', V.vKey('ai-models/Xenova/multilingual-e5-small/config.json') === null);
const pf = V.visionPackFiles(V.VPACKS.vision); ok('pack files', pf.length === 30 && pf.every(x => x.path.startsWith('ai-models/')));
ok('pack < 2GB', Object.values(V.VSIZES).reduce((a, b) => a + b, 0) < 2e9);
ok('csv', V.toCSV([{ name: 'a,"b"', cls: [{ ar: 'خريطة', p: 0.5 }], objects: [{ en: 'car', ar: 'سيارة', n: 2 }], faces: 0, persons: 0, flags: [] }]).includes('"a,""b"""'));
ok('worker fn string', /florence/.test(V.visionWorkerMain.toString()));

// Smoke test with real models (same calls as the worker ops).
(async () => {
  const cache = process.env.VISION_CACHE, tjs = process.env.VISION_TRANSFORMERS, img = process.env.VISION_IMAGES;
  if (!cache || !tjs || !img) { console.log('smoke test skipped (set VISION_CACHE, VISION_TRANSFORMERS, VISION_IMAGES)'); return done(); }
  const T = await import(tjs); Object.assign(T.env, { allowRemoteModels: false, localModelPath: cache + '/' });
  const fid = V.VCATALOG.florence.id, t0 = Date.now();
  const fm = await T.Florence2ForConditionalGeneration.from_pretrained(fid, { dtype: 'q8' }), fp = await T.AutoProcessor.from_pretrained(fid), ft = await T.AutoTokenizer.from_pretrained(fid);
  const run = async (file, task) => { const im = await T.RawImage.read(img + '/' + file), inp = await fp(im, fp.construct_prompts(task)); const g = await fm.generate({ ...inp, max_new_tokens: 200 }); return fp.post_process_generation(ft.batch_decode(g, { skip_special_tokens: false })[0], task, im.size)[task]; };
  const cap = await run('cats.jpg', '<CAPTION>'); ok('caption cats', /cat/i.test(cap));
  const det = V.summarizeOD(await run('football-match.jpg', '<OD>')); ok('od persons', det.persons >= 2); ok('od faces', det.faces >= 1);
  const oc = V.ocrRegions(await run('text.png', '<OCR_WITH_REGION>')); ok('ocr', /TOTAL/i.test(oc.map(x => x.text).join(' ')) && /125/.test(oc.map(x => x.text).join(' ')));
  console.log('florence ok', Date.now() - t0, 'ms');
  const cid = V.VCATALOG.clip.id, vm = await T.CLIPVisionModelWithProjection.from_pretrained(cid, { dtype: 'q8' }), tm = await T.CLIPTextModelWithProjection.from_pretrained(cid, { dtype: 'q8' }), cp = await T.AutoProcessor.from_pretrained(cid), ct = await T.AutoTokenizer.from_pretrained(cid);
  const te = async ts => { const o = (await tm(ct(ts, { padding: true, truncation: true }))).text_embeds, k = o.dims[1]; return ts.map((_, i) => V.l2norm(o.data.slice(i * k, (i + 1) * k))); };
  const ie = async f => V.l2norm((await vm(await cp(await T.RawImage.read(img + '/' + f)))).image_embeds.data);
  const labels = V.DEFAULT_LABELS.concat([{ ar: 'حيوانات', en: ['a photo of animals', 'a photo of cats'] }]), lv = [];
  for (const l of labels) lv.push(V.mean(await te(l.en)));
  const top = async f => V.rankLabels(await ie(f), lv, labels)[0].ar;
  ok('clip cats', await top('cats.jpg') === 'حيوانات'); ok('clip receipt', await top('receipt.png') === 'إيصال أو فاتورة'); ok('clip people', await top('football-match.jpg') === 'صورة أشخاص');
  const imgs = ['cats.jpg', 'football-match.jpg', 'invoice.png'], iv = []; for (const f of imgs) iv.push(await ie(f));
  const q = await te(['a photo of ' + V.queryToEnglish('قطط').en]); ok('search cats', V.topK(q[0], iv, 1)[0].i === 0);
  console.log('clip ok', Date.now() - t0, 'ms');
  done();
})().catch(e => { console.error(e); process.exit(1); });
