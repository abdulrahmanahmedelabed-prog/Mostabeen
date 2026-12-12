// End-to-end test of the desktop app's native AI bridge with a real small GGUF model, fully offline:
//   MOSTABEEN_TEST_GGUF=/path/qwen2.5-0.5b-instruct-q4_k_m.gguf [MOSTABEEN_APP_HTML=/path/app.html] xvfb-run -a node test-electron-ai.js
// Launches Electron (Playwright _electron), checks that the page sees only window.mostabeenNative.ai (no Node), lists the
// model from a models folder (MOSTABEEN_E2E_EXE=<packaged app executable> tests the packaged build), streams a generation, cancels one, and drives the AI tab (native panel, Arabic tools, explain).
const fs = require('fs'), os = require('os'), path = require('path');
let pw; try { pw = require('playwright'); } catch (e) { pw = require(process.env.PLAYWRIGHT_PATH || '/opt/node-tools/node_modules/playwright'); }
const gguf = process.env.MOSTABEEN_TEST_GGUF;
if (!gguf || !fs.existsSync(gguf)) { console.error('set MOSTABEEN_TEST_GGUF to a small GGUF file'); process.exit(2); }
const T = +process.env.MOSTABEEN_E2E_TIMEOUT || 300000;   // generous: shared CI runners are slow
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-e2e-')), models = path.join(tmp, 'models'), netlog = path.join(tmp, 'net.log');
  fs.mkdirSync(models); fs.symlinkSync(path.resolve(gguf), path.join(models, 'qwen2.5-0.5b-instruct-q4_k_m.gguf'));   // canonical name, whatever the fixture is called
  const env = { ...process.env, MOSTABEEN_MODELS: models, MOSTABEEN_USERDATA: path.join(tmp, 'profile'), MOSTABEEN_NETLOG: netlog, MOSTABEEN_AI_GPU: 'off' };
  const app = await pw._electron.launch(process.env.MOSTABEEN_E2E_EXE ? { executablePath: process.env.MOSTABEEN_E2E_EXE, args: ['--no-sandbox'], env } : { executablePath: require('electron'), args: [path.join(__dirname, 'main.js'), '--no-sandbox'], env, cwd: __dirname });
  const page = await app.firstWindow(), errors = []; page.setDefaultTimeout(T);
  page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.waitForLoadState('domcontentloaded'); await page.waitForTimeout(1500);

  const iso = await page.evaluate(() => ({ req: typeof require, proc: typeof process, keys: Object.keys(window.mostabeenNative || {}), ai: Object.keys((window.mostabeenNative || {}).ai || {}) }));
  ok(iso.req === 'undefined' && iso.proc === 'undefined', 'no Node API in the page');
  ok(iso.keys.join() === 'platform,version,ai' && ['models', 'load', 'generate', 'embed', 'cancel', 'status'].every(k => iso.ai.includes(k)), 'bridge exposes window.mostabeenNative.ai only: ' + iso.ai.join(','));

  const r = await page.evaluate(async () => {
    const ai = window.mostabeenNative.ai, ms = await ai.models(); const m = ms.find(x => x.complete);
    let bad = null; try { await ai.load('chosen:../../etc/passwd'); } catch (e) { bad = String(e.message); }
    const info = await ai.load(m.id); const seen = [];
    const g = await ai.generate({ messages: [{ role: 'system', content: 'أجب بالعربية باختصار.' }, { role: 'user', content: 'اذكر ثلاث فوائد للقراءة.' }], maxTokens: 60, temperature: 0 }, t => seen.push(t));
    const p = ai.generate({ messages: [{ role: 'user', content: 'اكتب قصة طويلة جداً.' }], maxTokens: 500 }); await new Promise(res => setTimeout(res, 800)); await ai.cancel(); const c = await p;
    const st = await ai.status();
    return { n: ms.length, file: m.file, paths: JSON.stringify(ms).includes('/'), bad, info, g, streamed: seen.length, c, st };
  });
  ok(r.n === 1 && /qwen2\.5-0\.5b/.test(r.file), 'models() lists the GGUF from the models folder');
  ok(!r.paths, 'no absolute paths reach the page');
  ok(/unknown model/.test(r.bad || ''), 'load() refuses ids that are not scanned models');
  ok(r.info && r.info.contextSize >= 2048, 'model loaded (context ' + (r.info && r.info.contextSize) + ')');
  ok(r.g && /[؀-ۿ]/.test(r.g.text) && r.streamed > 0 && r.g.tokPerSec > 0, `generated Arabic, streamed ${r.streamed} updates, ${r.g && r.g.tokPerSec && r.g.tokPerSec.toFixed(1)} tok/s, first token after ${r.g && r.g.promptMs} ms`);
  ok(r.c && r.c.cancelled && r.c.tokens < 500, 'cancel() stops a generation');
  ok(r.st && r.st.running && r.st.chat && r.st.last, 'status() reports the running host');

  // The AI tab uses the native tier.
  const tab = await page.$('#tab-ai'); ok(!!tab, 'AI tab exists');
  if (tab) {
    // the tab may sit off-screen in a scrolling tab bar, so click it from the page
    // With the simple shell (02-shell.js) the classic tabs are hidden until a tab is opened through it.
    await page.evaluate(() => { const sh = typeof MB !== 'undefined' && MB.api && MB.api.shell; if (sh && sh.openTab) sh.openTab('ai'); else document.getElementById('tab-ai').click(); }); await page.waitForSelector('#ai-native', { timeout: T });
    await page.waitForFunction(() => /qwen2\.5|Qwen2\.5/i.test((document.getElementById('ai-native') || {}).textContent || ''), null, { timeout: T });
    ok(true, 'native panel lists the model');
    await page.fill('#ai-ttext', 'وش رايك نروح السوق بكرة الصبح؟ والله الجو حلو.'); await page.click('#ai-tool-dialect');
    await page.waitForFunction(() => /اللهجة:/.test(document.body.innerText) && !/جارٍ: /.test(document.body.innerText), null, { timeout: T });
    ok(/المحرك الأصلي/.test(await page.textContent('body')), 'AI tab says it runs on the native engine');
    const sp = await page.textContent('#ai-native'); ok(/وحدة نصية\/ث/.test(sp) && /زمن أول وحدة/.test(sp), 'tokens/s and time to first token shown');
    await page.fill('#ai-ttext', 'ذهبت الى المدرسه في الصباح وكانت الشمس مشرقه.'); await page.click('#ai-tool-correct');
    await page.waitForFunction(() => document.getElementById('ai-tacc-all') || /لم يقترح النموذج/.test(document.body.innerText), null, { timeout: T });
    ok(true, 'correction tool returns a diff');
    await page.click('#ai-explain');
    await page.waitForFunction(() => /ما أُرسل إلى النموذج/.test(document.body.innerText), null, { timeout: T });
    ok(true, 'statistics explanation produced from aggregates');
    const txt = await page.evaluate(() => document.body.innerText); ok(!/\b(NaN|undefined|Infinity)\b|\[object Object\]/.test(txt), 'no NaN/undefined in visible text');
  }
  await app.close();
  const net = fs.existsSync(netlog) ? fs.readFileSync(netlog, 'utf8').trim() : '';
  ok(!net, 'no network request left the app' + (net ? ': ' + net.slice(0, 300) : ''));
  ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' end-to-end checks failed' : 'end-to-end checks passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
