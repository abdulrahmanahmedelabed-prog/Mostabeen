// Mostabeen desktop shell (Electron). Loads the bundled app (www/app.html) from disk; works with no internet.
const { app, BrowserWindow, Menu, session, shell, dialog, screen, ipcMain, utilityProcess } = require('electron');
const path = require('path'), fs = require('fs');
const { decide } = require('./net-policy');
const AIM = require('./ai-models');
// No background downloads by Chromium itself (component updates, spell-check dictionaries): the app stays offline.
app.commandLine.appendSwitch('disable-component-update');
if (process.env.MOSTABEEN_USERDATA) app.setPath('userData', process.env.MOSTABEEN_USERDATA); // automated tests only

const PHONE = { width: 430, height: 900 }, WIDE = { width: 1280, height: 800 };
const NETLOG = process.env.MOSTABEEN_NETLOG || ''; // tests: every non-local request is appended here
let win = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// Last window size/position, kept in the user's profile folder.
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState(){
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    if (!(s.width >= 360 && s.height >= 400)) return null;
    // Ignore a saved position that is no longer on any screen (monitor unplugged).
    if (s.x != null && !screen.getAllDisplays().some(d => { const a = d.workArea; return s.x < a.x + a.width - 50 && s.x + s.width > a.x + 50 && s.y >= a.y - 20 && s.y < a.y + a.height - 50; })) { delete s.x; delete s.y; }
    return s;
  } catch (e) { return null; }
}
function saveState(){
  if (!win || win.isDestroyed()) return;
  try { const b = win.getNormalBounds(); fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() })); } catch (e) {}
}

function setLayout(kind){
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  const s = kind === 'phone' ? PHONE : WIDE, a = screen.getDisplayMatching(win.getBounds()).workArea;
  const w = Math.min(s.width, a.width), h = Math.min(s.height, a.height);
  win.setBounds({ x: a.x + Math.round((a.width - w) / 2), y: a.y + Math.round((a.height - h) / 2), width: w, height: h });
}

/* ---------- native AI: GGUF models through node-llama-cpp in a utility process ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const settings = () => AIM.readSettings(settingsFile());
function aiDirs(){
  return AIM.searchDirs({ chosen: settings().modelsDir, env: process.env.MOSTABEEN_MODELS, portableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    exeDir: path.dirname(process.execPath), appDir: app.isPackaged ? null : __dirname, userData: app.getPath('userData') });
}
let scanned = [];
function aiScan(){ scanned = AIM.scan(aiDirs()); return scanned.map(AIM.publicModel); }
const HOST = { proc: null, up: null, seq: 0, calls: new Map(), tokens: new Map() };
function host(){
  if (HOST.up) return HOST.up;
  // node_modules and this script are unpacked from the asar archive (see package.json asarUnpack) so the native addon loads.
  const file = path.join(__dirname, 'ai-host.mjs').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  const p = HOST.proc = utilityProcess.fork(file, [], { serviceName: 'Mostabeen AI', stdio: 'pipe', env: { ...process.env } });
  if (p.stderr) p.stderr.on('data', d => { if (process.env.MOSTABEEN_AI_LOG) process.stderr.write(d); });
  HOST.up = new Promise((ok, no) => {
    p.on('message', m => {
      if (m && m.type === 'up') return ok(p);
      if (m && m.type === 'token') { const wc = HOST.tokens.get(m.rid); if (wc && !wc.isDestroyed()) wc.send('ai:token', { rid: m.rid, text: m.text, n: m.n }); return; }
      const c = m && HOST.calls.get(m.id); if (!c) return; HOST.calls.delete(m.id);
      m.ok ? c.ok(m.result) : c.no(Object.assign(new Error(m.error || 'AI error'), { code: m.code }));
    });
    p.on('exit', code => { const err = new Error('the AI process stopped (' + code + ')'); HOST.calls.forEach(c => c.no(err)); HOST.calls.clear(); HOST.proc = null; HOST.up = null; no(err); });
  });
  HOST.up.catch(() => {});
  return HOST.up;
}
async function hostCall(op, args){ const p = await host(); return new Promise((ok, no) => { const id = ++HOST.seq; HOST.calls.set(id, { ok, no }); p.postMessage({ id, op, args }); }); }
const fromApp = e => { try { return /^file:/i.test(e.senderFrame ? e.senderFrame.url : e.sender.getURL()); } catch (er) { return false; } };
async function chooseModelsFolder(){
  const r = await dialog.showOpenDialog(win, { title: 'اختر مجلد نماذج الذكاء الاصطناعي (ملفات GGUF)', properties: ['openDirectory'], defaultPath: settings().modelsDir || app.getPath('documents'), buttonLabel: 'اختيار' });
  if (r.canceled || !r.filePaths[0]) return null;
  const s = settings(); s.modelsDir = r.filePaths[0]; AIM.writeSettings(settingsFile(), s);
  const models = aiScan(); if (win && !win.isDestroyed()) win.webContents.send('ai:changed', { count: models.length });
  return { folder: s.modelsDir, models };
}
function aiIpc(){
  const h = (ch, fn) => ipcMain.handle(ch, async (e, a) => { if (!fromApp(e)) throw new Error('denied'); return fn(e, a); });
  h('ai:models', () => aiScan());
  h('ai:folders', () => aiDirs().map(d => { let exists = false; try { exists = fs.statSync(d.dir).isDirectory(); } catch (er) {} return { dir: d.dir, why: d.why, exists }; }));
  h('ai:chooseFolder', () => chooseModelsFolder());
  h('ai:load', async (e, id) => {
    const m = (scanned.length ? scanned : (aiScan(), scanned)).find(x => x.id === id) || (aiScan(), scanned.find(x => x.id === id));
    if (!m) throw new Error('unknown model'); if (!m.complete) throw new Error('model parts are missing');
    return { ...(await hostCall('load', { path: m.path, kind: m.kind, name: m.name })), id: m.id, kind: m.kind };
  });
  h('ai:generate', async (e, a) => { const r = AIM.cleanRequest(a), rid = Number(a && a.rid) || 0; HOST.tokens.set(rid, e.sender);
    try { return await hostCall('generate', { rid, ...r }); } finally { HOST.tokens.delete(rid); } });
  h('ai:embed', (e, texts) => hostCall('embed', { texts: (Array.isArray(texts) ? texts : []).slice(0, 512).map(t => String(t).slice(0, 8000)) }));
  h('ai:cancel', () => HOST.proc ? hostCall('cancel', {}) : false);
  h('ai:status', async () => { const was = !!HOST.proc; return { running: was, ...(await hostCall('status', {})) }; });   // starts the host: GPU and RAM are known before the first model load
}

/* ---------- updates (electron-updater; feed: the GitHub "latest-apps" release) ---------- */
// Never automatic without consent: settings.updates is 'ask' (default: asked once), 'on' or 'off'. Checks only when online.
const RELEASES = 'https://github.com/abdulrahmanahmedelabed-prog/mostabeen/releases/tag/latest-apps';
const isPortable = () => !!process.env.PORTABLE_EXECUTABLE_DIR;
function updater(){
  if (!app.isPackaged || process.env.MOSTABEEN_NO_UPDATES) return null;
  try { const { autoUpdater } = require('electron-updater');
    autoUpdater.setFeedURL({ provider: 'generic', url: 'https://github.com/abdulrahmanahmedelabed-prog/mostabeen/releases/download/latest-apps' });
    autoUpdater.autoDownload = !isPortable() && (process.platform === 'win32' || !!process.env.APPIMAGE); autoUpdater.autoInstallOnAppQuit = true; return autoUpdater; } catch (e) { return null; }
}
async function checkUpdates(manual){
  const u = updater(); const { net } = require('electron');
  if (!u) { if (manual) dialog.showMessageBox(win, { type: 'info', message: 'التحديث التلقائي غير متاح في هذه النسخة.', detail: 'نزّل أحدث نسخة من: ' + RELEASES }); return; }
  if (!net.isOnline()) { if (manual) dialog.showMessageBox(win, { type: 'info', message: 'لا يوجد اتصال بالإنترنت؛ لا يمكن البحث عن تحديث الآن.' }); return; }
  try {
    const r = await u.checkForUpdates(), v = r && r.updateInfo && r.updateInfo.version, newer = v && v !== app.getVersion() && r.isUpdateAvailable !== false;
    if (!newer) { if (manual) dialog.showMessageBox(win, { type: 'info', message: 'لديك أحدث نسخة (' + app.getVersion() + ').' }); return; }
    if (u.autoDownload) { u.once('update-downloaded', async () => { const b = await dialog.showMessageBox(win, { type: 'info', buttons: ['أعد التشغيل الآن', 'لاحقاً'], message: `نُزّلت النسخة ${v}.`, detail: 'تُثبَّت عند إعادة التشغيل أو عند إغلاق البرنامج.' }); if (b.response === 0) u.quitAndInstall(); }); return; }
    const b = await dialog.showMessageBox(win, { type: 'info', buttons: ['افتح صفحة التنزيل', 'لاحقاً'], message: `تتوفر نسخة أحدث: ${v} (لديك ${app.getVersion()}).`, detail: 'النسخة المحمولة لا تُحدَّث تلقائياً؛ نزّل الملف الجديد واستبدل به القديم.' });
    if (b.response === 0) shell.openExternal(RELEASES);
  } catch (e) { if (manual) dialog.showMessageBox(win, { type: 'warning', message: 'تعذّر البحث عن تحديث.', detail: String(e && e.message || e).slice(0, 300) }); }
}
async function updatesAtStart(){
  const s = settings(); let mode = s.updates || 'ask';
  if (mode === 'ask' && updater()) { const b = await dialog.showMessageBox(win, { type: 'question', buttons: ['نعم، ابحث عن التحديثات', 'لا'], defaultId: 0, cancelId: 1, title: 'التحديثات',
      message: 'هل تسمح لمستبين بالبحث عن نسخة أحدث عند اتصال الجهاز بالإنترنت؟', detail: 'يتصل فقط بصفحة إصدارات مستبين على GitHub ولا يرسل أي بيانات من ملفاتك. يمكنك تغيير ذلك من قائمة مساعدة.' });
    mode = b.response === 0 ? 'on' : 'off'; s.updates = mode; AIM.writeSettings(settingsFile(), s); menu(); }
  if (mode === 'on') checkUpdates(false);
}

function menu(){
  const t = [
    { label: 'ملف', submenu: [
      { label: 'مجلد نماذج الذكاء الاصطناعي…', click: async () => { const r = await chooseModelsFolder(); if (r) dialog.showMessageBox(win, { type: 'info', title: 'نماذج الذكاء الاصطناعي', message: r.models.length ? `وُجد ${r.models.length} نموذجاً بصيغة GGUF.` : 'لم يُعثر على ملفات GGUF في هذا المجلد.', detail: r.folder + '\nسيُتذكّر هذا المجلد في المرات القادمة. افتح تبويب «الذكاء الاصطناعي» لتحميل النموذج.' }); } },
      { type: 'separator' },
      { label: 'إعادة تحميل التطبيق', accelerator: 'CmdOrCtrl+R', click: () => win && win.reload() },
      { type: 'separator' },
      { label: 'خروج', role: 'quit' } ] },
    { label: 'تحرير', submenu: [
      { label: 'تراجع', role: 'undo' }, { label: 'إعادة', role: 'redo' }, { type: 'separator' },
      { label: 'قص', role: 'cut' }, { label: 'نسخ', role: 'copy' }, { label: 'لصق', role: 'paste' }, { label: 'تحديد الكل', role: 'selectAll' } ] },
    { label: 'عرض', submenu: [
      { label: 'تخطيط عريض (حاسوب)', accelerator: 'CmdOrCtrl+Shift+W', click: () => setLayout('wide') },
      { label: 'تخطيط الهاتف (نافذة ضيقة)', accelerator: 'CmdOrCtrl+Shift+P', click: () => setLayout('phone') },
      { type: 'separator' },
      { label: 'تكبير النص', role: 'zoomIn' }, { label: 'تصغير النص', role: 'zoomOut' }, { label: 'الحجم الأصلي', role: 'resetZoom' },
      { label: 'ملء الشاشة', role: 'togglefullscreen' } ] },
    { label: 'مساعدة', submenu: [
      { label: 'عن مستبين (النسخة ' + app.getVersion() + ')', click: () => dialog.showMessageBox(win, { type: 'info', title: 'مستبين', message: 'مستبين ' + app.getVersion(),
        detail: 'يحلّل الملفات على هذا الجهاز دون إنترنت. لا يتصل بالشبكة إلا عند طلبك: تنزيل نموذج الذكاء الاصطناعي الاختياري أو تحليل رابط تكتبه.' }) },
      { label: 'ابحث عن تحديث الآن', click: () => checkUpdates(true) },
      { label: 'البحث التلقائي عن التحديثات', type: 'checkbox', checked: settings().updates === 'on', click: i => { const s = settings(); s.updates = i.checked ? 'on' : 'off'; AIM.writeSettings(settingsFile(), s); } },
      { type: 'separator' },
      { label: 'أدوات المطوّر', accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() } ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

function netPolicy(ses){
  try { ses.setSpellCheckerEnabled(false); ses.setSpellCheckerDictionaryDownloadURL('file:///nonexistent/'); } catch (e) {}
  ses.webRequest.onBeforeRequest((d, cb) => {
    const r = decide(d.url, d.resourceType);
    if (NETLOG && !/^(file|data|blob|devtools|chrome-extension|about):/i.test(d.url)) { try { fs.appendFileSync(NETLOG, JSON.stringify({ url: d.url, type: d.resourceType, allow: r.allow }) + '\n'); } catch (e) {} }
    cb({ cancel: !r.allow });
  });
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'fullscreen'));
  ses.on('will-download', (e, item) => {
    if (process.env.MOSTABEEN_SAVE_DIR) { item.setSavePath(path.join(process.env.MOSTABEEN_SAVE_DIR, item.getFilename())); return; } // automated tests only
    item.setSaveDialogOptions({ title: 'حفظ الملف', defaultPath: path.join(app.getPath('documents'), item.getFilename()), buttonLabel: 'حفظ' });
  });
}

function create(){
  const st = loadState();
  win = new BrowserWindow({
    width: st ? st.width : WIDE.width, height: st ? st.height : WIDE.height, x: st ? st.x : undefined, y: st ? st.y : undefined,
    minWidth: 360, minHeight: 480, center: !st || st.x == null, show: false, title: 'مستبين', backgroundColor: '#f1f5f4',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, preload: path.join(__dirname, 'preload.js') }
  });
  if (st && st.maximized) win.maximize();
  win.once('ready-to-show', () => { win.show(); setTimeout(() => updatesAtStart().catch(() => {}), 8000); });
  win.on('close', saveState);
  // Links leave the app only to the default browser; the window itself never navigates away from the bundled files.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!/^file:/i.test(url)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.loadFile(process.env.MOSTABEEN_APP_HTML || path.join(__dirname, 'www', 'app.html')); // env: automated tests only
}

app.whenReady().then(() => { netPolicy(session.defaultSession); aiIpc(); menu(); create(); });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (HOST.proc) try { HOST.proc.kill(); } catch (e) {} });
