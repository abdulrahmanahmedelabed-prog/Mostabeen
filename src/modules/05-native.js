// Native bridges for the packaged apps (apps/android = Capacitor APK, apps/desktop = Electron EXE).
// On the web nothing changes: saveFile keeps its original behaviour unless window.Capacitor is present.
// Android (Capacitor): downloads are written with @capacitor/filesystem and offered through the share sheet,
// the folder button is replaced by a note (Android has no folder picker in WebView), the hardware back button
// returns from an opened file to the file collection / previous tab before leaving the app.
(function(){
  const EXT_OK = /\.(txt|json|md|csv|html|svg|pdf|xlsx|docx|pptx|zip|png)$/i;
  // Safe file name for the device: no path separators or control characters, keeps Arabic letters.
  function safeName(n){
    let s = String(n == null ? '' : n).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '-').replace(/^[.\s-]+|[\s.]+$/g, '').slice(0, 120);
    if (!s) s = 'mostabeen-file';
    if (!EXT_OK.test(s)) s += '.txt';
    return s;
  }
  // Any saveFile payload (string, Blob, ArrayBuffer, typed array) -> Uint8Array.
  async function toBytes(data){
    if (data == null) return new Uint8Array(0);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (typeof data.arrayBuffer === 'function') return new Uint8Array(await data.arrayBuffer());
    return new TextEncoder().encode(String(data));
  }
  function b64(bytes){
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  // Which screen the back button should lead to: 'corpus' (close an opened file of a collection),
  // 'doc' (leave a sub-view of a document), a previous tab id, or 'exit'.
  function backTarget(st){
    if (st.corpusBack) return 'corpus';
    if (st.docBack) return 'doc';
    const h = st.history || [];
    for (let i = h.length - 2; i >= 0; i--) if (h[i] !== h[h.length - 1] && (!st.tabs || st.tabs.includes(h[i]))) return { tab: h[i], keep: i + 1 };
    return 'exit';
  }

  const cap = () => (typeof window !== 'undefined' && window.Capacitor) || null;
  const isAndroid = () => { const c = cap(); return !!(c && (c.getPlatform ? c.getPlatform() === 'android' : c.isNativePlatform && c.isNativePlatform())); };
  const plugins = {};
  function plugin(name){
    const c = cap(); if (!c) return null;
    if (plugins[name]) return plugins[name];
    return plugins[name] = (c.Plugins && c.Plugins[name]) || (c.registerPlugin ? c.registerPlugin(name) : null);
  }
  const say = m => { try { toast(m); } catch (e) {} };

  async function nativeSave(filename, data){
    const Fs = plugin('Filesystem'), Share = plugin('Share');
    if (!Fs) { say('تعذّر الحفظ: مكوّن الملفات غير متاح في هذا التطبيق'); return; }
    const name = safeName(filename), path = 'Mostabeen/' + name, b = b64(await toBytes(data));
    let res = null, where = 'المستندات/Mostabeen';
    try { res = await Fs.writeFile({ path, data: b, directory: 'DOCUMENTS', recursive: true }); }
    catch (e) { // Some Android versions refuse the shared Documents folder: keep a copy in the app's own storage.
      try { res = await Fs.writeFile({ path, data: b, directory: 'CACHE', recursive: true }); where = 'ذاكرة التطبيق المؤقتة'; }
      catch (e2) { say('تعذّر حفظ الملف على الجهاز'); return; } }
    say('حُفظ «' + name + '» في ' + where + '. اختر تطبيقاً لفتحه أو مشاركته.');
    if (Share && res && res.uri) { try { await Share.share({ title: name, files: [res.uri], dialogTitle: 'افتح الملف أو شاركه' }); } catch (e) { /* the user closed the share sheet */ } }
  }

  // Wrap the core saveFile once, at load; the original stays in use on the web and in the desktop app.
  if (typeof window !== 'undefined' && typeof saveFile === 'function' && !saveFile.mbNative) {
    const orig = saveFile;
    const wrapped = async function(filename, data, mime){ if (isAndroid()) return nativeSave(filename, data); return orig(filename, data, mime); };
    wrapped.mbNative = true; wrapped.original = orig;
    try { saveFile = wrapped; } catch (e) { /* core changed: leave the web behaviour */ }
  }

  const hist = [];
  function initAndroid(){
    if (!isAndroid()) return;
    document.documentElement.classList.add('mb-android');
    const fb = document.getElementById('btnFolder');
    if (fb && !document.getElementById('native-folder-note')) {
      fb.hidden = true;
      const n = document.createElement('span'); n.id = 'native-folder-note'; n.className = 'small muted';
      n.textContent = 'رفع مجلد كامل غير متاح على أندرويد: اضغط المجلد في ملف ZIP ثم حمّله عبر «حمّل ملفات».';
      fb.after(n);
    }
    // Android's picker filters by MIME type; extension lists (.csv, .docx …) can hide every file, so allow all and let the app decide.
    const fi = document.getElementById('file'); if (fi) fi.removeAttribute('accept');
    document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('[id^="tab-"]'); if (t) { const id = t.id.slice(4); if (hist[hist.length - 1] !== id) hist.push(id); if (hist.length > 50) hist.shift(); } }, true);
    const App = plugin('App');
    if (App && App.addListener) App.addListener('backButton', () => {
      const cb = document.getElementById('corpus-back'), db = document.getElementById('btnBackDoc');
      const tabs = [...document.querySelectorAll('[id^="tab-"]')].map(x => x.id.slice(4));
      const r = backTarget({ corpusBack: !!cb, docBack: !!db && !db.hidden && db.offsetParent !== null, history: hist, tabs });
      if (r === 'corpus') { hist.length = 0; cb.click(); }
      else if (r === 'doc') db.click();
      else if (r && r.tab) { hist.length = r.keep; MB.goTab(r.tab); }
      else App.exitApp();
    });
    // Installed models: attach lazily at start when the AI layer offers useFileProvider (cheap); otherwise when the tab opens.
    setTimeout(() => { if (NA.man === undefined && MB.api.ai && MB.api.ai.useFileProvider) { NA.man = null; refreshModels(true).catch(() => {}); } }, 800);
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAndroid); else setTimeout(initAndroid, 0);
  }

  /* ================= On-device AI models for the Android app =================
     Android cannot pick folders, so the user picks the model pack .zip (or its byte-split parts .zip.001, .zip.002 …).
     The archive is read in slices straight from the picked File (never held whole in memory), its central directory is
     parsed here (zip64 included), each model file is streamed (stored, or deflate through DecompressionStream) into the
     app's private storage (Filesystem, Directory.Data) in 4 MB chunks, checked against its CRC-32, and served to the AI
     layer from there. Nothing is sent anywhere; the optional online download is a separate, explicit button. */
  const AI_DIR = 'ai-models', MANIFEST = AI_DIR + '/installed.json', CHUNK = 4 * 1024 * 1024;
  // Phone tier: encoders only (names, embeddings, sentiment ≈ 613 MB); the 1B language model (≈ 880 MB) is optional.
  const MOBILE = {
    encoders: ['Xenova/bert-base-multilingual-cased-ner-hrl', 'Xenova/multilingual-e5-small', 'onnx-community/twitter-xlm-roberta-base-sentiment-ONNX'],
    llm: 'onnx-community/gemma-3-1b-it-ONNX', gpuOnly: 'onnx-community/Qwen2.5-1.5B-Instruct',
    bytes: { encoders: 181416484 + 135392183 + 296371093, llm: 879782400 }
  };
  const u16 = (b, o) => b[o] | (b[o + 1] << 8);
  const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;
  const zerr = m => Object.assign(new Error(m), { ar: m });
  // Central directory of a zip (zip64 too) through readSlice(start, end) -> Promise<Uint8Array>; never reads file data.
  async function zipEntries(readSlice, size){
    const tailLen = Math.min(size, 65535 + 22 + 20), tail = await readSlice(size - tailLen, size);
    let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { e = i; break; }
    if (e < 0) throw zerr('الملف ليس أرشيف ZIP سليماً أو ناقص (لم يُعثر على فهرس الأرشيف في نهايته). إن كان مقسّماً فاختر كل أجزائه معاً.');
    let count = u16(tail, e + 10), cdSize = u32(tail, e + 12), cdOff = u32(tail, e + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
      const l = e - 20; if (l < 0 || u32(tail, l) !== 0x07064b50) throw zerr('فهرس ZIP64 مفقود في الأرشيف.');
      const at = u64(tail, l + 8), z = await readSlice(at, at + 56); if (u32(z, 0) !== 0x06064b50) throw zerr('فهرس ZIP64 تالف.');
      count = u64(z, 32); cdSize = u64(z, 40); cdOff = u64(z, 48);
    }
    if (cdOff + cdSize > size) throw zerr('الأرشيف ناقص: فهرسه يشير إلى ما بعد نهاية الملف. اختر كل الأجزاء بترتيبها.');
    const cd = await readSlice(cdOff, cdOff + cdSize), out = [], dec = new TextDecoder();
    for (let p = 0, n = 0; n < count; n++) {
      if (u32(cd, p) !== 0x02014b50) throw zerr('فهرس الأرشيف تالف.');
      const flags = u16(cd, p + 8), method = u16(cd, p + 10), crc = u32(cd, p + 16), nl = u16(cd, p + 28), xl = u16(cd, p + 30), cl = u16(cd, p + 32);
      let csize = u32(cd, p + 20), usize = u32(cd, p + 24), off = u32(cd, p + 42);
      const name = dec.decode(cd.subarray(p + 46, p + 46 + nl));
      for (let x = p + 46 + nl, end = x + xl; x + 4 <= end;) { const id = u16(cd, x), len = u16(cd, x + 2); if (id === 1) { let q = x + 4; if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; } if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; } if (off === 0xffffffff) off = u64(cd, q); } x += 4 + len; }
      out.push({ name, method, flags, crc, csize, usize, off });
      p += 46 + nl + xl + cl;
    }
    return out;
  }
  async function dataStart(readSlice, ent){ const h = await readSlice(ent.off, ent.off + 30); if (u32(h, 0) !== 0x04034b50) throw zerr('ترويسة ملف داخل الأرشيف تالفة: ' + ent.name); return ent.off + 30 + u16(h, 26) + u16(h, 28); }
  // "…/ai-models/owner/model/file" -> "owner/model/file"; null for anything else (folders, path tricks, other files).
  function modelKey(name){
    const s = String(name || '').replace(/\\/g, '/'), m = s.match(/(?:^|\/)ai-models\/(.+)$/);
    if (!m || /\/$/.test(m[1]) || m[1].split('/').some(x => !x || x === '.' || x === '..')) return null;
    return /^[^/]+\/[^/]+\/.+/.test(m[1]) || /^(index\.js|MODELS\.txt)$/.test(m[1]) ? m[1] : null;
  }
  // Byte-split parts (pack.zip.001, pack.zip.002 … or a single .zip) in order; refuses gaps and real multi-disk spans (.z01).
  function orderParts(files){
    const fs = [...files].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en', { numeric: true }));
    if (fs.some(f => /\.z\d\d$/i.test(f.name))) throw zerr('أرشيفات ZIP المقسّمة بصيغة .z01 غير مدعومة؛ استعمل الأجزاء المقسّمة بالبايت (.zip.001 و .zip.002 …).');
    const nums = fs.map(f => (String(f.name).match(/\.(\d{2,3})$/) || [])[1]).filter(Boolean).map(Number);
    if (nums.length > 1) for (let i = 0; i < nums.length; i++) if (nums[i] !== nums[0] + i) throw zerr('جزء مفقود من الأرشيف المقسّم: اختر كل الأجزاء.');
    return fs;
  }
  // Phone memory policy: navigator.deviceMemory is rounded down to a power of two (capped at 8), so a 6 GB phone reports 4.
  function mobilePolicy(dm, override){
    if (dm == null || !(dm > 0)) return { llm: !!override, known: false, reason: 'لا يكشف هذا الجهاز حجم ذاكرته، لذلك أُوقف النموذج اللغوي احتياطاً. يمكنك تفعيله يدوياً إن كانت ذاكرة هاتفك 6 غيغابايت أو أكثر.' };
    if (dm >= 8) return { llm: true, known: true, reason: 'ذاكرة الجهاز 8 غيغابايت أو أكثر: يمكن تشغيل النموذج اللغوي الخفيف (يحتاج نحو 1.5–2 غيغابايت أثناء العمل).' };
    return { llm: !!override, known: true, reason: `يذكر الجهاز أن ذاكرته نحو ${dm} غيغابايت (أقل من 6): أُوقف النموذج اللغوي تلقائياً لأنه يحتاج نحو 1.5–2 غيغابايت أثناء العمل وقد يُغلق النظام التطبيق. تبقى كشف الأسماء والتضمين وتصنيف المشاعر متاحة.` };
  }
  let CRC_T = null;
  function crc32(buf, c = 0){
    if (!CRC_T) { CRC_T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let x = n; for (let k = 0; k < 8; k++) x = x & 1 ? 0xedb88320 ^ (x >>> 1) : x >>> 1; CRC_T[n] = x >>> 0; } }
    c = ~c >>> 0; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8); return ~c >>> 0;
  }
  // Streams the model files of a (possibly split) pack into Fs (Capacitor Filesystem API) under Data/ai-models/.
  // opts: { skip(key) -> bool, freeBytes, onProgress(done, total, key), cancelled() -> bool }. Returns the merged manifest.
  async function installPack(files, Fs, opts = {}){
    const parts = orderParts(files), blob = new Blob(parts), size = blob.size;
    const readSlice = async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
    const all = await zipEntries(readSlice, size), skipped = [];
    const ents = all.filter(e => { const k = modelKey(e.name); if (!k) return false; if (opts.skip && opts.skip(k)) { skipped.push(k); return false; } e.key = k; return true; });
    if (!ents.some(e => /\.onnx$/.test(e.key))) throw zerr('لا يحوي الأرشيف نماذج: يجب أن يضم مجلداً باسم ai-models فيه ملفات onnx (حزمة نماذج مستبين).');
    for (const e of ents) { if (e.flags & 1) throw zerr('الأرشيف مشفّر بكلمة مرور، وهذا غير مدعوم.'); if (e.method !== 0 && e.method !== 8) throw zerr('طريقة ضغط غير مدعومة في ' + e.key); }
    const total = ents.reduce((a, e) => a + e.usize, 0);
    if (opts.freeBytes != null && opts.freeBytes < total * 1.05) throw zerr(`المساحة الحرة المقدّرة (${(opts.freeBytes / 1e9).toFixed(2)} غ.ب) لا تكفي: يحتاج التثبيت ${(total / 1e9).toFixed(2)} غ.ب. احذف ملفات من الهاتف ثم أعد المحاولة.`);
    let old = { files: {} }; try { const r = await Fs.readFile({ path: MANIFEST, directory: 'DATA', encoding: 'utf8' }); old = JSON.parse(r.data) || old; } catch (e) {}
    try { await Fs.deleteFile({ path: MANIFEST, directory: 'DATA' }); } catch (e) {}   // a missing manifest marks an interrupted install
    let done = 0;
    for (const e of ents) {
      if (opts.cancelled && opts.cancelled()) throw zerr('أُلغي التثبيت.');
      const path = AI_DIR + '/' + e.key, start = await dataStart(readSlice, e);
      if (start + e.csize > size) throw zerr('الأرشيف ناقص عند ' + e.key + ': اختر كل الأجزاء.');
      let first = true, wrote = 0, crc = 0, pend = [], pendN = 0;
      const flush = async () => { if (!pendN && !first) return; const b = new Uint8Array(pendN); let o = 0; for (const x of pend) { b.set(x, o); o += x.length; } pend = []; pendN = 0;
        crc = crc32(b, crc); const d = b64(b); if (first) { await Fs.writeFile({ path, data: d, directory: 'DATA', recursive: true }); first = false; } else await Fs.appendFile({ path, data: d, directory: 'DATA' });
        wrote += b.length; done += b.length; opts.onProgress && opts.onProgress(done, total, e.key);
        if (opts.cancelled && opts.cancelled()) throw zerr('أُلغي التثبيت.'); };
      if (e.method === 0) { for (let a = start; a < start + e.csize; a += CHUNK) { pend = [await readSlice(a, Math.min(a + CHUNK, start + e.csize))]; pendN = pend[0].length; await flush(); } }
      else { const rd = blob.slice(start, start + e.csize).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        for (;;) { const { done: d, value } = await rd.read(); if (d) break; pend.push(value); pendN += value.length; if (pendN >= CHUNK) await flush(); } }
      if (pendN || first) await flush();
      if (wrote !== e.usize) throw zerr(`حجم ${e.key} بعد الفك (${wrote}) لا يطابق الأرشيف (${e.usize}).`);
      if (crc !== e.crc) throw zerr(`الملف ${e.key} تالف (فشل التحقق CRC-32). نزّل الحزمة مجدداً.`);
      old.files[e.key] = e.usize;
    }
    const man = { format: 'mostabeen-ai-installed/1', at: new Date().toISOString(), source: parts.map(p => String(p.name)), files: old.files, skipped };
    await Fs.writeFile({ path: MANIFEST, data: JSON.stringify(man), directory: 'DATA', encoding: 'utf8', recursive: true });
    return man;
  }
  async function readManifest(Fs){ try { const r = await Fs.readFile({ path: MANIFEST, directory: 'DATA', encoding: 'utf8' }); const m = JSON.parse(r.data); return m && m.files ? m : null; } catch (e) { return null; } }
  // key -> Blob, read through the WebView's local file server (streamed by the browser, no base64 over the bridge).
  function fileProvider(Fs, convert, fetchFn){
    const uris = new Map();
    return async key => { let u = uris.get(key); if (!u) { const r = await Fs.getUri({ path: AI_DIR + '/' + key, directory: 'DATA' }); u = convert(r.uri); uris.set(key, u); }
      const res = await fetchFn(u); if (!res.ok) throw new Error('read ' + key + ' ' + res.status); return res.blob(); };
  }
  // Hands the installed files to the AI layer: MB.api.ai.useFileProvider(keys, get) when the AI layer has it,
  // otherwise (older AI layer) reads each file once into a disk-backed Blob and passes them as a picked folder.
  async function attachModels(man, provider, ai, onStep){
    const keys = Object.keys(man.files);
    if (ai && typeof ai.useFileProvider === 'function') { ai.useFileProvider(keys, provider); return { mode: 'provider', n: keys.length }; }
    if (!ai || typeof ai.useFolder !== 'function') return { mode: 'none', n: 0 };
    const list = []; for (let i = 0; i < keys.length; i++) { onStep && onStep(i, keys.length); const b = await provider(keys[i]);
      const f = typeof File === 'function' ? new File([b], keys[i].split('/').pop()) : b; try { Object.defineProperty(f, 'relPath', { value: AI_DIR + '/' + keys[i] }); } catch (e) { f.relPath = AI_DIR + '/' + keys[i]; } list.push(f); }
    return { mode: 'folder', n: ai.useFolder(list) };
  }

  /* ---- optional update check (on request only, needs internet) ---- */
  const RELEASE_API = 'https://api.github.com/repos/abdulrahmanahmedelabed-prog/Mostabeen/releases/tags/latest-apps';
  // GitHub release JSON -> { build, version, apk, page } (build from the marker the CI writes into the notes).
  function parseRelease(j){
    if (!j || typeof j !== 'object') return null;
    const m = String(j.body || '').match(/mostabeen-android-build:\s*(\d+)/), a = (j.assets || []).find(x => /\.apk$/i.test(x.name || ''));
    const page = /^https:\/\/github\.com\//.test(j.html_url || '') ? j.html_url : null, apk = a && /^https:\/\/github\.com\//.test(a.browser_download_url || '') ? a.browser_download_url : null;
    return m ? { build: Number(m[1]), version: '1.0.' + m[1], apk, page } : null;
  }
  // installed versionCode (string or number) vs release -> 'newer' | 'same' | 'unknown'
  function updateState(installed, rel){ const i = Number(installed); if (!rel || !(rel.build > 0) || !(i > 0)) return 'unknown'; return rel.build > i ? 'newer' : 'same'; }
  async function checkUpdate(App, fetchFn){
    let info = null; try { info = App && App.getInfo ? await App.getInfo() : null; } catch (e) {}
    const r = await fetchFn(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!r.ok) throw zerr('تعذّر الوصول إلى صفحة الإصدارات (' + r.status + ').');
    const rel = parseRelease(await r.json()); if (!rel) throw zerr('لم يُعثر على رقم إصدار أندرويد في آخر إصدار منشور.');
    return { installed: info ? { version: info.version, build: info.build } : null, rel, state: updateState(info && info.build, rel) };
  }

  /* ---- UI (Android only): tab «نماذج الهاتف» in each view ---- */
  const NA = { upd: null, updBusy: false, man: undefined, busy: false, cancel: false, prog: '', err: '', free: null, quota: null, override: false, attached: null, picked: [] };
  try { NA.override = localStorage.getItem('mb-native-llm') === '1'; } catch (e) {}
  const gb = b => (b / 1e9).toFixed(2) + ' غ.ب';
  const devMem = () => (typeof navigator !== 'undefined' && navigator.deviceMemory) || null;
  async function estimate(){ try { const e = await navigator.storage.estimate(); NA.quota = e.quota; NA.free = Math.max(0, e.quota - e.usage); } catch (e) { NA.free = null; } }
  const prov = () => { const c = cap(); return fileProvider(plugin('Filesystem'), u => (c && c.convertFileSrc ? c.convertFileSrc(u) : u), (...a) => fetch(...a)); };
  async function refreshModels(attach){
    const Fs = plugin('Filesystem'); if (!Fs) return;
    NA.man = await readManifest(Fs); await estimate();
    if (attach && NA.man && MB.api.ai) { try { NA.attached = await attachModels(NA.man, prov(), MB.api.ai, (i, n) => busy(`تجهيز النماذج المثبتة: ${i + 1} من ${n}`)); } catch (e) { NA.err = 'تعذّرت قراءة النماذج المثبتة: ' + String(e.message || e).slice(0, 120); } busy(null); }
    if (!MB.quiet) render();
  }
  const isLlm = k => k.startsWith(MOBILE.gpuOnly + '/') || (k.startsWith(MOBILE.llm + '/') && !mobilePolicy(devMem(), NA.override).llm);
  async function doInstall(){
    const Fs = plugin('Filesystem'); if (!Fs) { toast('مكوّن الملفات غير متاح'); return; }
    if (!NA.picked.length) { toast('اختر ملف الحزمة أولاً'); return; }
    NA.busy = true; NA.cancel = false; NA.err = ''; render(); await estimate(); let last = 0;
    try {
      const man = await installPack(NA.picked, Fs, { skip: isLlm, freeBytes: NA.free, cancelled: () => NA.cancel,
        onProgress(d, t, k){ const now = Date.now(); if (now - last < 300) return; last = now; NA.prog = `${Math.round(100 * d / t)}% — ${gb(d)} من ${gb(t)}`; busy('تثبيت النماذج: ' + NA.prog); const el = document.getElementById('native-prog'); if (el) { el.value = d / t; el.title = k; } } });
      NA.picked = []; toast(`ثُبّتت ${Object.keys(man.files).length} ملفات نماذج في ذاكرة التطبيق`);
      if (man.skipped.length) NA.err = 'لم تُثبَّت ملفات النموذج اللغوي (' + man.skipped.length + ') بسبب ذاكرة الجهاز أو حاجته إلى WebGPU.';
    } catch (e) { NA.err = (e && e.ar) || 'تعذّر التثبيت: ' + String(e && e.message || e).slice(0, 160); }
    NA.busy = false; NA.prog = ''; busy(null); await refreshModels(true);
  }
  async function doDelete(){
    const Fs = plugin('Filesystem'); if (!Fs) return;
    if (typeof confirm === 'function' && !confirm('حذف كل النماذج المثبتة من ذاكرة التطبيق؟')) return;
    try { await Fs.rmdir({ path: AI_DIR, directory: 'DATA', recursive: true }); toast('حُذفت النماذج. أعد فتح التطبيق لتحرير الذاكرة كاملة.'); } catch (e) { toast('لا توجد نماذج مثبتة'); }
    NA.attached = null; if (MB.api.ai && MB.api.ai.cancel) MB.api.ai.cancel(); await refreshModels(false);
  }
  function panel(){
    const pol = mobilePolicy(devMem(), NA.override), m = NA.man, files = m ? Object.entries(m.files) : [];
    const per = {}; files.forEach(([k, s]) => { const id = k.split('/').slice(0, 2).join('/'); if (k.includes('/')) per[id] = (per[id] || 0) + s; });
    const sum = files.reduce((a, x) => a + x[1], 0);
    return `<div class="sheet"><h2>نماذج الذكاء على الهاتف</h2>
      <p class="muted small">يفترض حزمة نماذج مستبين (ملف ZIP فيه مجلد ai-models، كاملة أو مقسّمة بالبايت إلى .zip.001 و .zip.002 …). تُفك إلى ذاكرة التطبيق الخاصة دون إنترنت؛ لا يمكن اختيار مجلد على أندرويد، ولا تُدعم الأرشيفات المشفّرة أو المقسّمة بصيغة .z01.</p>
      <div class="tiles"><div class="tile"><span class="k">ذاكرة الجهاز المعلنة</span><span class="v num">${devMem() ? devMem() + ' غ.ب' : 'غير معروفة'}</span><span class="s">مقرّبة إلى الأدنى (حدّها 8)</span></div>
        <div class="tile"><span class="k">المساحة الحرة التقريبية</span><span class="v num">${NA.free != null ? gb(NA.free) : 'غير معروفة'}</span><span class="s">تقدير المتصفح لحصة التطبيق</span></div>
        <div class="tile"><span class="k">النماذج المثبتة</span><span class="v num">${files.length ? gb(sum) : '0'}</span><span class="s">${files.length} ملف</span></div></div>
      <p class="small"><span class="pill ${pol.llm ? 'ok' : 'warn'}">${pol.llm ? 'النموذج اللغوي مسموح' : 'النموذج اللغوي موقوف'}</span> ${pol.reason}</p>
      ${pol.llm && !pol.known || !pol.llm ? `<label class="check small"><input type="checkbox" id="native-llm"${NA.override ? ' checked' : ''}> أعرف أن ذاكرة هاتفي 6 غيغابايت أو أكثر: اسمح بالنموذج اللغوي (قد يُغلق التطبيق إن نفدت الذاكرة)</label>` : ''}
      ${Object.keys(per).length ? `<div class="scroll"><table><thead><tr><th>النموذج</th><th class="n">الحجم</th></tr></thead><tbody>${Object.entries(per).map(([id, s]) => `<tr><td dir="ltr">${esc(id)}</td><td class="n"><span class="stat">${gb(s)}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">لا توجد نماذج مثبتة في التطبيق بعد.</p>'}
      ${NA.attached ? `<p class="small"><span class="pill ok">متصلة بطبقة الذكاء</span> <span class="num">${NA.attached.n}</span> ملف${NA.attached.mode === 'folder' ? ' (نُسخت إلى ذاكرة المتصفح المؤقتة)' : ''}.</p>` : ''}
      <h3>تثبيت من ملف</h3>
      <p class="small">الحزمة المقترحة للهاتف: كشف الأسماء والتضمين والمشاعر (<span class="num">${gb(MOBILE.bytes.encoders)}</span>)، والنموذج اللغوي الخفيف اختياري (<span class="num">${gb(MOBILE.bytes.llm)}</span>). تقبل أيضاً الحزمة «الخفيفة» الكاملة وتتخطى ما لا يناسب الجهاز.</p>
      <input type="file" id="native-zip" multiple>
      <div class="row"><button type="button" id="native-install"${NA.busy ? ' disabled' : ''}>ثبّت النماذج من الملف المختار${NA.picked.length ? ` (<span class="num">${NA.picked.length}</span> جزء، <span class="num">${gb(NA.picked.reduce((a, f) => a + f.size, 0))}</span>)` : ''}</button>
        <button type="button" id="native-cancel"${NA.busy ? '' : ' disabled'}>إلغاء</button>
        <button type="button" id="native-delete"${NA.busy || !files.length ? ' disabled' : ''}>احذف النماذج</button></div>
      ${NA.busy ? `<progress id="native-prog" max="1" value="0" style="width:100%"></progress>` : ''}
      ${NA.err ? `<p class="small"><span class="pill warn">تنبيه</span> ${esc(NA.err)}</p>` : ''}
      <h3>تحديث التطبيق</h3>
      <p class="muted small">لا يتصل التطبيق بالإنترنت للتحقق من التحديثات إلا عند ضغط الزر. التثبيت فوق النسخة الحالية يحتاج أن تكون النسختان موقّعتين بالمفتاح نفسه؛ وإلا أزل النسخة الحالية أولاً (تُحذف بياناتها ونماذجها).</p>
      <div class="row"><button type="button" id="native-upd"${NA.updBusy ? ' disabled' : ''}>تحقّق من التحديثات</button>${NA.upd && NA.upd.state === 'newer' && (NA.upd.rel.apk || NA.upd.rel.page) ? ` <button type="button" id="native-updget">نزّل الإصدار ${esc(NA.upd.rel.version)} من المتصفح</button>` : ''}</div>
      ${NA.upd ? `<p class="small">${NA.upd.err ? `<span class="pill warn">تعذّر التحقق</span> ${esc(NA.upd.err)}` : `نسختك: <span class="num">${esc(NA.upd.installed ? NA.upd.installed.version + ' (' + NA.upd.installed.build + ')' : 'غير معروفة')}</span> · آخر إصدار: <span class="num">${esc(NA.upd.rel.version + ' (' + NA.upd.rel.build + ')')}</span> — ${NA.upd.state === 'newer' ? '<span class="pill warn">يتوفر إصدار أحدث</span>' : NA.upd.state === 'same' ? '<span class="pill ok">لديك أحدث إصدار</span>' : '<span class="pill">تعذّرت المقارنة</span>'}`}</p>` : ''}
      <h3>أو التنزيل من الإنترنت</h3>
      <p class="muted small">اختياري ويستعمل الإنترنت: يُنزّل النماذج من Hugging Face إلى مخزن التطبيق مباشرة. لا يُرسل أي نص من ملفاتك.</p>
      <div class="row"><button type="button" id="native-dl"${NA.busy ? ' disabled' : ''}>نزّل نماذج الهاتف (<span class="num">${gb(MOBILE.bytes.encoders + (pol.llm ? MOBILE.bytes.llm : 0))}</span>)</button></div>
    </div>`;
  }
  function nclick(t){
    if (!t || !/^native-/.test(t.id || '')) return false;
    if (t.id === 'native-install') doInstall();
    else if (t.id === 'native-cancel') { NA.cancel = true; toast('جارٍ الإلغاء…'); }
    else if (t.id === 'native-delete') doDelete();
    else if (t.id === 'native-upd') { if (typeof navigator !== 'undefined' && navigator.onLine === false) { NA.upd = { err: 'الجهاز غير متصل بالإنترنت.' }; render(); return true; }
      NA.updBusy = true; render(); checkUpdate(plugin('App'), (...a) => fetch(...a)).then(u => { NA.upd = u; }).catch(e => { NA.upd = { err: (e && e.ar) || 'تحقق من الاتصال بالإنترنت.' }; }).finally(() => { NA.updBusy = false; render(); }); }
    else if (t.id === 'native-updget') { const u = NA.upd && NA.upd.rel && (NA.upd.rel.apk || NA.upd.rel.page); if (u) { toast('يُفتح الرابط في المتصفح؛ بعد التنزيل افتح الملف لتثبيته.'); location.href = u; } }
    else if (t.id === 'native-dl') { const ai = MB.api.ai; if (!ai || !ai.download) { toast('طبقة الذكاء غير متاحة'); return true; }
      const kinds = ['ner', 'embed', 'sentiment'].concat(mobilePolicy(devMem(), NA.override).llm ? ['llmLight'] : []);
      NA.busy = true; render(); ai.download(kinds).then(() => toast('اكتمل التنزيل')).catch(e => { NA.err = (e && e.ar) || 'تعذّر التنزيل (تحقق من الاتصال)'; }).finally(() => { NA.busy = false; busy(null); render(); }); }
    else return false;
    return true;
  }
  function nchange(t){
    if (!t) return false;
    if (t.id === 'native-zip') { NA.picked = [...(t.files || [])]; NA.err = ''; try { orderParts(NA.picked); } catch (e) { NA.err = e.ar; } render(); return true; }
    if (t.id === 'native-llm') { NA.override = t.checked; try { localStorage.setItem('mb-native-llm', t.checked ? '1' : '0'); } catch (e) {} render(); return true; }
    return false;
  }
  if (typeof window !== 'undefined' && typeof addModule === 'function' && isAndroid()) {
    const r = () => { if (NA.man === undefined) { NA.man = null; refreshModels(true); } return panel(); };
    [['native', 'table'], ['nativd', 'doc'], ['nativc', 'corpus']].forEach(([id, mode]) => addModule({ id, mode, label: 'نماذج الهاتف', render: r, click: nclick, change: nchange }));
  }
  if (typeof MB !== 'undefined' && MB.api) MB.api.native = { isAndroid, save: nativeSave, models: () => NA.man || null, refreshModels, mobilePolicy: () => mobilePolicy(devMem(), NA.override) };
  if (typeof module !== 'undefined' && module.exports) module.exports = { safeName, toBytes, b64, backTarget, nativeSave, _plugins: plugins,
    parseRelease, updateState, checkUpdate, zipEntries, dataStart, modelKey, orderParts, mobilePolicy, crc32, installPack, readManifest, fileProvider, attachModels, MOBILE };
})();
