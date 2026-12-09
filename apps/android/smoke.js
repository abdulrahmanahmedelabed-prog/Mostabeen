// Emulator smoke test for the Android APK (run by .github/workflows/apps.yml, job android-smoke, inside android-emulator-runner).
//   node apps/android/smoke.js smoke.apk      (needs adb on PATH, a booted emulator, and playwright-core)
// Installs the debug-enabled APK, starts it, forwards the WebView DevTools socket and drives the real app:
// boot time, sample survey analysis, every tab, sample document, an export through the native save + share bridge, OCR of
// a rendered Arabic line. Network is blocked inside the page; any request to a remote host fails the test. Writes smoke-out/.
const { execSync } = require('child_process'), fs = require('fs');
const { chromium } = require('playwright-core');
const sh = c => execSync(c, { encoding: 'utf8' }).trim(), out = 'smoke-out', log = [];
const say = (...a) => { const l = a.join(' '); console.log(l); log.push(l); };
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(out, { recursive: true });
  sh(`adb install -r ${process.argv[2] || 'smoke.apk'}`);
  say('apk bytes', fs.statSync(process.argv[2] || 'smoke.apk').size);
  const t0 = Date.now(); sh('adb shell am start -W -n io.github.mostabeen/.MainActivity');
  let sock = ''; for (let i = 0; i < 60 && !sock; i++) { await wait(1000); const m = sh('adb shell cat /proc/net/unix').match(/@(webview_devtools_remote_\d+)/); if (m) sock = m[1]; }
  if (!sock) throw new Error('WebView DevTools socket not found');
  sh(`adb forward tcp:9333 localabstract:${sock}`);
  const b = await chromium.connectOverCDP('http://127.0.0.1:9333'); const ctx = b.contexts()[0];
  let p = ctx.pages()[0]; for (let i = 0; i < 30 && !p; i++) { await wait(1000); p = ctx.pages()[0]; }
  const ext = [], errs = [];
  await ctx.route('**/*', r => { const u = r.request().url(); if (/^(https?:\/\/localhost|file:|blob:|data:)/.test(u)) return r.continue(); ext.push(u); r.abort(); }).catch(() => {});
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await p.waitForFunction(() => document.querySelectorAll('#tabs [role=tab]').length > 3, null, { timeout: 120000 });
  say('boot to first tabs ms', Date.now() - t0, '| deviceMemory', await p.evaluate(() => navigator.deviceMemory), '| ua', await p.evaluate(() => navigator.userAgent));
  say('android bridge', await p.evaluate(() => !!(window.Capacitor && document.documentElement.classList.contains('mb-android'))));
  const tabs = await p.$$eval('#tabs [role=tab]', t => t.map(x => x.id)); let probs = [];
  for (const t of tabs) { const s = Date.now(); await p.evaluate(id => document.getElementById(id).click(), t); await wait(100); const bad = await p.evaluate(() => /NaN|undefined|Infinity|\[object Object\]/.test(document.body.innerText)); if (bad) probs.push(t); say('tab', t, Date.now() - s, 'ms'); }
  say('table tabs', tabs.length, 'bad text', JSON.stringify(probs));
  let s = Date.now(); await p.click('#btnSampleDoc'); await p.waitForFunction(() => S.mode === 'doc', null, { timeout: 60000 }); say('sample document ms', Date.now() - s);
  s = Date.now(); const saved = await p.evaluate(async () => { await saveFile('smoke.txt', 'مرحبا', 'text/plain'); return document.getElementById('toast').textContent; }).catch(e => 'ERR ' + e.message); say('native save', Date.now() - s, 'ms', saved);
  sh('adb shell input keyevent KEYCODE_BACK'); await wait(800);   // closes the share sheet
  s = Date.now(); const ocr = await p.evaluate(async () => { const c = document.createElement('canvas'); c.width = 900; c.height = 120; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 900, 120); g.fillStyle = '#000'; g.font = '48px sans-serif'; g.direction = 'rtl'; g.textAlign = 'right'; g.fillText('التقرير السنوي للموظفين', 880, 80);
    const blob = await new Promise(r => c.toBlob(r, 'image/png')); const i = await MB.api.image.analyze(new File([blob], 'o.png', { type: 'image/png' }), { name: 'o.png', ocr: true }); return i.ocr && i.ocr.text; }).catch(e => 'ERR ' + e.message);
  say('OCR', Date.now() - s, 'ms', JSON.stringify(ocr));
  say('ai layer', await p.evaluate(() => !!(MB.api.ai && MB.api.native)), '| native tab', await p.evaluate(() => !!document.getElementById('tab-nativd')));
  await p.screenshot({ path: out + '/app.png' }).catch(() => {});
  try { sh(`adb exec-out screencap -p > ${out}/screen.png`); } catch (e) {}
  say('external requests', JSON.stringify(ext)); say('errors', JSON.stringify(errs.slice(0, 20)));
  fs.writeFileSync(out + '/log.txt', log.join('\n') + '\n');
  await b.close();
  if (ext.length || probs.length || /^ERR/.test(String(ocr)) || /^ERR/.test(saved)) process.exit(1);
})().catch(e => { console.error(e); fs.writeFileSync(out + '/log.txt', log.join('\n') + '\nFAIL ' + e.stack); process.exit(1); });
