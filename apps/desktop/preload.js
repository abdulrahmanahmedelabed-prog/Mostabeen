// The only bridge between the page and the desktop shell: window.mostabeenNative.ai (local language models).
// Sandboxed preload: no Node API reaches the page; every call is a fixed IPC channel whose arguments the main process re-validates.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map(); let seq = 0;
ipcRenderer.on('ai:token', (e, m) => { const f = m && listeners.get(m.rid); if (f) { try { f(String(m.text || ''), m.n | 0); } catch (err) {} } });
const call = (ch, arg) => ipcRenderer.invoke(ch, arg);
const changed = new Set();
ipcRenderer.on('ai:changed', (e, m) => changed.forEach(f => { try { f({ count: m && m.count | 0 }); } catch (err) {} }));

const ai = Object.freeze({
  // [{id, name, file, kind:'chat'|'embed', bytes, parts, missing, complete, where}]
  models: () => call('ai:models'),
  load: id => call('ai:load', String(id || '')),
  // req: {messages:[{role,content}], maxTokens, temperature}; onToken(textSoFar, tokens) streams the draft.
  generate(req, onToken){
    const rid = ++seq; if (typeof onToken === 'function') listeners.set(rid, onToken);
    const r = req || {};
    return call('ai:generate', { rid, messages: r.messages, maxTokens: r.maxTokens, temperature: r.temperature }).finally(() => listeners.delete(rid));
  },
  embed: texts => call('ai:embed', Array.isArray(texts) ? texts.map(String) : [String(texts)]),
  cancel: () => call('ai:cancel'),
  status: () => call('ai:status'),
  chooseFolder: () => call('ai:chooseFolder'),
  folders: () => call('ai:folders'),
  // cb({count}) after the user picks a models folder from the menu; returns an unsubscribe function.
  onChange(cb){ if (typeof cb !== 'function') return () => {}; changed.add(cb); return () => changed.delete(cb); }
});
contextBridge.exposeInMainWorld('mostabeenNative', Object.freeze({ platform: 'desktop', version: 1, ai }));
