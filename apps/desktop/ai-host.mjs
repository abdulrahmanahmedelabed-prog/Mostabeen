// Native AI host: runs GGUF language models with node-llama-cpp (llama.cpp) in a separate process
// (Electron utilityProcess in the app; a plain child_process.fork in tests). It never touches the network:
// prebuilt llama.cpp binaries only (build: 'never'), models read from paths the main process vetted.
// Protocol: request {id, op, args} -> reply {id, ok, result | error}; streaming {type:'token', rid, text, n}.
import { performance } from 'node:perf_hooks';

const port = process.parentPort || null;
const send = m => { if (port) port.postMessage(m); else if (process.send) process.send(m); };
const S = { llama: null, gpuError: '', chat: null, embed: null, abort: null, last: null, loading: null };

async function lib(){ return import('node-llama-cpp'); }
async function llama(){
  if (S.llama) return S.llama;
  const { getLlama } = await lib();
  const want = process.env.MOSTABEEN_AI_GPU === 'off' ? false : 'auto';
  try { S.llama = await getLlama({ build: 'never', gpu: want, logLevel: 'error', progressLogs: false, skipDownload: true }); }
  catch (e) { S.gpuError = String(e && e.message || e); S.llama = await getLlama({ build: 'never', gpu: false, logLevel: 'error', progressLogs: false, skipDownload: true }); }
  return S.llama;
}
async function devices(){ const l = await llama(); let names = []; try { names = await l.getGpuDeviceNames(); } catch (e) {} const os = await import('node:os'); return { gpu: l.gpu || false, gpuNames: names, cpuCores: l.cpuMathCores || null, totalMem: os.totalmem(), freeMem: os.freemem() }; }

// One core is left free: llama.cpp's worker threads spin, and competing with any other busy process (the page, an
// antivirus scan) on all cores slowed generation ~50x in our tests (0.4 vs 24 tokens/s). MOSTABEEN_AI_THREADS overrides.
function threads(l){ const env = +process.env.MOSTABEEN_AI_THREADS; if (env > 0) return env; const c = l.cpuMathCores || 4; return c > 2 ? c - 1 : c; }
async function unload(slot){ const s = S[slot]; S[slot] = null; if (!s) return; try { s.session && s.session.dispose({ disposeSequence: true }); } catch (e) {} try { await (s.ctx && s.ctx.dispose()); } catch (e) {} try { await s.model.dispose(); } catch (e) {} }
async function load({ path, kind, name, contextSize }){
  const slot = kind === 'embed' ? 'embed' : 'chat';
  if (S[slot] && S[slot].path === path) return info(slot);
  await unload(slot);
  const l = await llama(), t0 = performance.now();
  const model = await l.loadModel({ modelPath: path, gpuLayers: l.gpu ? 'auto' : 0 });
  const train = model.trainContextSize || 4096, max = Math.min(train, contextSize || 8192);
  const ctx = slot === 'embed' ? await model.createEmbeddingContext({ contextSize: Math.min(train, 512) }) : await model.createContext({ contextSize: { min: Math.min(2048, max), max }, threads: threads(l) });
  S[slot] = { path, name: name || path.split(/[\\/]/).pop(), model, ctx, loadMs: performance.now() - t0, gpuLayers: model.gpuLayers, ctxSize: ctx.contextSize || null };
  return info(slot);
}
function info(slot){ const s = S[slot]; return s ? { name: s.name, loadMs: Math.round(s.loadMs), gpuLayers: s.gpuLayers || 0, contextSize: s.ctxSize, trainContextSize: s.model.trainContextSize, sizeBytes: s.model.size || null } : null; }

// OpenAI-style messages -> node-llama-cpp chat history + final prompt.
export function toHistory(messages){
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n'), rest = messages.filter(m => m.role !== 'system');
  const last = rest[rest.length - 1], hist = sys ? [{ type: 'system', text: sys }] : [];
  for (const m of rest.slice(0, -1)) hist.push(m.role === 'assistant' ? { type: 'model', response: [m.content] } : { type: 'user', text: m.content });
  return { history: hist, prompt: last ? last.content : '' };
}

async function generate({ rid, messages, maxTokens, temperature }){
  if (!S.chat) throw Object.assign(new Error('no model loaded'), { code: 'NO_MODEL' });
  const { LlamaChatSession } = await lib();
  // One sequence and session stay alive between calls: llama.cpp keeps the KV cache and only evaluates the part of the
  // prompt that differs from the previous call, so repeated questions over the same document start much faster.
  if (!S.chat.session) { const seq = S.chat.ctx.getSequence(); S.chat.session = new LlamaChatSession({ contextSequence: seq, autoDisposeSequence: false }); }
  const session = S.chat.session;
  const { history, prompt } = toHistory(messages);
  session.setChatHistory(history);
  const ac = new AbortController(); S.abort = ac;
  let n = 0, text = '', first = 0, lastSend = 0; const t0 = performance.now();
  try {
    let out;
    try { out = await session.prompt(prompt, { maxTokens, temperature, signal: ac.signal, stopOnAbortSignal: true,
      onTextChunk: c => { if (!first) first = performance.now(); text += c; const now = performance.now(); if (now - lastSend > 100) { lastSend = now; send({ type: 'token', rid, text, n }); } },
      onToken: t => { n += t.length; } }); }
    catch (e) { if (!ac.signal.aborted) throw e; out = text; }   // cancelled before the first token
    const end = performance.now(), genMs = first ? end - first : 0;
    try { n = Math.max(n, S.chat.model.tokenize(out).length); } catch (e) {}
    const r = { text: out, tokens: n, ms: Math.round(end - t0), promptMs: Math.round((first || end) - t0), tokPerSec: genMs > 0 && n > 1 ? (n - 1) / (genMs / 1000) : null, cancelled: ac.signal.aborted };
    send({ type: 'token', rid, text: out, n });
    if (!r.cancelled || r.tokens > 1) S.last = { tokens: r.tokens, tokPerSec: r.tokPerSec, promptMs: r.promptMs, at: Date.now() };
    return r;
  } finally { S.abort = null; if (ac.signal.aborted && S.chat && S.chat.session) { try { S.chat.session.dispose({ disposeSequence: true }); } catch (e) {} S.chat.session = null; } }
}
async function embed({ texts }){
  if (!S.embed) throw Object.assign(new Error('no embedding model loaded'), { code: 'NO_MODEL' });
  const out = []; for (const t of texts) { const e = await S.embed.ctx.getEmbeddingFor(String(t).slice(0, 4000)); out.push(Array.from(e.vector)); } return out;
}
async function status(){ return { ...(await devices()), gpuError: S.gpuError, chat: info('chat'), embed: info('embed'), last: S.last, busy: !!S.abort }; }

const OPS = { load, generate, embed, status, devices,
  async cancel(){ if (S.abort) S.abort.abort(); return true; },
  async unload({ kind }){ await unload(kind === 'embed' ? 'embed' : 'chat'); return true; } };
let chain = Promise.resolve();
async function onMessage(m){
  if (!m || !OPS[m.op]) return;
  const run = async () => { try { send({ id: m.id, ok: true, result: await OPS[m.op](m.args || {}) }); } catch (e) { send({ id: m.id, ok: false, error: String(e && e.message || e), code: e && e.code }); } };
  if (m.op === 'cancel' || m.op === 'status') return run();   // never queued behind a running generation
  chain = chain.then(run);
}
if (port) port.on('message', e => onMessage(e.data));
else if (process.send) process.on('message', onMessage);
send({ type: 'up' });
