// Finds GGUF language models on disk for the desktop app's native AI tier (no network, no Electron imports: unit-testable).
// A model is either one .gguf file or a llama.cpp split set "<name>-00001-of-0000N.gguf" … (all parts must be present).
const fs = require('fs'), path = require('path');

const SPLIT = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;
const EMBED = /(e5|bge|gte|embed|minilm|nomic|arctic)/i;

// Folders searched, in order. opts: { chosen, env, portableDir, exeDir, appDir, userData }
function searchDirs(o = {}){
  const out = [], add = (d, why) => { if (d && !out.some(x => path.resolve(x.dir) === path.resolve(d))) out.push({ dir: d, why }); };
  add(o.chosen, 'chosen');
  if (o.env) String(o.env).split(path.delimiter).forEach(d => add(d, 'env'));
  if (o.portableDir) add(path.join(o.portableDir, 'ai-models'), 'exe');
  if (o.exeDir) add(path.join(o.exeDir, 'ai-models'), 'exe');
  if (o.appDir) add(path.join(o.appDir, 'ai-models'), 'app');
  if (o.userData) add(path.join(o.userData, 'ai-models'), 'profile');
  return out;
}

function listGguf(dir, depth = 4){
  const out = [];
  const walk = (d, k) => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of es) { if (e.name.startsWith('.')) continue; const p = path.join(d, e.name);
      if (e.isDirectory()) { if (k > 0) walk(p, k - 1); }
      else if (/\.gguf$/i.test(e.name) && !/\.part$|\.tmp$/i.test(e.name)) { try { out.push({ path: p, bytes: fs.statSync(p).size }); } catch (er) {} } } };
  walk(dir, depth); return out;
}

// Groups files into models. Split sets with a missing part are reported with complete:false and are not loadable.
function groupModels(files, root){
  const sets = new Map(), single = [];
  for (const f of files) { const m = path.basename(f.path).match(SPLIT);
    if (m) { const k = path.join(path.dirname(f.path), m[1]).toLowerCase(); if (!sets.has(k)) sets.set(k, { base: m[1], dir: path.dirname(f.path), count: +m[3], parts: [] }); sets.get(k).parts.push({ ...f, no: +m[2] }); }
    else single.push(f); }
  const rel = p => root ? path.relative(root, p).split(path.sep).join('/') : path.basename(p);
  const out = single.map(f => ({ file: path.basename(f.path), path: f.path, rel: rel(f.path), parts: 1, missing: 0, bytes: f.bytes, complete: f.bytes > 0 }));
  for (const s of sets.values()) { s.parts.sort((a, b) => a.no - b.no); const first = s.parts.find(p => p.no === 1), have = new Set(s.parts.map(p => p.no));
    const missing = Array.from({ length: s.count }, (_, i) => i + 1).filter(i => !have.has(i)).length;
    out.push({ file: s.base + '.gguf', path: first ? first.path : s.parts[0].path, rel: rel(first ? first.path : s.parts[0].path), parts: s.count, missing, bytes: s.parts.reduce((a, p) => a + p.bytes, 0), complete: !!first && missing === 0 }); }
  out.forEach(m => { m.kind = EMBED.test(m.file) ? 'embed' : 'chat'; m.name = m.file.replace(/\.gguf$/i, ''); });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// All models in all folders. Ids are opaque strings handed to the page; load(id) only accepts ids from this list.
function scan(dirs){
  const models = [], seen = new Set();
  for (const d of dirs) {
    let ok = false; try { ok = fs.statSync(d.dir).isDirectory(); } catch (e) {}
    d.exists = ok; if (!ok) continue;
    for (const m of groupModels(listGguf(d.dir), d.dir)) { const key = path.resolve(m.path); if (seen.has(key)) continue; seen.add(key);
      models.push({ ...m, id: d.why + ':' + m.rel, where: d.why, folder: d.dir }); }
  }
  return models;
}
// What the page is allowed to see: no absolute paths except the folder chosen by the user.
const publicModel = m => ({ id: m.id, name: m.name, file: m.file, kind: m.kind, bytes: m.bytes, parts: m.parts, missing: m.missing, complete: m.complete, where: m.where });

function readSettings(file){ try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; } }
function writeSettings(file, s){ try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s, null, 1)); return true; } catch (e) { return false; } }

// Sanitises a generate request coming from the page.
function cleanRequest(r){
  r = r && typeof r === 'object' ? r : {};
  const msgs = (Array.isArray(r.messages) ? r.messages : []).slice(-40).map(m => ({ role: ['system', 'user', 'assistant'].includes(m && m.role) ? m.role : 'user', content: String(m && m.content != null ? m.content : '').slice(0, 200000) })).filter(m => m.content);
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') throw new Error('the last message must come from the user');
  const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
  return { messages: msgs, maxTokens: Math.round(num(r.maxTokens, 1, 8192, 512)), temperature: num(r.temperature, 0, 2, 0) };
}

module.exports = { searchDirs, listGguf, groupModels, scan, publicModel, readSettings, writeSettings, cleanRequest, SPLIT };
