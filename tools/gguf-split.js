// Re-splits GGUF model files into llama.cpp's native split format (the same layout as `llama-gguf-split --split`),
// so every part stays under GitHub's 2 GiB release-asset limit and llama.cpp / node-llama-cpp load the parts directly.
//   node tools/gguf-split.js <in.gguf | in-00001-of-0000N.gguf ...> --out <prefix> [--max-bytes 1900000000]
// Output: <prefix>-00001-of-0000K.gguf ... Part 1 carries all metadata plus split.no/split.count/split.tensors.count;
// later parts carry only the split keys and their tensors. Tensor data is copied byte for byte (no requantisation).
// Pure Node, no dependencies, so CI does not need a llama.cpp build.
const fs = require('fs'), path = require('path');

const MAGIC = 0x46554747, DEFAULT_ALIGN = 32;
// ggml type id -> [block size, bytes per block]
const GGML = { 0: [1, 4], 1: [1, 2], 2: [32, 18], 3: [32, 20], 6: [32, 22], 7: [32, 24], 8: [32, 34], 9: [32, 36], 10: [256, 84], 11: [256, 110], 12: [256, 144], 13: [256, 176], 14: [256, 210], 15: [256, 292],
  16: [256, 66], 17: [256, 74], 18: [256, 98], 19: [256, 50], 20: [32, 18], 21: [256, 110], 22: [256, 82], 23: [256, 136], 24: [1, 1], 25: [1, 2], 26: [1, 4], 27: [1, 8], 28: [1, 8], 29: [256, 56], 30: [1, 2], 34: [256, 54], 35: [256, 66], 39: [32, 17] };
const SCALAR = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const pad = (x, a) => Math.ceil(x / a) * a;
const nbytes = (type, dims) => { const t = GGML[type]; if (!t) return null; const n = dims.reduce((a, b) => a * b, 1); return (n / t[0]) * t[1]; };

// Parses the header of a GGUF buffer (which must contain at least the whole header). Throws RangeError if it is too short.
function parseHeader(buf){
  let o = 0;
  const u32 = () => { const v = buf.readUInt32LE(o); o += 4; return v; };
  const u64 = () => { const v = Number(buf.readBigUInt64LE(o)); o += 8; return v; };
  const str = () => { const n = u64(); if (o + n > buf.length) throw new RangeError('short'); const s = buf.toString('utf8', o, o + n); o += n; return s; };
  const skipVal = t => { if (t === 8) { const n = u64(); o += n; } else if (t === 9) { const it = u32(), n = u64(); if (it === 8 || it === 9) for (let i = 0; i < n; i++) skipVal(it); else o += SCALAR[it] * n; } else if (SCALAR[t]) o += SCALAR[t]; else throw new Error('bad gguf value type ' + t); if (o > buf.length) throw new RangeError('short'); };
  const readVal = t => { const p = o; skipVal(t); const b = buf.subarray(p, o);
    switch (t) { case 0: return b.readUInt8(0); case 1: return b.readInt8(0); case 2: return b.readUInt16LE(0); case 3: return b.readInt16LE(0); case 4: return b.readUInt32LE(0); case 5: return b.readInt32LE(0);
      case 6: return b.readFloatLE(0); case 7: return !!b[0]; case 8: return b.toString('utf8', 8); case 10: return Number(b.readBigUInt64LE(0)); case 11: return Number(b.readBigInt64LE(0)); case 12: return b.readDoubleLE(0); default: return undefined; } };
  if (buf.length < 24) throw new RangeError('short');
  if (u32() !== MAGIC) throw new Error('not a GGUF file');
  const version = u32(); if (version < 2) throw new Error('GGUF v' + version + ' is not supported');
  const nT = u64(), nKV = u64(), kv = [];
  for (let i = 0; i < nKV; i++) { const s = o, key = str(), type = u32(), value = readVal(type); kv.push({ key, type, value, raw: buf.subarray(s, o) }); }
  const tensors = [];
  for (let i = 0; i < nT; i++) { const name = str(), nd = u32(), dims = []; for (let d = 0; d < nd; d++) dims.push(u64()); const type = u32(), offset = u64(); tensors.push({ name, dims, type, offset }); }
  const a = kv.find(x => x.key === 'general.alignment'), align = a ? a.value : DEFAULT_ALIGN;
  return { version, kv, tensors, align, dataStart: pad(o, align), headerEnd: o };
}
function readHeader(file){
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
  try { for (let n = 1 << 24; ; n *= 2) { const len = Math.min(n, size), buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, 0);
    try { const h = parseHeader(buf); return { ...h, size, file }; } catch (e) { if (!(e instanceof RangeError) || len >= size) throw e; } } }
  finally { fs.closeSync(fd); }
}
// Tensor byte sizes (padded) for one file: from the ggml type table, else from the distance to the next tensor.
function withSizes(h){
  const ord = [...h.tensors].sort((a, b) => a.offset - b.offset);
  ord.forEach((t, i) => { const nb = nbytes(t.type, t.dims), next = i + 1 < ord.length ? ord[i + 1].offset : h.size - h.dataStart;
    t.size = nb != null ? nb : next - t.offset; t.padded = pad(t.size, h.align); t.src = h.file; t.abs = h.dataStart + t.offset;
    if (t.abs + t.size > h.size) throw new Error(`tensor ${t.name} runs past the end of ${h.file}`); });
  return ord;
}
// Encoders for the few values we write ourselves.
const encStr = s => { const b = Buffer.from(s, 'utf8'), l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(b.length)); return Buffer.concat([l, b]); };
const encKV = (key, type, v) => { const t = Buffer.alloc(4); t.writeUInt32LE(type); let b;
  if (type === 2) { b = Buffer.alloc(2); b.writeUInt16LE(v); } else if (type === 5) { b = Buffer.alloc(4); b.writeInt32LE(v); } else if (type === 4) { b = Buffer.alloc(4); b.writeUInt32LE(v); } else throw new Error('type');
  return Buffer.concat([encStr(key), t, b]); };
function encTensor(t, off){ const parts = [encStr(t.name)], n = Buffer.alloc(4); n.writeUInt32LE(t.dims.length); parts.push(n);
  t.dims.forEach(d => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(d)); parts.push(b); });
  const ty = Buffer.alloc(4); ty.writeUInt32LE(t.type); const of = Buffer.alloc(8); of.writeBigUInt64LE(BigInt(off)); parts.push(ty, of); return Buffer.concat(parts); }

// Plans the parts: consecutive tensors until a part would exceed maxBytes (header included). Pure; exported for tests.
function plan(tensors, maxBytes, headerFirst){
  const parts = []; let cur = [], size = headerFirst;
  for (const t of tensors) { const add = t.padded + 64 + t.name.length + 8 * t.dims.length;
    if (cur.length && size + add > maxBytes) { parts.push(cur); cur = []; size = 4096; }
    if (add > maxBytes) throw new Error(`tensor ${t.name} alone is larger than the part limit`);
    cur.push(t); size += add; }
  if (cur.length) parts.push(cur); return parts;
}
const partName = (prefix, i, n) => `${prefix}-${String(i).padStart(5, '0')}-of-${String(n).padStart(5, '0')}.gguf`;

function split(inputs, prefix, maxBytes = 1.9e9){
  inputs = [...inputs].sort();
  const heads = inputs.map(readHeader), first = heads[0], align = first.align;
  const keep = first.kv.filter(k => !k.key.startsWith('split.'));
  const tensors = heads.flatMap(withSizes);
  const nTotal = tensors.length, expect = heads.reduce((a, h) => a + h.tensors.length, 0); if (nTotal !== expect) throw new Error('tensor count mismatch');
  const kvBytes = keep.reduce((a, k) => a + k.raw.length, 0), parts = plan(tensors, maxBytes, 64 + kvBytes);
  const out = [], buf = Buffer.alloc(16 << 20);
  parts.forEach((ts, i) => {
    const file = partName(prefix, i + 1, parts.length);
    const splitKV = [encKV('split.no', 2, i), encKV('split.count', 2, parts.length), encKV('split.tensors.count', 5, nTotal)];
    if (i > 0 && align !== DEFAULT_ALIGN) splitKV.push(encKV('general.alignment', 4, align));
    const kvs = i === 0 ? [...splitKV, ...keep.map(k => k.raw)] : splitKV;
    let off = 0; const infos = ts.map(t => { const b = encTensor(t, off); off += t.padded; return b; });
    const h = Buffer.alloc(24); h.writeUInt32LE(MAGIC, 0); h.writeUInt32LE(3, 4); h.writeBigUInt64LE(BigInt(ts.length), 8); h.writeBigUInt64LE(BigInt(kvs.length), 16);
    let head = Buffer.concat([h, ...kvs, ...infos]); head = Buffer.concat([head, Buffer.alloc(pad(head.length, align) - head.length)]);
    const fd = fs.openSync(file + '.tmp', 'w'); let pos = 0;
    try {
      fs.writeSync(fd, head, 0, head.length, pos); pos += head.length;
      const fds = new Map();
      for (const t of ts) {
        if (!fds.has(t.src)) fds.set(t.src, fs.openSync(t.src, 'r')); const src = fds.get(t.src);
        for (let done = 0; done < t.size;) { const n = Math.min(buf.length, t.size - done), r = fs.readSync(src, buf, 0, n, t.abs + done); if (r !== n) throw new Error('short read in ' + t.src); fs.writeSync(fd, buf, 0, n, pos); pos += n; done += n; }
        const z = t.padded - t.size; if (z) { fs.writeSync(fd, Buffer.alloc(z), 0, z, pos); pos += z; }
      }
      fds.forEach(x => fs.closeSync(x));
    } finally { fs.closeSync(fd); }
    fs.renameSync(file + '.tmp', file); out.push({ file, bytes: pos, tensors: ts.length });
  });
  return out;
}

if (require.main === module) {
  const a = process.argv.slice(2), oi = a.indexOf('--out'), mi = a.indexOf('--max-bytes');
  const prefix = oi >= 0 ? a[oi + 1] : null, max = mi >= 0 ? +a[mi + 1] : 1.9e9;
  const ins = a.filter((x, i) => !x.startsWith('--') && i !== oi + 1 && (mi < 0 || i !== mi + 1));
  if (!prefix || !ins.length) { console.error('usage: node tools/gguf-split.js <in.gguf ...> --out <prefix> [--max-bytes N]'); process.exit(2); }
  fs.mkdirSync(path.dirname(path.resolve(prefix)), { recursive: true });
  for (const p of split(ins, prefix, max)) console.log(p.file, (p.bytes / 1e9).toFixed(3), 'GB', p.tensors, 'tensors');
}
module.exports = { parseHeader, readHeader, withSizes, plan, split, partName, nbytes, encKV, encStr, encTensor, MAGIC };
