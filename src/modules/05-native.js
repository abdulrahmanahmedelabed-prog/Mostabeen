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
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAndroid); else setTimeout(initAndroid, 0);
  }
  if (typeof MB !== 'undefined' && MB.api) MB.api.native = { isAndroid, save: nativeSave };
  if (typeof module !== 'undefined' && module.exports) module.exports = { safeName, toBytes, b64, backTarget, nativeSave, _plugins: plugins };
})();
