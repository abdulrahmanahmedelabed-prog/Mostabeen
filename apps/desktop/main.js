// Mostabeen desktop shell (Electron). Loads the bundled app (www/app.html) from disk; works with no internet.
const { app, BrowserWindow, Menu, session, shell, dialog, screen } = require('electron');
const path = require('path'), fs = require('fs');
const { decide } = require('./net-policy');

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

function menu(){
  const t = [
    { label: 'ملف', submenu: [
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
      { label: 'عن مستبين', click: () => dialog.showMessageBox(win, { type: 'info', title: 'مستبين', message: 'مستبين ' + app.getVersion(),
        detail: 'يحلّل الملفات على هذا الجهاز دون إنترنت. لا يتصل بالشبكة إلا عند طلبك: تنزيل نموذج الذكاء الاصطناعي الاختياري أو تحليل رابط تكتبه.' }) },
      { label: 'أدوات المطوّر', accelerator: 'F12', click: () => win && win.webContents.toggleDevTools() } ] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

function netPolicy(ses){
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
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false }
  });
  if (st && st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveState);
  // Links leave the app only to the default browser; the window itself never navigates away from the bundled files.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!/^file:/i.test(url)) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); } });
  win.loadFile(path.join(__dirname, 'www', 'app.html'));
}

app.whenReady().then(() => { netPolicy(session.defaultSession); menu(); create(); });
app.on('window-all-closed', () => app.quit());
