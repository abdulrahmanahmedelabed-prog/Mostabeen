// Native bridge (src/modules/05-native.js): file-name cleaning, byte conversion, Android save + share, back-button routing.
const { ok, done } = require('./helpers');
const N = require('../src/modules/05-native.js');
(async () => {
  ok('safe name keeps Arabic', N.safeName('تقرير مستبين.docx') === 'تقرير مستبين.docx');
  ok('safe name strips paths', N.safeName('../../a/b:c.csv') === 'a-b-c.csv');
  ok('safe name adds txt', N.safeName('x.exe') === 'x.exe.txt');
  ok('safe name empty', N.safeName('') === 'mostabeen-file.txt');
  ok('bytes from string utf8', (await N.toBytes('ب')).length === 2);
  ok('bytes from ArrayBuffer', (await N.toBytes(new Uint8Array([1, 2, 3]).buffer)).length === 3);
  ok('bytes from Blob', (await N.toBytes(new Blob([new Uint8Array(5)]))).length === 5);
  ok('bytes from view', (await N.toBytes(new DataView(new ArrayBuffer(4)))).length === 4);
  const big = new Uint8Array(100000).map((_, i) => i * 7);
  ok('base64 matches Buffer', N.b64(big) === Buffer.from(big).toString('base64'));
  // back button
  ok('back from corpus file', N.backTarget({ corpusBack: true, history: ['a', 'b'] }) === 'corpus');
  ok('back from doc sub-view', N.backTarget({ docBack: true, history: [] }) === 'doc');
  const r = N.backTarget({ history: ['sum', 'rel', 'rel'], tabs: ['sum', 'rel'] });
  ok('back to previous tab', r.tab === 'sum' && r.keep === 1);
  ok('previous tab must still exist', N.backTarget({ history: ['gone', 'rel'], tabs: ['rel'] }) === 'exit');
  ok('exit at start', N.backTarget({ history: [] }) === 'exit');
  // Android save with mocked Capacitor plugins
  const calls = [], toasts = [];
  global.toast = m => toasts.push(m);
  global.window = { Capacitor: { getPlatform: () => 'android', Plugins: {
    Filesystem: { writeFile: async o => { calls.push(['write', o]); if (o.directory === 'DOCUMENTS' && global.failDocs) throw new Error('denied'); return { uri: 'file:///x/' + o.path }; } },
    Share: { share: async o => { calls.push(['share', o]); } } } } };
  await N.nativeSave('تقرير.html', '<p>مرحبا</p>');
  ok('writes to Documents/Mostabeen', calls[0][0] === 'write' && calls[0][1].directory === 'DOCUMENTS' && calls[0][1].path === 'Mostabeen/تقرير.html' && calls[0][1].recursive);
  ok('base64 payload', Buffer.from(calls[0][1].data, 'base64').toString() === '<p>مرحبا</p>');
  ok('opens share sheet with the file', calls[1][0] === 'share' && calls[1][1].files[0] === 'file:///x/Mostabeen/تقرير.html');
  ok('Arabic toast', /حُفظ/.test(toasts[0]) && /المستندات/.test(toasts[0]));
  calls.length = 0; toasts.length = 0; global.failDocs = true;
  await N.nativeSave('a.xlsx', new Blob([new Uint8Array([80, 75])]));
  ok('falls back to app storage', calls[1][1].directory === 'CACHE' && /ذاكرة التطبيق/.test(toasts[0]));

  // ===== on-device AI model install (zip parsing, streaming, CRC, split parts, policy) =====
  const JSZip = require('jszip');
  ok('crc32 reference (python zlib.crc32 = 1728193227)', N.crc32(new Uint8Array([...Array(20)].flatMap(() => [...Array(256).keys()]))) === 1728193227);
  ok('crc32 "123456789"', N.crc32(new TextEncoder().encode('123456789')) === 0xcbf43926);
  ok('model key strips prefix', N.modelKey('pack/ai-models/Xenova/m/onnx/a.onnx') === 'Xenova/m/onnx/a.onnx');
  ok('model key refuses traversal', N.modelKey('ai-models/../../x/y/z') === null && N.modelKey('ai-models/a/./b/c') === null);
  ok('model key refuses folders and strays', N.modelKey('ai-models/Xenova/m/') === null && N.modelKey('other/readme.txt') === null && N.modelKey('ai-models/index.js') === 'index.js');
  ok('policy 4 GB -> no LLM', N.mobilePolicy(4).llm === false && /أقل من 6/.test(N.mobilePolicy(4).reason));
  ok('policy 8 GB -> LLM', N.mobilePolicy(8).llm === true);
  ok('policy unknown -> off unless override', N.mobilePolicy(undefined).llm === false && N.mobilePolicy(undefined, true).llm === true && N.mobilePolicy(2, true).llm === true);
  ok('parts ordered numerically', N.orderParts([{ name: 'p.zip.010' }, { name: 'p.zip.009' }, { name: 'p.zip.008' }]).map(f => f.name).join() === 'p.zip.008,p.zip.009,p.zip.010');
  let threw = ''; try { N.orderParts([{ name: 'p.zip.001' }, { name: 'p.zip.003' }]); } catch (e) { threw = e.ar; } ok('missing part detected', /مفقود/.test(threw));
  threw = ''; try { N.orderParts([{ name: 'p.zip' }, { name: 'p.z01' }]); } catch (e) { threw = e.ar; } ok('.z01 spans refused', /z01/.test(threw));
  // in-memory Filesystem mock with the Capacitor API surface used
  const mkFs = () => { const st = new Map(); return { st,
    async writeFile(o){ st.set(o.path, o.encoding ? Buffer.from(o.data) : Buffer.from(o.data, 'base64')); return { uri: 'file:///data/' + o.path }; },
    async appendFile(o){ if (!st.has(o.path)) throw new Error('no file'); st.set(o.path, Buffer.concat([st.get(o.path), Buffer.from(o.data, 'base64')])); },
    async readFile(o){ if (!st.has(o.path)) throw new Error('missing'); return { data: st.get(o.path).toString('utf8') }; },
    async deleteFile(o){ st.delete(o.path); }, async getUri(o){ return { uri: 'file:///data/' + o.path }; } }; };
  const bigm = new Uint8Array(9 * 1024 * 1024 + 123); for (let i = 0; i < bigm.length; i++) bigm[i] = (i * 2654435761 >>> 24) & 255;
  const z = new JSZip(); z.file('ai-models/Xenova/m/onnx/model_quantized.onnx', bigm, { compression: 'STORE' });
  z.file('ai-models/Xenova/m/config.json', JSON.stringify({ a: 'ب'.repeat(5000) }), { compression: 'DEFLATE' });
  z.file('ai-models/onnx-community/gemma-3-1b-it-ONNX/onnx/model_int8.onnx', new Uint8Array(1000), { compression: 'STORE' });
  z.file('ai-models/../evil.txt', 'x'); z.file('readme.txt', 'x');
  const zb = await z.generateAsync({ type: 'uint8array' });
  const fs1 = mkFs(), prog = [];
  const man = await N.installPack([new File([zb], 'mostabeen-ai-mobile.zip')], fs1, { skip: k => k.startsWith('onnx-community/gemma'), freeBytes: 1e9, onProgress: (d, t) => prog.push([d, t]) });
  ok('stored 9 MB file streamed intact (3 chunks)', Buffer.compare(fs1.st.get('ai-models/Xenova/m/onnx/model_quantized.onnx'), Buffer.from(bigm)) === 0 && prog.length >= 3);
  ok('deflated json inflated', JSON.parse(fs1.st.get('ai-models/Xenova/m/config.json').toString()).a.length === 5000);
  ok('LLM skipped by policy, strays ignored', man.skipped.length === 1 && !fs1.st.has('ai-models/onnx-community/gemma-3-1b-it-ONNX/onnx/model_int8.onnx') && Object.keys(man.files).length === 2 && ![...fs1.st.keys()].some(k => /evil|readme/.test(k)));
  ok('progress reaches total', prog[prog.length - 1][0] === prog[prog.length - 1][1]);
  ok('manifest written last and readable', (await N.readManifest(fs1)).files['Xenova/m/config.json'] > 5000);
  // byte-split parts give the same result
  const cut = [0, 1000, 4 * 1024 * 1024, zb.length - 30, zb.length], parts = cut.slice(1).map((e, i) => new File([zb.slice(cut[i], e)], 'pack.zip.00' + (i + 1))).reverse();
  const fs2 = mkFs(); await N.installPack(parts, fs2, {});
  ok('split parts (picked out of order) install identically', Buffer.compare(fs2.st.get('ai-models/Xenova/m/onnx/model_quantized.onnx'), Buffer.from(bigm)) === 0 && fs2.st.has('ai-models/onnx-community/gemma-3-1b-it-ONNX/onnx/model_int8.onnx'));
  threw = ''; try { await N.installPack(parts.slice(1), mkFs(), {}); } catch (e) { threw = e.ar || e.message; } ok('missing first part refused', /مفقود|ناقص|ZIP/.test(threw));
  threw = ''; try { await N.installPack([new File([zb], 'a.zip')], mkFs(), { freeBytes: 1e6 }); } catch (e) { threw = e.ar; } ok('free-space check refuses', /المساحة الحرة/.test(threw));
  const bad = zb.slice(); const at = Buffer.from(bad).indexOf(Buffer.from(bigm.subarray(0, 64))); bad[at + 5000] ^= 0xff;
  threw = ''; try { await N.installPack([new File([bad], 'a.zip')], mkFs(), {}); } catch (e) { threw = e.ar; } ok('corrupted byte caught by CRC-32', /CRC/.test(threw));
  threw = ''; let n = 0; try { await N.installPack([new File([zb], 'a.zip')], mkFs(), { cancelled: () => ++n > 2 }); } catch (e) { threw = e.ar; } ok('cancel stops install', /أُلغي/.test(threw));
  threw = ''; const nz = new JSZip(); nz.file('x.txt', 'a'); try { await N.installPack([new File([await nz.generateAsync({ type: 'uint8array' })], 'x.zip')], mkFs(), {}); } catch (e) { threw = e.ar; } ok('zip without models refused', /ai-models/.test(threw));
  // zip64 archive made by Info-ZIP `zip -fz` (zip64 end record + zip64 extra fields), deflated
  const z64 = Buffer.from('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', 'base64'), fs3 = mkFs();
  const ents = await N.zipEntries(async (a, b) => new Uint8Array(z64.subarray(a, b)), z64.length);
  ok('zip64 directory parsed', ents.length >= 2 && ents.some(e => e.name === 'ai-models/Xenova/m/onnx/model_quantized.onnx' && e.usize === 5120));
  await N.installPack([new File([z64], 'z64.zip')], fs3, {});
  ok('zip64 entries extracted with CRC (python zlib reference 1728193227)', N.crc32(fs3.st.get('ai-models/Xenova/m/onnx/model_quantized.onnx')) === 1728193227 && N.crc32(fs3.st.get('ai-models/Xenova/m/config.json')) === 1460382954);
  // serving installed files to the AI layer
  const fetched = []; const get = N.fileProvider(fs1, u => 'https://localhost/_capacitor_file_' + u.slice(7), async u => { fetched.push(u); return { ok: true, blob: async () => new Blob([fs1.st.get(u.replace('https://localhost/_capacitor_file_/data/', ''))]) }; });
  const blob = await get('Xenova/m/config.json');
  ok('provider reads through the WebView file server', blob.size === fs1.st.get('ai-models/Xenova/m/config.json').length && fetched[0] === 'https://localhost/_capacitor_file_/data/ai-models/Xenova/m/config.json');
  let used = null; const r1 = await N.attachModels(man, get, { useFileProvider: (k, g) => { used = [k, g]; } });
  ok('uses useFileProvider when the AI layer has it', r1.mode === 'provider' && used[0].length === 2);
  let folder = null; const r2 = await N.attachModels(man, get, { useFolder: l => { folder = l; return l.length; } });
  ok('falls back to useFolder with relPath', r2.mode === 'folder' && folder.every(f => /^ai-models\/Xenova\/m\//.test(f.relPath)));

  // ===== update check =====
  const relJson = { html_url: 'https://github.com/x/y/releases/tag/latest-apps', body: '# t\n<!-- mostabeen-android-build: 57 -->', assets: [{ name: 'Mostabeen.apk', browser_download_url: 'https://github.com/x/y/releases/download/latest-apps/Mostabeen.apk' }, { name: 'a.exe', browser_download_url: 'https://github.com/a.exe' }] };
  const rel = N.parseRelease(relJson);
  ok('release parsed', rel.build === 57 && rel.version === '1.0.57' && /Mostabeen\.apk$/.test(rel.apk));
  ok('release without marker -> null', N.parseRelease({ body: 'x' }) === null && N.parseRelease(null) === null);
  ok('non-github link refused', N.parseRelease({ body: 'mostabeen-android-build: 3', html_url: 'https://evil.example/', assets: [{ name: 'a.apk', browser_download_url: 'https://evil.example/a.apk' }] }).apk === null);
  ok('newer / same / unknown', N.updateState('56', rel) === 'newer' && N.updateState(57, rel) === 'same' && N.updateState(58, rel) === 'same' && N.updateState(undefined, rel) === 'unknown');
  let asked = null; const u = await N.checkUpdate({ getInfo: async () => ({ version: '1.0.50', build: '50' }) }, async (url) => { asked = url; return { ok: true, json: async () => relJson }; });
  ok('checkUpdate compares with installed build', u.state === 'newer' && u.installed.build === '50' && /api\.github\.com\/repos\/.+\/releases\/tags\/latest-apps$/.test(asked));
  threw = ''; try { await N.checkUpdate(null, async () => ({ ok: false, status: 403 })); } catch (e) { threw = e.ar; } ok('http error reported in Arabic', /403/.test(threw));
  done();
})();
