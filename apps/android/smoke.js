// Emulator smoke test for the Android APK (run by .github/workflows/apps.yml, job android-smoke, inside android-emulator-runner).
//   node apps/android/smoke.js smoke.apk      (needs adb on PATH and a booted emulator; Node 22 for the global WebSocket)
// Installs the debug-enabled APK, starts it, forwards the WebView DevTools socket and drives the real app over raw CDP
// (Runtime.evaluate, Page.captureScreenshot, Network events; Android WebView has no Browser.* context methods):
// boot time, every tab, sample document, native save + share bridge, OCR of a rendered Arabic line, outside requests.
const { execSync } = require('child_process'), fs = require('fs');
const sh = c => execSync(c, { encoding: 'utf8' }).trim(), out = 'smoke-out', log = [], PORT = 9333;
const say = (...a) => { const l = a.join(' '); console.log(l); log.push(l); };
const wait = ms => new Promise(r => setTimeout(r, ms));
let ws, seq = 0; const pending = new Map(), ext = [], errs = [];
const send = (method, params = {}) => new Promise((ok, no) => { const id = ++seq; pending.set(id, { ok, no }); ws.send(JSON.stringify({ id, method, params })); });
async function ev(expr, timeout = 120000){
  const r = await Promise.race([send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }), wait(timeout).then(() => ({ timeout: true }))]);
  if (r.timeout) throw new Error('timeout: ' + expr.slice(0, 80));
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
  return r.result.value;
}
async function until(expr, timeout = 120000){ const t = Date.now(); for (;;) { try { if (await ev('return !!(' + expr + ')', 10000)) return Date.now() - t; } catch (e) {} if (Date.now() - t > timeout) throw new Error('waited too long for ' + expr); await wait(250); } }
async function shot(name){ try { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${out}/${name}.png`, Buffer.from(r.data, 'base64')); } catch (e) {} }
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const apk = process.argv[2] || 'smoke.apk';
  sh(`adb install -r ${apk}`); say('apk bytes', fs.statSync(apk).size);
  const t0 = Date.now(); sh('adb shell am start -W -n io.github.mostabeen/.MainActivity');
  let sock = ''; for (let i = 0; i < 90 && !sock; i++) { await wait(1000); const m = sh('adb shell cat /proc/net/unix').match(/@(webview_devtools_remote_\d+)/); if (m) sock = m[1]; }
  if (!sock) throw new Error('WebView DevTools socket not found');
  sh(`adb forward tcp:${PORT} localabstract:${sock}`);
  let target = null; for (let i = 0; i < 60 && !target; i++) { try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); target = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl); } catch (e) {} if (!target) await wait(1000); }
  if (!target) throw new Error('no page target');
  say('target', target.url);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  ws.onmessage = m => { const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.no(new Error(d.error.message)) : p.ok(d.result); return; }
    if (d.method === 'Network.requestWillBeSent') { const u = d.params.request.url; if (!/^(https?:\/\/localhost|file:|blob:|data:|chrome-extension:)/.test(u)) ext.push(u); }
    if (d.method === 'Runtime.exceptionThrown') errs.push(String(d.params.exceptionDetails.exception && d.params.exceptionDetails.exception.description || d.params.exceptionDetails.text).slice(0, 200));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errs.push(d.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200)); };
  await send('Runtime.enable'); await send('Network.enable'); await send('Page.enable');
  await until("document.querySelectorAll('#tabs [role=tab]').length > 3");
  say('boot to first tabs ms', Date.now() - t0);
  say('device', await ev("return JSON.stringify({ mem: navigator.deviceMemory, ua: navigator.userAgent, w: innerWidth, cores: navigator.hardwareConcurrency })"));
  say('android bridge', await ev("return !!(window.Capacitor && document.documentElement.classList.contains('mb-android'))"));
  const tabs = JSON.parse(await ev("return JSON.stringify([...document.querySelectorAll('#tabs [role=tab]')].map(x => x.id))")); const probs = [];
  for (const t of tabs) { const s = Date.now(); const r = await ev(`document.getElementById(${JSON.stringify(t)}).click(); await new Promise(r => setTimeout(r, 100)); const x = document.body.innerText; return (/NaN|undefined|Infinity|\\[object Object\\]/.test(x) ? 'text ' : '') + (document.documentElement.scrollWidth > innerWidth + 1 ? 'overflow' : '');`); if (r) probs.push(t + ':' + r.trim()); say('tab', t, Date.now() - s, 'ms'); }
  say('table tabs', tabs.length, 'problems', JSON.stringify(probs));
  await shot('table');
  let s = Date.now(); await ev("document.getElementById('btnSampleDoc').click(); return 1"); await until("S.mode === 'doc'", 60000); say('sample document ms', Date.now() - s);
  const dtabs = JSON.parse(await ev("return JSON.stringify([...document.querySelectorAll('#tabs [role=tab]')].map(x => x.id))"));
  for (const t of dtabs) { const r = await ev(`document.getElementById(${JSON.stringify(t)}).click(); await new Promise(r => setTimeout(r, 100)); return /NaN|undefined|Infinity|\\[object Object\\]/.test(document.body.innerText) ? 'text' : '';`); if (r) probs.push(t + ':' + r); }
  say('doc tabs', dtabs.length, 'problems', JSON.stringify(probs)); await shot('doc');
  s = Date.now(); let saved;
  try { saved = await ev("saveFile('smoke.txt', 'مرحبا', 'text/plain'); await new Promise(r => setTimeout(r, 2500)); return document.getElementById('toast').textContent;", 30000); } catch (e) { saved = 'ERR ' + e.message; }
  say('native save', Date.now() - s, 'ms', saved); await shot('share');
  sh('adb shell input keyevent KEYCODE_BACK'); await wait(1500);   // closes the share sheet
  s = Date.now(); let ocr;
  try { ocr = await ev("const c = document.createElement('canvas'); c.width = 900; c.height = 120; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 120); g.fillStyle = '#000'; g.font = '56px sans-serif'; g.direction = 'rtl'; g.textAlign = 'right'; g.fillText('التقرير السنوي للموظفين', 880, 85); const blob = await new Promise(r => c.toBlob(r, 'image/png')); const i = await MB.api.image.analyze(new File([blob], 'o.png', { type: 'image/png' }), { name: 'o.png', ocr: true }); return i.ocr ? i.ocr.text.trim() + ' (' + i.ocr.confidence + '%)' : 'no ocr';", 300000); } catch (e) { ocr = 'ERR ' + e.message; }
  say('OCR', Date.now() - s, 'ms', JSON.stringify(ocr));
  say('ai layer', await ev("return !!(MB.api.ai && MB.api.native)"), '| native tab', await ev("return !!document.getElementById('tab-nativd')"));
  await ev("MB.goTab('nativd'); return 1"); await wait(800); await shot('native-models');
  say('native panel', JSON.stringify((await ev("return (document.getElementById('p-nativd') || document.body).innerText")).slice(0, 300)));
  try { sh(`adb exec-out screencap -p > ${out}/screen.png`); } catch (e) {}
  say('external requests', JSON.stringify(ext)); say('errors', JSON.stringify(errs.slice(0, 20)));
  fs.writeFileSync(out + '/log.txt', log.join('\n') + '\n'); ws.close();
  if (ext.length || probs.length || /^ERR/.test(String(ocr)) || /^ERR/.test(String(saved))) { say('FAIL'); process.exit(1); }
  process.exit(0);
})().catch(e => { console.error(e); fs.writeFileSync(out + '/log.txt', log.join('\n') + '\nFAIL ' + e.stack); process.exit(1); });
