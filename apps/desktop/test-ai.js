// Tests for the desktop native AI tier: model discovery, request validation, and (when a GGUF is given) a real local run
// of the AI host process. Usage: node test-ai.js [path/to/small-model.gguf]   (or MOSTABEEN_TEST_GGUF=...)
const fs = require('fs'), os = require('os'), path = require('path'), { fork } = require('child_process');
const M = require('./ai-models');
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.error('FAIL', m); } };

// ---- discovery ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-ai-'));
const put = (p, n) => { fs.mkdirSync(path.dirname(path.join(tmp, p)), { recursive: true }); fs.writeFileSync(path.join(tmp, p), Buffer.alloc(n, 1)); };
put('a/qwen2.5-7b-instruct-q4_k_m-00001-of-00003.gguf', 30); put('a/qwen2.5-7b-instruct-q4_k_m-00002-of-00003.gguf', 20); put('a/qwen2.5-7b-instruct-q4_k_m-00003-of-00003.gguf', 10);
put('b/small-00001-of-00002.gguf', 5); put('Qwen3-4B-Instruct-2507-Q4_K_M.gguf', 7); put('emb/multilingual-e5-small-q8_0.gguf', 3); put('x.gguf.tmp', 3); put('.hidden/z.gguf', 3);
const ms = M.scan(M.searchDirs({ chosen: tmp, userData: path.join(tmp, 'none') }));
const by = n => ms.find(m => m.name === n);
ok(ms.length === 4, 'four models found: ' + ms.map(m => m.name));
ok(by('qwen2.5-7b-instruct-q4_k_m').complete && by('qwen2.5-7b-instruct-q4_k_m').bytes === 60 && by('qwen2.5-7b-instruct-q4_k_m').parts === 3, 'split set grouped');
ok(/00001-of-00003/.test(by('qwen2.5-7b-instruct-q4_k_m').path), 'split set loads from part 1');
ok(!by('small').complete && by('small').missing === 1, 'incomplete split set flagged');
ok(by('multilingual-e5-small-q8_0').kind === 'embed' && by('Qwen3-4B-Instruct-2507-Q4_K_M').kind === 'chat', 'kinds');
ok(!JSON.stringify(ms.map(M.publicModel)).includes(tmp), 'public model info carries no absolute paths');
const dirs = M.searchDirs({ chosen: '/x', env: '/y', portableDir: '/p', exeDir: '/e', userData: '/u' });
ok(dirs.map(d => d.why).join() === 'chosen,env,exe,exe,profile', 'search order');
// settings
const sf = path.join(tmp, 's', 'settings.json'); ok(M.writeSettings(sf, { modelsDir: tmp }) && M.readSettings(sf).modelsDir === tmp, 'settings round trip'); ok(JSON.stringify(M.readSettings(path.join(tmp, 'nope'))) === '{}', 'missing settings');
// request validation
const r = M.cleanRequest({ messages: [{ role: 'system', content: 's' }, { role: 'hacker', content: 'u' }], maxTokens: 1e9, temperature: -3 });
ok(r.messages[1].role === 'user' && r.maxTokens === 8192 && r.temperature === 0, 'request clamped');
let threw = false; try { M.cleanRequest({ messages: [{ role: 'assistant', content: 'x' }] }); } catch (e) { threw = true; } ok(threw, 'last message must be the user');
// preload exposes nothing but the ai object
const pre = fs.readFileSync(path.join(__dirname, 'preload.js'), 'utf8');
ok((pre.match(/exposeInMainWorld/g) || []).length === 1 && !/require\((?!'electron')/.test(pre), 'preload exposes one object and needs only electron');

// ---- real local run of the AI host (optional: needs a GGUF file) ----
const gguf = process.argv[2] || process.env.MOSTABEEN_TEST_GGUF;
async function live(){
  const p = fork(path.join(__dirname, 'ai-host.mjs'), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, MOSTABEEN_AI_GPU: 'off' } });
  const calls = new Map(); let seq = 0, toks = 0;
  const up = new Promise(res => p.on('message', m => { if (m.type === 'up') return res(); if (m.type === 'token') { toks++; return; } const c = calls.get(m.id); if (c) { calls.delete(m.id); m.ok ? c.ok(m.result) : c.no(new Error(m.error)); } }));
  const call = (op, args) => new Promise((ok2, no) => { const id = ++seq; calls.set(id, { ok: ok2, no }); p.send({ id, op, args }); });
  await up;
  const ld = await call('load', { path: gguf, kind: 'chat' }); ok(ld && ld.contextSize >= 2048, 'model loaded with a context');
  const g = await call('generate', { rid: 1, messages: [{ role: 'system', content: 'أجب بكلمة واحدة.' }, { role: 'user', content: 'ما عاصمة مصر؟' }], maxTokens: 16, temperature: 0 });
  console.log('answer:', JSON.stringify(g.text), g.tokens, 'tokens', g.tokPerSec && g.tokPerSec.toFixed(1), 'tok/s');
  ok(/القاهرة/.test(g.text), 'Arabic answer is correct'); ok(toks > 0, 'tokens streamed');
  const g2 = await call('generate', { rid: 3, messages: [{ role: 'user', content: 'اكتب جملتين عن النيل.' }], maxTokens: 40, temperature: 0 });
  console.log('speed:', g2.tokens, 'tokens,', g2.tokPerSec && g2.tokPerSec.toFixed(1), 'tok/s, prompt', g2.promptMs, 'ms'); ok(g2.tokPerSec > 0 && g2.tokens > 5, 'speed measured');
  const c = call('generate', { rid: 2, messages: [{ role: 'user', content: 'اكتب مقالاً طويلاً جداً عن تاريخ العلوم.' }], maxTokens: 400, temperature: 0 });
  setTimeout(() => call('cancel', {}), 700); const cr = await c; ok(cr.cancelled && cr.tokens < 400, 'cancel stops generation (' + cr.tokens + ' tokens)');
  const st = await call('status', {}); ok(st.chat && st.last && st.last.tokens > 0, 'status reports the loaded model and last speed');
  p.kill();
}
(async () => {
  if (gguf) await live().catch(e => { fails++; console.error('FAIL live', e); });
  else console.log('(no GGUF given: skipped the live run)');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' desktop AI tests failed' : 'desktop AI tests passed'); process.exitCode = fails ? 1 : 0;
})();
