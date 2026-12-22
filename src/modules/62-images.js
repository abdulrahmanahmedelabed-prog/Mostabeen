// الصور: offline image analysis (metadata EXIF/TIFF/GPS/PNG text, sharpness, exposure, colour, noise, dominant colours,
// perceptual hash, JPEG error-level analysis) and offline OCR with Tesseract for images and scanned PDFs.
// Pure metric functions work on raw RGBA arrays {data,width,height} and are exported for Node tests.
(function(){
  /* ================= pure functions (exported for tests) ================= */
  const lumaOf = img => { const n = img.width * img.height, d = img.data, Y = new Float64Array(n); for (let i = 0; i < n; i++) Y[i] = .299 * d[4*i] + .587 * d[4*i+1] + .114 * d[4*i+2]; return Y; };
  const meanSd = a => { let m = 0; for (let i = 0; i < a.length; i++) m += a[i]; m /= a.length || 1; let v = 0; for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2; return { m, sd: Math.sqrt(v / (a.length || 1)) }; };
  // numpy-style percentile (linear interpolation) of an array
  function pctl(arr, p){ const s = Float64Array.from(arr).sort(); if (!s.length) return 0; const h = (s.length - 1) * p / 100, lo = Math.floor(h); return s[lo] + (h - lo) * ((s[Math.min(lo + 1, s.length - 1)]) - s[lo]); }

  // Variance of the 4-neighbour Laplacian of luma over interior pixels (Pech-Pacheco et al. 2000). Higher = sharper.
  function laplacianVar(img, Y){ Y = Y || lumaOf(img); const w = img.width, h = img.height; if (w < 3 || h < 3) return null; let s = 0, s2 = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++){ const i = y * w + x, l = Y[i-1] + Y[i+1] + Y[i-w] + Y[i+w] - 4 * Y[i]; s += l; s2 += l * l; n++; }
    const m = s / n; return s2 / n - m * m; }
  // Immerkær (1996) fast noise sigma estimate on luma.
  function noiseSigma(img, Y){ Y = Y || lumaOf(img); const w = img.width, h = img.height; if (w < 3 || h < 3) return null; let s = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++){ const i = y * w + x;
      s += Math.abs(Y[i-w-1] - 2*Y[i-w] + Y[i-w+1] - 2*Y[i-1] + 4*Y[i] - 2*Y[i+1] + Y[i+w-1] - 2*Y[i+w] + Y[i+w+1]); }
    return s * Math.sqrt(Math.PI / 2) / (6 * (w - 2) * (h - 2)); }
  // Hasler & Süsstrunk (2003) colourfulness.
  function colorfulness(img){ const n = img.width * img.height, d = img.data, rg = new Float64Array(n), yb = new Float64Array(n);
    for (let i = 0; i < n; i++){ const R = d[4*i], G = d[4*i+1], B = d[4*i+2]; rg[i] = R - G; yb[i] = .5 * (R + G) - B; }
    const a = meanSd(rg), b = meanSd(yb); return Math.hypot(a.sd, b.sd) + .3 * Math.hypot(a.m, b.m); }
  function metrics(img){ const Y = lumaOf(img), ms = meanSd(Y); let hi = 0, lo = 0; for (let i = 0; i < Y.length; i++){ if (Y[i] >= 250) hi++; if (Y[i] <= 5) lo++; }
    return { sharpness: laplacianVar(img, Y), brightness: ms.m, contrast: ms.sd, highlights: hi / Y.length, shadows: lo / Y.length, colorfulness: colorfulness(img), noise: noiseSigma(img, Y) }; }

  // Seeded k-means (k-means++ init with mulberry32) on up to 4000 sampled pixels. Returns [{rgb:[r,g,b], hex, share}] by share.
  function dominantColors(img, k = 5, seed = 12345){ const d = img.data, n = img.width * img.height, step = Math.max(1, Math.floor(n / 4000)), P = [];
    for (let i = 0; i < n; i += step) if (d[4*i+3] > 16) P.push([d[4*i], d[4*i+1], d[4*i+2]]);
    if (!P.length) return []; let a = seed >>> 0; const u = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const d2 = (p, c) => (p[0]-c[0])**2 + (p[1]-c[1])**2 + (p[2]-c[2])**2, C = [P[Math.floor(u() * P.length)].slice()];
    while (C.length < Math.min(k, P.length)){ const ds = P.map(p => Math.min(...C.map(c => d2(p, c)))), tot = ds.reduce((x, y) => x + y, 0); if (!tot) break; let r = u() * tot, j = 0; while (r > ds[j] && j < P.length - 1){ r -= ds[j]; j++; } C.push(P[j].slice()); }
    const lab = new Int32Array(P.length);
    for (let it = 0; it < 25; it++){ let moved = 0; P.forEach((p, i) => { let b = 0, bd = Infinity; C.forEach((c, j) => { const x = d2(p, c); if (x < bd){ bd = x; b = j; } }); if (lab[i] !== b){ lab[i] = b; moved++; } });
      const S = C.map(() => [0, 0, 0, 0]); P.forEach((p, i) => { const s = S[lab[i]]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++; }); S.forEach((s, j) => { if (s[3]) C[j] = [s[0]/s[3], s[1]/s[3], s[2]/s[3]]; }); if (!moved && it) break; }
    const cnt = C.map(() => 0); lab.forEach(l => cnt[l]++);
    return C.map((c, j) => { const rgb = c.map(Math.round); return { rgb, hex: '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join(''), share: cnt[j] / P.length }; }).filter(x => x.share > 0).sort((x, y) => y.share - x.share); }

  // Perceptual hash: luma box-resized to 32×32, orthonormal 2-D DCT-II, low 8×8 block (DC included) compared with its median. 16 hex digits.
  function boxResizeLuma(img, N = 32){ const Y = lumaOf(img), w = img.width, h = img.height, s = new Float64Array(N*N), c = new Float64Array(N*N);
    for (let y = 0; y < h; y++){ const ty = Math.floor(y * N / h); for (let x = 0; x < w; x++){ const k = ty * N + Math.floor(x * N / w); s[k] += Y[y*w+x]; c[k]++; } }
    for (let i = 0; i < N*N; i++) s[i] = c[i] ? s[i] / c[i] : 0; return s; }
  function dct8of32(s){ const N = 32, out = [], cos = []; for (let k = 0; k < 8; k++){ cos.push([]); for (let n = 0; n < N; n++) cos[k].push(Math.cos(Math.PI * (2*n + 1) * k / (2*N)) * Math.sqrt((k ? 2 : 1) / N)); }
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++){ let t = 0; for (let y = 0; y < N; y++){ let r = 0; for (let x = 0; x < N; x++) r += s[y*N+x] * cos[v][x]; t += r * cos[u][y]; } out.push(t); } return out; }
  function phash(img){ if (!img.width || !img.height) return null; const D = dct8of32(boxResizeLuma(img)), med = pctl(D, 50); let hex = '';
    for (let i = 0; i < 64; i += 4){ let v = 0; for (let j = 0; j < 4; j++) v = v * 2 + (D[i+j] > med ? 1 : 0); hex += v.toString(16); } return hex; }
  function hamming(a, b){ if (!a || !b || a.length !== b.length) return null; let d = 0; for (let i = 0; i < a.length; i++){ let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x){ d += x & 1; x >>= 1; } } return d; }

  // Error level analysis: per-pixel max-channel |original − re-encoded|; 16-px block means; score = p99(block) / (median(block) + 0.5).
  // Threshold calibrated on Pillow fixtures (untouched ≤ 1.0, spliced ≥ 3.5); real photos with hard edges reach higher, so it is weak evidence.
  const ELA_T = 3;
  function elaStats(o, r, B = 16){ const w = o.width, h = o.height, n = w * h, d = new Float64Array(n); let s = 0;
    for (let i = 0; i < n; i++){ const v = Math.max(Math.abs(o.data[4*i] - r.data[4*i]), Math.abs(o.data[4*i+1] - r.data[4*i+1]), Math.abs(o.data[4*i+2] - r.data[4*i+2])); d[i] = v; s += v; }
    const bw = Math.floor(w / B), bh = Math.floor(h / B), bm = new Float64Array(Math.max(0, bw * bh));
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++){ let t = 0; for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) t += d[(by*B+y)*w + bx*B+x]; bm[by*bw+bx] = t / (B*B); }
    const score = bm.length ? pctl(bm, 99) / (pctl(bm, 50) + .5) : null;
    return { mean: s / n, p99: pctl(d, 99), score, suspicious: score != null && score > ELA_T, blocks: bm, bw, bh }; }

  /* ---------- metadata: EXIF/TIFF/GPS, PNG text chunks, XMP ---------- */
  const TAGS = { 0x010F: 'Make', 0x0110: 'Model', 0x0131: 'Software', 0x0132: 'DateTime', 0x0112: 'Orientation', 0x013B: 'Artist', 0x8298: 'Copyright', 0x010E: 'ImageDescription',
    0x9003: 'DateTimeOriginal', 0x9004: 'DateTimeDigitized', 0x829A: 'ExposureTime', 0x829D: 'FNumber', 0x8827: 'ISO', 0x920A: 'FocalLength', 0xA002: 'PixelXDimension', 0xA003: 'PixelYDimension', 0xA434: 'LensModel', 0xA430: 'CameraOwnerName', 0xA431: 'BodySerialNumber',
    0x011A: 'XResolution', 0x011B: 'YResolution', 0x0128: 'ResolutionUnit', 0x0100: 'ImageWidth', 0x0101: 'ImageLength' };
  const GPST = { 1: 'GPSLatitudeRef', 2: 'GPSLatitude', 3: 'GPSLongitudeRef', 4: 'GPSLongitude', 6: 'GPSAltitude', 29: 'GPSDateStamp' };
  const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8 };
  // Parses a TIFF structure (bytes starting at "II*\0" / "MM\0*"). Returns {tags, gps} or null.
  function parseTiff(b, off = 0){ const len = b.length; if (off + 8 > len) return null; const le = b[off] === 0x49 && b[off+1] === 0x49; if (!le && !(b[off] === 0x4D && b[off+1] === 0x4D)) return null;
    const u16 = p => le ? b[p] | b[p+1] << 8 : b[p] << 8 | b[p+1], u32 = p => (le ? (b[p] | b[p+1] << 8 | b[p+2] << 16 | b[p+3] << 24) : (b[p] << 24 | b[p+1] << 16 | b[p+2] << 8 | b[p+3])) >>> 0, s32 = p => u32(p) | 0;
    if (u16(off + 2) !== 42) return null; const tags = {}, seen = new Set();
    function val(type, cnt, p){ const sz = (SIZES[type] || 1) * cnt, at = sz > 4 ? off + u32(p) : p; if (at + sz > len || cnt > 1e5) return undefined; const out = [];
      if (type === 2){ let s = ''; for (let i = 0; i < cnt && b[at+i]; i++) s += String.fromCharCode(b[at+i]); try { s = decodeURIComponent(escape(s)); } catch (_) {} return s.trim(); }
      for (let i = 0; i < Math.min(cnt, 64); i++){ const q = at + i * (SIZES[type] || 1);
        out.push(type === 3 ? u16(q) : type === 4 ? u32(q) : type === 9 ? s32(q) : type === 5 ? (u32(q+4) ? u32(q) / u32(q+4) : 0) : type === 10 ? (s32(q+4) ? s32(q) / s32(q+4) : 0) : b[q]); }
      return type === 7 ? (cnt > 64 ? '[' + cnt + ' bytes]' : out) : out.length === 1 ? out[0] : out; }
    function ifd(p, names, sub){ if (!p || seen.has(p) || off + p + 2 > len) return; seen.add(p); const at = off + p, n = u16(at); if (n > 1000) return;
      for (let i = 0; i < n; i++){ const e = at + 2 + i * 12; if (e + 12 > len) break; const tag = u16(e), type = u16(e+2), cnt = u32(e+4);
        if (sub && (tag === 0x8769 || tag === 0x8825)){ ifd(u32(e+8), tag === 0x8825 ? GPST : TAGS, false); continue; }
        const nm = names[tag]; if (nm){ const v = val(type, cnt, e + 8); if (v !== undefined && v !== '') tags[nm] = v; } } }
    ifd(u32(off + 4), TAGS, true);
    let gps = null; const dms = v => Array.isArray(v) ? v[0] + (v[1] || 0) / 60 + (v[2] || 0) / 3600 : typeof v === 'number' ? v : null;
    if (tags.GPSLatitude != null && tags.GPSLongitude != null){ let lat = dms(tags.GPSLatitude), lon = dms(tags.GPSLongitude);
      if (/S/i.test(tags.GPSLatitudeRef || '')) lat = -lat; if (/W/i.test(tags.GPSLongitudeRef || '')) lon = -lon;
      if (isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) gps = { lat, lon }; }
    return { tags, gps }; }
  const str = (b, p, n) => { let s = ''; for (let i = 0; i < n && p + i < b.length; i++) s += String.fromCharCode(b[p+i]); return s; };
  function xmpInfo(s){ const o = {}, g = (re) => { const m = s.match(re); return m ? m[1].trim() : null; };
    o.CreatorTool = g(/CreatorTool(?:="|>)([^"<]+)/); const hist = s.match(/stEvt:softwareAgent(?:="|>)([^"<]+)/g); if (hist) o.History = [...new Set(hist.map(h => h.replace(/^.*?(?:="|>)/, '')))].join('، ');
    Object.keys(o).forEach(k => o[k] == null && delete o[k]); return o; }
  function sniff(b){ if (b[0] === 0xFF && b[1] === 0xD8) return 'jpeg'; if (b[0] === 0x89 && str(b, 1, 3) === 'PNG') return 'png'; if (str(b, 0, 3) === 'GIF') return 'gif';
    if (str(b, 0, 4) === 'RIFF' && str(b, 8, 4) === 'WEBP') return 'webp'; if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 42) || (b[0] === 0x4D && b[1] === 0x4D && b[3] === 42)) return 'tiff'; if (str(b, 0, 2) === 'BM') return 'bmp';
    if (str(b, 4, 8) === 'ftypheic' || str(b, 4, 8) === 'ftypheix' || str(b, 4, 8) === 'ftypmif1') return 'heic'; if (/<svg[\s>]/i.test(str(b, 0, 600))) return 'svg'; return 'unknown'; }
  // Reads metadata from JPEG (APP1 Exif + XMP), PNG (tEXt, iTXt, eXIf, zTXt noted), TIFF headers. Returns {format, exif:{}, gps, text:{}, xmp:{}, notes:[]}.
  function readMeta(b){ const out = { format: sniff(b), exif: {}, gps: null, text: {}, xmp: {}, notes: [] }, take = t => { if (t){ Object.assign(out.exif, t.tags); if (t.gps) out.gps = t.gps; } };
    if (out.format === 'jpeg'){ let p = 2; while (p + 4 < b.length){ if (b[p] !== 0xFF){ p++; continue; } const m = b[p+1]; if (m === 0xD9 || m === 0xDA) break; if (m === 0xD8 || (m >= 0xD0 && m <= 0xD7) || m === 0x01 || m === 0xFF){ p += m === 0xFF ? 1 : 2; continue; }
        const L = b[p+2] << 8 | b[p+3]; if (m === 0xE1){ if (str(b, p+4, 6) === 'Exif\0\0') take(parseTiff(b, p + 10)); else if (str(b, p+4, 28) === 'http://ns.adobe.com/xap/1.0/') Object.assign(out.xmp, xmpInfo(str(b, p + 33, L - 31))); }
        if (m === 0xED && str(b, p+4, 13) === 'Photoshop 3.0') out.notes.push('مقطع Photoshop (IPTC) موجود');
        if (m === 0xC0 || m === 0xC1 || m === 0xC2){ out.height = b[p+5] << 8 | b[p+6]; out.width = b[p+7] << 8 | b[p+8]; out.progressive = m === 0xC2; }
        p += 2 + L; } }
    else if (out.format === 'png'){ let p = 8; while (p + 12 <= b.length){ const L = (b[p] << 24 | b[p+1] << 16 | b[p+2] << 8 | b[p+3]) >>> 0, t = str(b, p+4, 4), d = p + 8; if (d + L > b.length) break;
        if (t === 'IHDR'){ out.width = (b[d] << 24 | b[d+1] << 16 | b[d+2] << 8 | b[d+3]) >>> 0; out.height = (b[d+4] << 24 | b[d+5] << 16 | b[d+6] << 8 | b[d+7]) >>> 0; out.bitDepth = b[d+8]; }
        else if (t === 'tEXt'){ const z = b.indexOf(0, d); if (z > d && z < d + L) out.text[str(b, d, z - d)] = latin1(b.subarray(z + 1, d + L)); }
        else if (t === 'iTXt'){ const z = b.indexOf(0, d); if (z > d && z < d + L){ const key = str(b, d, z - d), comp = b[z+1]; let q = b.indexOf(0, z + 3); q = b.indexOf(0, q + 1);
            if (comp) out.notes.push('نص مضغوط في المقطع ' + key + ' لم يُفك'); else { const v = utf8(b.subarray(q + 1, d + L)); if (key === 'XML:com.adobe.xmp') Object.assign(out.xmp, xmpInfo(v)); else out.text[key] = v; } } }
        else if (t === 'zTXt'){ const z = b.indexOf(0, d); out.notes.push('نص مضغوط (zTXt) «' + str(b, d, Math.max(0, z - d)) + '» لم يُفك'); }
        else if (t === 'eXIf') take(parseTiff(b, d));
        else if (t === 'IEND') break; p = d + L + 4; } }
    else if (out.format === 'tiff') take(parseTiff(b, 0));
    else if (out.format === 'webp'){ let p = 12; while (p + 8 <= b.length){ const t = str(b, p, 4), L = b[p+4] | b[p+5] << 8 | b[p+6] << 16 | b[p+7] << 24; if (t === 'EXIF') take(parseTiff(b, str(b, p+8, 4) === 'Exif' ? p + 14 : p + 8)); if (t === 'XMP ') Object.assign(out.xmp, xmpInfo(str(b, p + 8, L))); p += 8 + L + (L & 1); if (L < 0) break; } }
    return out; }
  function latin1(a){ let s = ''; for (const c of a) s += String.fromCharCode(c); return s; }
  function utf8(a){ try { return new TextDecoder('utf-8').decode(a); } catch (_) { return latin1(a); } }

  const EDITORS = /photoshop|lightroom|gimp|affinity|pixelmator|snapseed|picsart|facetune|canva|paint\.net|corel|capture one|luminar|fotor|meitu|photopea|krita|darktable|rawtherapee|faceapp|remini|midjourney|dall|stable diffusion|firefly/i;
  // Rule-based issues for an ImageInfo-like object. Thresholds: sharpness calibrated on fixtures (see tests): sharp text/photo > 300,
  // Gaussian σ≈2 blur < 60, σ≈1 ≈ 100–250.
  const T = { blur: 60, soft: 150, darkMean: 50, brightMean: 205, clip: .05, noise: 6, noiseHi: 12, screenMP: .3, printPx: 1800 };
  function issuesFor(info, ctx = {}){ const out = [], add = (t, e, severity, id) => out.push({ id, t, e, severity }), m = info.metrics || {};
    if (info.unreadable || (info.error && !info.metrics)){ add('تعذّرت القراءة', 'لم تُفكّ الصورة فلم تُقَس الجودة؛ لا تُعدّ سليمة. ' + (typeof info.error === 'string' && info.error !== 'read' ? info.error : ''), 5, 'unreadable'); return out; }
    if (info.width && info.height){ const mp = info.width * info.height / 1e6, long = Math.max(info.width, info.height);
      if (mp < T.screenMP) add('دقة منخفضة حتى للشاشة', `${info.width}×${info.height} (${mp.toFixed(2)} ميغابكسل). أقل من 640×480 تقريباً؛ يظهر التحسّن ضعيفاً على الشاشات الحديثة.`, 3, 'lowres-screen');
      else if (long < T.printPx) add('دقة غير كافية للطباعة الجيدة', `الضلع الأطول ${long} بكسل يكفي نحو ${(long / 300 * 2.54).toFixed(1)} سم بكثافة 300 نقطة في البوصة.`, 2, 'lowres-print'); }
    if (m.sharpness != null && !info.flat){ if (m.sharpness < T.blur) add('الصورة ضبابية', `تباين لابلاس ${m.sharpness.toFixed(1)} (أقل من ${T.blur}).`, 3, 'blur'); else if (m.sharpness < T.soft) add('حدّة منخفضة', `تباين لابلاس ${m.sharpness.toFixed(1)} (أقل من ${T.soft}).`, 2, 'soft'); }
    if (m.brightness != null){ if (m.brightness < T.darkMean) add('تعريض ناقص (الصورة معتمة)', `متوسط الإضاءة ${m.brightness.toFixed(0)} من 255؛ ${(100 * m.shadows).toFixed(1)}% من البكسلات سوداء تماماً.`, 2, 'dark');
      else if (m.brightness > T.brightMean && !info.flat) add('تعريض زائد', `متوسط الإضاءة ${m.brightness.toFixed(0)} من 255.`, 2, 'bright');
      if (m.highlights > T.clip && !info.flat) add('مناطق ساطعة محترقة', `${(100 * m.highlights).toFixed(1)}% من البكسلات عند حد البياض فتضيع تفاصيلها.`, 2, 'clip-hi');
      if (m.shadows > T.clip && m.brightness >= T.darkMean && !info.flat) add('ظلال مطموسة', `${(100 * m.shadows).toFixed(1)}% من البكسلات عند حد السواد.`, 1, 'clip-lo'); }
    if (m.noise != null){ if (m.noise > T.noiseHi) add('ضوضاء عالية', `انحراف الضوضاء المقدّر ${m.noise.toFixed(1)} (طريقة Immerkær).`, 3, 'noise'); else if (m.noise > T.noise) add('ضوضاء ملحوظة', `انحراف الضوضاء المقدّر ${m.noise.toFixed(1)}.`, 2, 'noise'); }
    if (info.gps) add('الصورة تحمل موقعاً جغرافياً (بيانات شخصية)', `خط العرض ${info.gps.lat.toFixed(5)}، خط الطول ${info.gps.lon.toFixed(5)}. قد يكشف منزل المصوِّر أو مكانه؛ احذف بيانات الموقع قبل النشر.`, 4, 'gps');
    const sw = [info.exif && info.exif.Software, info.xmp && info.xmp.CreatorTool, info.xmp && info.xmp.History, info.text && info.text.Software].filter(Boolean).join(' · ');
    if (sw && EDITORS.test(sw)) add('مرّت الصورة ببرنامج تحرير', `«${sw}». التحرير ليس تزويراً بالضرورة، لكنه يعني أن الصورة ليست كما التقطتها الكاميرا.`, 2, 'editor');
    const who = [info.exif && info.exif.Artist, info.exif && info.exif.CameraOwnerName, info.exif && info.exif.BodySerialNumber, info.text && (info.text.Author || info.text.Author)].filter(Boolean);
    if (who.length) add('بيانات وصفية تعرّف بأشخاص أو أجهزة', who.join('، '), 2, 'who');
    if (info.ela && info.ela.suspicious) add('تحليل مستوى الخطأ يُظهر منطقة مختلفة', `المؤشر ${info.ela.score.toFixed(2)} (العتبة ${ELA_T}). دليل ضعيف: الحواف الحادة والنصوص وإعادة الحفظ تعطي النتيجة نفسها؛ افحص الخريطة الحرارية بعين خبير.`, 2, 'ela');
    if (info.ocr && ctx.inDoc && !ctx.alt && (info.ocr.words || 0) >= 15) add('صورة مليئة بالنص بلا نص بديل', `استُخرجت ${info.ocr.words} كلمة من الصورة ولا يوجد وصف بديل (alt)، فلا يصل النص إلى قارئات الشاشة ولا إلى البحث.`, 3, 'text-noalt');
    if (info.ocr && info.ocr.pii) add('النص المستخرج من الصورة يحتوي بيانات شخصية', 'رُصد بريد أو رقم هاتف أو هوية بالأنماط المعروفة. اطمسه قبل المشاركة.', 4, 'ocr-pii');
    if (ctx.dupOf) add('صورة مكررة أو شبه مكررة', `تشبه «${ctx.dupOf}» (مسافة البصمة ${ctx.dupDist} من 64).`, 2, 'dup');
    return out.sort((a, b) => b.severity - a.severity); }
  // Groups near-duplicates by pHash Hamming distance ≤ maxD. Returns Map index → {of, dist}.
  function duplicates(list, maxD = 6){ const res = new Map(); for (let i = 0; i < list.length; i++){ if (!list[i].phash) continue; for (let j = 0; j < i; j++){ const d = hamming(list[i].phash, list[j].phash); if (d != null && d <= maxD && !res.has(i)){ res.set(i, { of: j, dist: d }); } } } return res; }
  // Splits OCR page texts into a document object (one block group per page).
  function ocrDoc(pages, base){ const blocks = []; pages.forEach((t, i) => { (t || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(s => s.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).forEach(s => blocks.push({ t: 'p', text: s, page: i + 1 })); });
    return { name: (base && base.name) || 'مستند', kind: 'PDF (نص ضوئي)', blocks, tables: [], pages: pages.length, meta: base && base.meta || null, ocr: true }; }

  /* ---------- OCR preprocessing and layout (pure; gray images are {data:Uint8Array|Uint8ClampedArray,width,height}) ---------- */
  const grayOf = img => { const n = img.width * img.height, d = img.data, g = new Uint8ClampedArray(n); for (let i = 0; i < n; i++) g[i] = .299 * d[4*i] + .587 * d[4*i+1] + .114 * d[4*i+2]; return { data: g, width: img.width, height: img.height }; };
  // Linear stretch so the 1st..99th luma percentiles span 0..255 (fixes washed-out, low-contrast scans).
  function stretch(g){ const h = new Uint32Array(256), d = g.data, n = d.length; for (let i = 0; i < n; i++) h[d[i]]++;
    let lo = 0, hi = 255, c = 0; for (; lo < 255; lo++){ c += h[lo]; if (c > n * .01) break; } c = 0; for (; hi > 0; hi--){ c += h[hi]; if (c > n * .01) break; }
    if (hi - lo < 8) return g; const o = new Uint8ClampedArray(n), k = 255 / (hi - lo); for (let i = 0; i < n; i++) o[i] = (d[i] - lo) * k; return { data: o, width: g.width, height: g.height }; }
  // Otsu (1979) global threshold.
  function otsu(g){ const h = new Float64Array(256), d = g.data, n = d.length; for (let i = 0; i < n; i++) h[d[i]]++;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * h[i]; let sB = 0, wB = 0, best = -1, t = 127;
    for (let i = 0; i < 256; i++){ wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * h[i]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best){ best = v; t = i; } } return t; }
  // Sauvola (2000) adaptive threshold with integral images: T = m * (1 + k (s/R - 1)). Output 0 (ink) / 255 (paper).
  function sauvola(g, win = 25, k = .2, R = 128){ const w = g.width, h = g.height, d = g.data, W = w + 1, I = new Float64Array(W * (h + 1)), I2 = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++){ let r = 0, r2 = 0; for (let x = 0; x < w; x++){ const v = d[y * w + x]; r += v; r2 += v * v; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + r; I2[(y + 1) * W + x + 1] = I2[y * W + x + 1] + r2; } }
    const o = new Uint8ClampedArray(w * h), hw = win >> 1;
    for (let y = 0; y < h; y++){ const y0 = Math.max(0, y - hw), y1 = Math.min(h, y + hw + 1); for (let x = 0; x < w; x++){ const x0 = Math.max(0, x - hw), x1 = Math.min(w, x + hw + 1), a = (x1 - x0) * (y1 - y0);
      const s = I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0], s2 = I2[y1 * W + x1] - I2[y0 * W + x1] - I2[y1 * W + x0] + I2[y0 * W + x0], m = s / a, sd = Math.sqrt(Math.max(0, s2 / a - m * m));
      o[y * w + x] = d[y * w + x] > m * (1 + k * (sd / R - 1)) ? 255 : 0; } }
    return { data: o, width: w, height: h }; }
  // 3x3 median (removes salt-and-pepper noise, keeps stroke edges).
  function median3(g){ const w = g.width, h = g.height, d = g.data, o = new Uint8ClampedArray(d), a = new Array(9);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++){ let k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) a[k++] = d[(y + j) * w + x + i]; a.sort((p, q) => p - q); o[y * w + x] = a[4]; }
    return { data: o, width: w, height: h }; }
  // Median height of text lines from the row-ink profile of a binarised image (px); null when no lines are found.
  function lineHeight(g, t){ const w = g.width, h = g.height, d = g.data, rows = new Float64Array(h); t = t == null ? otsu(g) : t;
    for (let y = 0; y < h; y++){ let c = 0; for (let x = 0; x < w; x++) if (d[y * w + x] <= t) c++; rows[y] = c > w * .5 ? 0 : c; }
    const mx = Math.max(...rows), runs = []; let s = -1; for (let y = 0; y <= h; y++){ const on = y < h && rows[y] > mx * .03; if (on && s < 0) s = y; if (!on && s >= 0){ if (y - s >= 3) runs.push(y - s); s = -1; } }
    if (!runs.length) return null; runs.sort((a, b) => a - b); return runs[runs.length >> 1]; }
  // Skew angle (degrees) maximising the variance of the row-ink projection (Postl 1986), searched in [-max, max].
  function skewAngle(g, max = 6, step = .25){ const w = g.width, h = g.height, d = g.data, t = otsu(g), pts = [];
    const sub = Math.max(1, Math.round(Math.sqrt(w * h / 3e5))); for (let y = 0; y < h; y += sub) for (let x = 0; x < w; x += sub) if (d[y * w + x] <= t) pts.push(x, y);
    if (pts.length < 40) return 0; const cx = w / 2, cy = h / 2, score = a => { const r = a * Math.PI / 180, s = Math.sin(r), c = Math.cos(r), bins = new Map();
      for (let i = 0; i < pts.length; i += 2){ const b = Math.round(((pts[i + 1] - cy) * c - (pts[i] - cx) * s) / sub); bins.set(b, (bins.get(b) || 0) + 1); } let v = 0; bins.forEach(n => v += n * n); return v; };
    let best = 0, bs = score(0); for (let a = -max; a <= max + 1e-9; a += step){ const v = score(a); if (v > bs * 1.0001){ bs = v; best = a; } }
    for (let a = best - step; a <= best + step + 1e-9; a += step / 5){ const v = score(a); if (v > bs){ bs = v; best = a; } } return Math.round(best * 100) / 100; }
  // Reading order rebuilt from Tesseract word boxes: duplicate boxes (same place, IoU > .5) keep the more confident word;
  // words are grouped into visual lines by vertical overlap; a line is cut where the horizontal gap exceeds ~2 text heights
  // (column gutter or table cell); segments are assigned to columns found from the x-projection, columns are read
  // right-to-left for Arabic pages (left-to-right otherwise), lines top-to-bottom; inside a right-to-left line words go
  // right-to-left and runs of Latin/digit words keep their left-to-right order. Repeated lines are dropped.
  const isRTLw = t => /[\u0590-\u08ff\ufb1d-\ufefc]/.test(t);
  function readingOrder(words, rtl = true){ let W = (words || []).filter(w => w && w.bbox && w.text && w.text.trim()).map(w => ({ text: w.text.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim(), x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, c: w.confidence || 0 })).filter(w => w.text);
    if (!W.length) return { text: '', columns: 0 };
    const iou = (a, b) => { const ix = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), iy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); if (ix <= 0 || iy <= 0) return 0; const I = ix * iy; return I / ((a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - I); };
    W.sort((a, b) => b.c - a.c); const keep = []; W.forEach(w => { if (!keep.some(k => iou(k, w) > .5)) keep.push(w); }); W = keep;
    const hs = W.map(w => w.y1 - w.y0).sort((a, b) => a - b), H = hs[hs.length >> 1] || 10;
    // lines by vertical overlap (word centre inside a line band)
    W.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1)); const lines = [];
    W.forEach(w => { const cy = (w.y0 + w.y1) / 2, l = lines.find(l => cy >= l.y0 - .15 * H && cy <= l.y1 + .15 * H && Math.min(l.y1, w.y1) - Math.max(l.y0, w.y0) > .3 * Math.min(l.y1 - l.y0, w.y1 - w.y0));
      if (l){ l.w.push(w); l.y0 = Math.min(l.y0, w.y0); l.y1 = Math.max(l.y1, w.y1); } else lines.push({ y0: w.y0, y1: w.y1, w: [w] }); });
    // segments: cut each line at wide gaps
    const segs = []; lines.forEach(l => { const ws = l.w.sort((a, b) => a.x0 - b.x0); let cur = [ws[0]];
      for (let i = 1; i <= ws.length; i++){ if (i < ws.length && ws[i].x0 - ws[i - 1].x1 <= 2 * H) cur.push(ws[i]); else { segs.push({ x0: Math.min(...cur.map(w => w.x0)), x1: Math.max(...cur.map(w => w.x1)), y0: Math.min(...cur.map(w => w.y0)), y1: Math.max(...cur.map(w => w.y1)), w: cur }); if (i < ws.length) cur = [ws[i]]; } } });
    // columns: gaps in the x-projection of all segments (only if every segment fits inside one column)
    const X0 = Math.min(...segs.map(s => s.x0)), X1 = Math.max(...segs.map(s => s.x1)), cov = new Uint16Array(X1 - X0 + 2); segs.forEach(s => { for (let x = s.x0; x < s.x1; x++) cov[x - X0]++; });
    const cols = []; let st = -1; for (let x = 0; x < cov.length; x++){ if (cov[x] && st < 0) st = x; if (!cov[x] && st >= 0){ let e = x; while (e < cov.length && !cov[e]) e++; if (e - x >= 1.5 * H || e >= cov.length){ cols.push([st + X0, x + X0]); st = -1; } x = e - 1; } }
    if (st >= 0) cols.push([st + X0, cov.length + X0]);
    const colOf = s => Math.max(0, cols.findIndex(([a, b]) => s.x0 >= a - 1 && s.x1 <= b + 1));
    // A table looks like many lines cut into the same number of segments: then read row by row instead of column by column.
    const multiSeg = lines.length > 1 && segs.length >= lines.length * 1.8 && W.length / segs.length < 2.5, useCols = cols.length > 1 && !multiSeg;
    const ordX = (a, b) => rtl ? b.x1 - a.x1 : a.x0 - b.x0, out = [];
    const lineText = ws => { const r = rtl ? [...ws].sort((a, b) => b.x1 - a.x1) : [...ws].sort((a, b) => a.x0 - b.x0); if (!rtl) return r.map(w => w.text).join(' ');
      const res = []; for (let i = 0; i < r.length;){ if (isRTLw(r[i].text)){ res.push(r[i].text); i++; continue; } let j = i; while (j < r.length && !isRTLw(r[j].text)) j++; res.push(...r.slice(i, j).reverse().map(w => w.text)); i = j; } return res.join(' '); };
    if (useCols){ const order = cols.map((_, i) => i).sort((a, b) => rtl ? cols[b][0] - cols[a][0] : cols[a][0] - cols[b][0]);
      order.forEach(k => { segs.filter(s => colOf(s) === k).sort((a, b) => a.y0 - b.y0).forEach(s => out.push(lineText(s.w))); out.push(''); }); }
    else lines.sort((a, b) => a.y0 - b.y0).forEach(l => { const ss = segs.filter(s => s.w[0] && l.w.includes(s.w[0])).sort(ordX); out.push(ss.map(s => lineText(s.w)).join(multiSeg ? ' | ' : ' ')); });
    const res = [], seen = new Set(); out.forEach(t => { if (!t){ if (res.length && res[res.length - 1] !== '') res.push(''); return; } const k = t.replace(/[\s|]+/g, ''); if (k.length > 3 && seen.has(k)) return; seen.add(k); res.push(t); });
    return { text: res.join('\n').trim(), columns: useCols ? cols.length : 1, table: multiSeg }; }
  // Character error rate: Levenshtein distance / reference length, after collapsing whitespace.
  function cer(hyp, ref){ const nz = s => (s || '').replace(/[‎‏‪-‮ـ]/g, '').replace(/\s+/g, ' ').trim(); const a = [...nz(hyp)], b = [...nz(ref)];
    if (!b.length) return a.length ? 1 : 0; let p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++){ const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length] / b.length; }

  const pure = { lumaOf, laplacianVar, noiseSigma, colorfulness, metrics, dominantColors, boxResizeLuma, phash, hamming, elaStats, parseTiff, readMeta, sniff, issuesFor, duplicates, ocrDoc, pctl, ELA_T, T, grayOf, stretch, otsu, sauvola, median3, lineHeight, skewAngle, readingOrder, cer };
  if (typeof module !== 'undefined' && module.exports){ module.exports = pure; return; }

  /* ================= browser ================= */
  const MAXM = 2048, MAXELA = 2048;
  const tick = () => new Promise(z => setTimeout(z, 0));
  const fmtB = n => n == null ? '—' : n < 1024 ? n + ' بايت' : n < 1048576 ? (n / 1024).toFixed(1) + ' ك.ب' : (n / 1048576).toFixed(2) + ' م.ب';
  const MIME = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', tiff: 'image/tiff', heic: 'image/heic' };
  async function decode(blob){ try { return await createImageBitmap(blob); } catch (_) {}
    return await new Promise((ok, no) => { const u = URL.createObjectURL(blob), im = new Image(); im.onload = () => { ok(im); setTimeout(() => URL.revokeObjectURL(u), 0); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error('decode')); }; im.src = u; }); }
  function canvasOf(src, w, h, sx = 0, sy = 0, sw, sh){ const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    if (sw) g.drawImage(src, sx, sy, sw, sh, 0, 0, w, h); else g.drawImage(src, 0, 0, w, h); return c; }
  const imgData = c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { data: d.data, width: d.width, height: d.height }; };
  const toBlob = (c, type, q) => new Promise(ok => c.toBlob(ok, type, q));
  function heat(e){ if (!e.bw || !e.bh) return null; const c = document.createElement('canvas'); c.width = e.bw; c.height = e.bh; const g = c.getContext('2d'), id = g.createImageData(e.bw, e.bh), mx = pctl(e.blocks, 99) || 1;
    e.blocks.forEach((v, i) => { const t = Math.min(1, v / mx); id.data[4*i] = 255 * Math.min(1, 2 * t); id.data[4*i+1] = 255 * Math.max(0, 2 * t - 1); id.data[4*i+2] = 255 * (1 - t) * .5; id.data[4*i+3] = 255; }); g.putImageData(id, 0, 0); return c.toDataURL('image/png'); }

  async function analyze(file, opts = {}){
    const name = opts.name || (file && file.name) || 'صورة';
    let raw; try { raw = await file.arrayBuffer(); } catch (e) { return { name, type: (file && file.type) || 'unknown', format: null, bytes: null, width: null, height: null, metrics: null, colors: [], phash: null, ela: null, ocr: null, thumb: null, unreadable: true,
      error: 'تعذّرت قراءة الملف من الجهاز؛ قد يكون محذوفاً أو محمياً.', issues: issuesFor({ error: 'read', unreadable: true }, opts.ctx) }; }
    const buf = new Uint8Array(raw), meta = readMeta(buf), type = file.type || MIME[meta.format] || 'unknown';
    const info = { name, type, format: meta.format, bytes: buf.length, width: meta.width || null, height: meta.height || null, exif: meta.exif, gps: meta.gps, text: meta.text, xmp: meta.xmp, notes: meta.notes,
      metrics: null, colors: [], phash: null, ela: null, ocr: null, issues: [], thumb: null, error: null };
    let bmp = null; try { bmp = await decode(new Blob([buf], { type: MIME[meta.format] || type })); } catch (_) {}
    if (!bmp){ info.unreadable = true; info.error = meta.format === 'heic' ? 'صيغة HEIC لا يفكّها المتصفح؛ قُرئت البيانات الوصفية فقط إن وُجدت.' : meta.format === 'tiff' ? 'المتصفح لا يعرض TIFF؛ قُرئت البيانات الوصفية فقط.' : 'تعذّر فك الصورة؛ قد تكون تالفة أو بصيغة غير مدعومة.'; info.issues = issuesFor(info, opts.ctx); return info; }
    const W = bmp.width, H = bmp.height; info.width = W; info.height = H;
    info.mp = W * H / 1e6; info.bpp = W && H ? buf.length * 8 / (W * H) : null;
    const s = Math.min(1, MAXM / Math.max(W, H)), mc = canvasOf(bmp, Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))), id = imgData(mc);
    info.analysedAt = [mc.width, mc.height]; await tick();
    const m = metrics(id); info.metrics = m; info.flat = m.contrast < 8;
    info.sharpScaled = s < 1; info.colors = dominantColors(id, 5); info.phash = phash(id);
    const ts = Math.min(1, 240 / Math.max(W, H)); info.thumb = canvasOf(bmp, Math.max(1, Math.round(W * ts)), Math.max(1, Math.round(H * ts))).toDataURL('image/jpeg', .8);
    await tick();
    if (meta.format === 'jpeg') try {
      const cw = Math.min(W, MAXELA), ch = Math.min(H, MAXELA), sx = Math.floor((W - cw) / 2), sy = Math.floor((H - ch) / 2), oc = canvasOf(bmp, cw, ch, sx, sy, cw, ch);
      const rb = await toBlob(oc, 'image/jpeg', .9), rc = canvasOf(await decode(rb), cw, ch), e = elaStats(imgData(oc), imgData(rc));
      info.ela = { score: e.score, mean: e.mean, p99: e.p99, suspicious: e.suspicious, heat: heat(e), crop: cw < W || ch < H }; } catch (_) {}
    if (bmp.close) try { bmp.close(); } catch (_) {}
    if (opts.ocr){ try { info.ocr = await ocrBlob(new Blob([buf], { type: MIME[meta.format] || type })); } catch (e) { info.ocrError = e.message; } }
    info.issues = issuesFor(info, opts.ctx); return info; }

  /* ---------- OCR (Tesseract, offline from vendor/) ---------- */
  const workers = {}, workerPs = {};
  const FILE_MSG = 'ملفات التعرّف الضوئي غير موجودة في مجلد التطبيق (vendor/ocr). نزّل الحزمة الكاملة للعمل دون إنترنت وافتح app.html منها.';
  // Packed OCR files (built by tools/build-ocr-pack.js) are plain scripts, so they load from file:// with no fetch.
  const addScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error('missing ' + src)); }; document.head.appendChild(s); });
  // tesseract.js 5.1.1 cannot initialise from in-memory language objects, so the Blob worker gets a tiny fetch shim
  // that answers the (never-sent) language URL from the embedded bytes. No request leaves the browser.
  const PACK_LANG = 'https://offline.mostabeen.invalid/tessdata';
  // Arabic model: 'int' = tessdata_best integer (default); 'best' = tessdata_best float (vendor/ocr/ara-best.js, optional).
  let araModel = null;
  async function packed(model){ const P = () => window.MB_OCR || {}, araKey = model === 'best' ? 'ara-best' : 'ara';
    for (const k of ['worker', araKey, 'eng']) if (!P()[k]) await addScript(new URL(`vendor/ocr/${k}.js`, location.href).href);
    const shim = `self.__MBL=${JSON.stringify({ ara: P()[araKey], eng: P().eng })};(function(){var f=self.fetch,q=${JSON.stringify(PACK_LANG + '/')};self.fetch=function(u,o){var s=String(u);if(s.indexOf(q)===0){var k=s.slice(q.length).split('.')[0];if(self.__MBL[k]){var b=atob(self.__MBL[k]),a=new Uint8Array(b.length);for(var i=0;i<b.length;i++)a[i]=b.charCodeAt(i);return Promise.resolve(new Response(a));}}return f?f(u,o):Promise.reject(new Error('offline'));};})();\n`;
    return { workerPath: URL.createObjectURL(new Blob([shim, P().worker], { type: 'text/javascript' })) }; }
  // Measured on the 18-image benchmark the float model was not more accurate (mean CER .038 vs .036), so best_int is the default; 'best' is used only if a pack provides it.
  async function pickModel(){ return araModel || (araModel = (window.MB_OCR || {})['ara-best'] ? 'best' : 'int'); }
  async function getWorker(model){ model = model || await pickModel(); if (workers[model]) return workers[model]; if (workerPs[model]) return workerPs[model];
    workerPs[model] = makeWorker(model).then(w => (workers[model] = w));
    return workerPs[model]; }
  function makeWorker(model){
    return (async () => { await MB.lib('tesseract'); const T = window.Tesseract, base = location.href;
      let pk = null; try { pk = await packed(model); } catch (e) { if (location.protocol === 'file:') throw new Error('file'); }
      const opt = { logger: () => {}, errorHandler: () => {} };
      const mk = pk ? T.createWorker(['ara', 'eng'], 1, { ...opt, workerPath: pk.workerPath, workerBlobURL: false, cacheMethod: 'none', langPath: PACK_LANG, gzip: true })
        : T.createWorker(['ara', 'eng'], 1, { ...opt, workerPath: new URL('vendor/tesseract.worker.min.js', base).href, corePath: new URL('vendor/', base).href, langPath: new URL('vendor/tessdata', base).href, gzip: true });
      const w = await Promise.race([mk, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 180000))]);
      return w; })().catch(e => { workerPs[model] = null; throw new Error(e && e.message === 'file' ? FILE_MSG : 'تعذّر تشغيل محرك التعرّف الضوئي من ملفات التطبيق: ' + (e && e.message || e)); }); }
  // A small pool of Tesseract workers (2–4, by CPU count): concurrent ocrBlob calls each get their own worker.
  // The first worker is the shared one; more are created only while calls overlap.
  const POOL = Math.max(2, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1)), pools = {};
  async function acquire(model){ model = model || await pickModel(); const P = pools[model] || (pools[model] = { n: 0, free: [], q: [] });
    if (P.free.length) return [model, P.free.pop()];
    if (P.n === 0){ P.n = 1; try { return [model, await getWorker(model)]; } catch (e) { P.n = 0; throw e; } }
    if (P.n < POOL){ P.n++; try { return [model, await makeWorker(model)]; } catch (e) { P.n--; } }
    return new Promise(r => P.q.push(w => r([model, w]))); }
  function release(model, w){ const P = pools[model], next = P.q.shift(); if (next) next(w); else P.free.push(w); }
  // Ordered map with limited concurrency.
  async function pmap(list, fn, conc){ const out = new Array(list.length); let k = 0;
    await Promise.all(Array.from({ length: Math.max(1, Math.min(conc, list.length)) }, async () => { while (k < list.length){ const i = k++; out[i] = await fn(list[i], i); } })); return out; }
  // Analyses several images, OCR running on the worker pool in parallel. Same result per image as analyze().
  async function analyzeMany(files, opts = {}, onDone){ let done = 0;
    return pmap(files, async f => { let r; try { r = await analyze(f, { name: (f && (f.relPath || f.name)) || 'صورة', ...opts }); } catch (e) { r = { name: (f && f.name) || 'صورة', error: 'تعذّر التحليل', issues: [] }; } if (onDone) onDone(++done, files.length); return r; }, opts.ocr ? POOL : 2); }
  // Canvas preprocessing: grayscale, denoise when noisy, contrast stretch, upscale small text to ~300 dpi line height,
  // deskew, optional binarisation. Returns a canvas plus what was done.
  const MAXPIX = 6e6; // ~A4 at 250 dpi; bounds memory (Sauvola integral images are 16 bytes per pixel)
  async function prepare(blob, o){ const bm = await createImageBitmap(blob), k0 = Math.min(1, Math.sqrt(MAXPIX / (bm.width * bm.height))), c0 = document.createElement('canvas'); c0.width = Math.max(1, Math.round(bm.width * k0)); c0.height = Math.max(1, Math.round(bm.height * k0));
    const x0 = c0.getContext('2d', { willReadFrequently: true }); x0.fillStyle = '#fff'; x0.fillRect(0, 0, c0.width, c0.height); x0.imageSmoothingQuality = 'high'; x0.drawImage(bm, 0, 0, c0.width, c0.height); if (bm.close) bm.close();
    const rgba = x0.getImageData(0, 0, c0.width, c0.height), done = [];
    let g = grayOf(rgba); const sig = noiseSigma(rgba); if (sig != null && sig > 6){ g = median3(g); done.push('إزالة الضجيج'); }
    g = stretch(g); done.push('تطبيع التباين');
    const lh = lineHeight(g), target = 40, sc = Math.max(1, Math.min(4, lh ? target / lh : 1), 1), scale = Math.min(sc, Math.sqrt(MAXPIX / (g.width * g.height)));
    const ang = o.deskew === false ? 0 : skewAngle(g);
    const id = new ImageData(g.width, g.height); for (let i = 0; i < g.data.length; i++){ const v = g.data[i]; id.data[4*i] = id.data[4*i+1] = id.data[4*i+2] = v; id.data[4*i+3] = 255; }
    x0.putImageData(id, 0, 0);
    const r = ang * Math.PI / 180, W = Math.round((g.width * Math.abs(Math.cos(r)) + g.height * Math.abs(Math.sin(r))) * scale), H = Math.round((g.width * Math.abs(Math.sin(r)) + g.height * Math.abs(Math.cos(r))) * scale);
    const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.translate(W / 2, H / 2); x.rotate(-r); x.scale(scale, scale); x.drawImage(c0, -g.width / 2, -g.height / 2); c0.width = c0.height = 0;
    if (scale > 1.05) done.push('تكبير ×' + scale.toFixed(1)); if (Math.abs(ang) >= .25) done.push('تصحيح الميل ' + ang + '°');
    if (o.bin){ const d = x.getImageData(0, 0, W, H), gg = grayOf(d), b = o.bin === 'otsu' ? (() => { const t = otsu(gg); return { data: gg.data.map(v => v > t ? 255 : 0) }; })() : sauvola(gg, Math.max(15, Math.round((lh || 20) * scale * 1.5) | 1));
      for (let i = 0; i < b.data.length; i++){ d.data[4*i] = d.data[4*i+1] = d.data[4*i+2] = b.data[i]; } x.putImageData(d, 0, 0); done.push(o.bin === 'otsu' ? 'تحويل ثنائي (أوتسو)' : 'تحويل ثنائي تكيّفي (ساوفولا)'); }
    return { canvas: c, done, angle: ang, scale, lineHeight: lh }; }
  const wordsOf = d => (d.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => (p.lines || []).flatMap(l => l.words || []))).map(w => ({ text: w.text, bbox: w.bbox, confidence: w.confidence }));
  // opts: {pre:true, layout:true, bin:'auto'|false|'sauvola'|'otsu', psm:'auto'|'3'|'4'|'6', model:'best'|'int'}
  // 'auto' tries the cheap path first and only re-runs (adaptive binarisation, then other segmentation modes) when
  // Tesseract's mean confidence is below 75 or the page looks like a table; the most confident reading wins.
  async function ocrBlob(blob, opts){ const o = { pre: true, layout: true, psm: 'auto', bin: 'auto', ...(opts || {}) }, [mdl, w] = await acquire(o.model);
    try { return await ocrWith(w, blob, o); } finally { release(mdl, w); } }
  async function ocrWith(w, blob, o){
    const tries = [], made = [];
    const run = async (bin, psm) => { let src = blob, prep = null; if (o.pre){ try { prep = await prepare(blob, { ...o, bin }); src = prep.canvas; made.push(prep.canvas); } catch (_) { prep = null; } }
      await w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1' }); const d = (await w.recognize(src, {}, { text: true, blocks: true })).data || {};
      const raw = (d.text || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim(), rtl = ((raw.match(/[\u0600-\u06ff]/g) || []).length) >= ((raw.match(/[A-Za-z]/g) || []).length);
      const lay = o.layout ? readingOrder(wordsOf(d), rtl) : null, t = { d, raw, lay, psm, steps: prep ? prep.done : [], conf: typeof d.confidence === 'number' ? d.confidence : 0 }; tries.push(t); return t; };
    const best = () => tries.reduce((a, b) => (b.conf > a.conf + 2 ? b : a));
    let t = await run(o.bin === 'auto' ? false : o.bin, o.psm === 'auto' ? '3' : o.psm);
    if (o.pre && o.bin === 'auto' && t.conf < 75) t = await run('sauvola', t.psm);
    if (o.psm === 'auto' && (best().conf < 75 || (best().lay && best().lay.table))){ const b0 = best(); await run(b0.steps.some(x => /ساوفولا/.test(x)) ? 'sauvola' : false, '6'); }
    made.forEach(c => { c.width = c.height = 0; });
    const r = best(), d = r.d, text = r.lay && r.lay.text ? r.lay.text : r.raw, words = (text.match(/[\p{L}\p{N}]+/gu) || []).length;
    const ar = (text.match(/[؀-ۿ]/g) || []).length, la = (text.match(/[A-Za-z]/g) || []).length;
    let pii = false; try { pii = typeof textPII === 'function' && textPII(text); } catch (_) {}
    return { text, raw: r.raw, confidence: typeof d.confidence === 'number' ? d.confidence : null, lang: ar && la ? 'ara+eng' : ar ? 'ara' : la ? 'eng' : '', words, pii, scrubbed: typeof scrub === 'function' ? scrub(text) : text,
      steps: r.steps, psm: r.psm, passes: tries.length, columns: r.lay ? r.lay.columns : null, table: !!(r.lay && r.lay.table), model: o.model || araModel }; }
  const aiReady = () => { const ai = MB.api && MB.api.ai; if (!ai || typeof ai.rewrite !== 'function') return false; try { return typeof ai.ready !== 'function' || !!ai.ready('llm'); } catch (_) { return false; } };
  // Optional AI post-correction (when the AI layer is present). Keeps the raw text; the result is labelled as AI-corrected.
  async function aiCorrect(text){ const ai = MB.api && MB.api.ai; if (!ai || typeof ai.rewrite !== 'function' || !text) return null;
    try { const r = await ai.rewrite(text, 'هذا نص مستخرج بالتعرّف الضوئي. صحّح أخطاء الحروف والكلمات الواضحة فقط، دون تغيير المعنى أو الترتيب أو إضافة كلمات أو حذفها.'); const t = typeof r === 'string' ? r : r && (r.text || r.output);
      return t && typeof t === 'string' && t.trim() ? t.trim() : null; } catch (_) { return null; } }

  /* ---------- rendering ---------- */
  const SEV = ['', 'طفيف', 'منخفض', 'متوسط', 'مرتفع', 'حرج'], sevPill = s => `<span class="pill ${s >= 4 ? 'bad' : s >= 3 ? 'warn' : ''}">${s} · ${SEV[s]}</span>`;
  const n = (x, d = 1) => `<span class="num">${f(x, d)}</span>`;
  const issuesHTML = arr => arr.length ? `<ul class="clean">${arr.map(x => `<li>${sevPill(x.severity)} <b>${esc(x.t)}</b><br><span class="small muted">${esc(x.e)}</span></li>`).join('')}</ul>` : '<p class="muted">لم تُرصد مشكلة بالفحوص الآلية.</p>';
  const EXL = { Make: 'الشركة المصنّعة', Model: 'الطراز', Software: 'البرنامج', DateTime: 'تاريخ التعديل', DateTimeOriginal: 'تاريخ الالتقاط', Orientation: 'الاتجاه', Artist: 'المصوِّر', Copyright: 'حقوق النشر', LensModel: 'العدسة', ExposureTime: 'زمن التعريض', FNumber: 'فتحة العدسة', ISO: 'ISO', FocalLength: 'البعد البؤري', ImageDescription: 'الوصف', CameraOwnerName: 'مالك الكاميرا', BodySerialNumber: 'الرقم التسلسلي' };
  function render(info){ if (!info) return ''; const m = info.metrics, ex = info.exif || {};
    const metaRows = Object.entries(EXL).filter(([k]) => ex[k] != null).map(([k, l]) => [l, k === 'ExposureTime' && ex[k] < 1 ? '1/' + Math.round(1 / ex[k]) + ' ث' : Array.isArray(ex[k]) ? ex[k].join(', ') : String(typeof ex[k] === 'number' ? +ex[k].toFixed(3) : ex[k])])
      .concat(Object.entries(info.text || {}).map(([k, v]) => ['نص PNG: ' + k, v])).concat(Object.entries(info.xmp || {}).map(([k, v]) => ['XMP: ' + k, v]));
    const vision = MB.api.vision && MB.api.vision.panel ? (() => { try { return MB.api.vision.panel(info) || ''; } catch (_) { return ''; } })() : '';
    const card = MB.api.score && MB.api.score.image ? (() => { try { return MB.api.score.render(MB.api.score.image(info)); } catch (_) { return ''; } })() : '';
    return `<div class="sheet"><h2>${esc(info.name)}</h2>
      ${info.error ? `<p class="pill warn">${esc(info.error)}</p>` : ''}
      <div class="grid2"><div>${info.thumb ? `<img src="${info.thumb}" alt="${esc('معاينة ' + info.name)}" style="max-width:100%;max-height:240px;border-radius:6px">` : ''}
        ${info.colors && info.colors.length ? `<div class="row" style="gap:4px;margin-top:6px;flex-wrap:wrap">${info.colors.map(c => `<span title="${c.hex}" style="display:inline-block;width:34px;height:20px;border-radius:4px;border:1px solid #8884;background:${c.hex}"></span><span class="small num">${Math.round(100 * c.share)}%</span>`).join('')}</div><p class="muted small">الألوان الغالبة (عنقدة k-means بخمس مجموعات وبذرة ثابتة).</p>` : ''}</div>
      <div class="scroll"><table><tbody>
        <tr><td>الصيغة</td><td>${esc(info.format || info.type)}</td></tr>
        <tr><td>الأبعاد</td><td>${info.width ? `<span class="num">${info.width}×${info.height}</span> · ${n(info.mp || info.width * info.height / 1e6, 2)} ميغابكسل · النسبة ${n(info.width / info.height, 3)}` : '—'}</td></tr>
        <tr><td>حجم الملف</td><td>${fmtB(info.bytes)}${info.bpp != null ? ` · ${n(info.bpp, 2)} بت لكل بكسل` : ''}</td></tr>
        ${m ? `<tr><td>الحدة (تباين لابلاس)</td><td>${n(m.sharpness, 1)}${info.sharpScaled ? ' <span class="muted small">على نسخة مصغّرة إلى 2048 بكسل</span>' : ''}</td></tr>
        <tr><td>الإضاءة / التباين</td><td>${n(m.brightness, 0)} / ${n(m.contrast, 1)} من 255</td></tr>
        <tr><td>محترق / مطموس</td><td>${n(100 * m.highlights, 1)}% / ${n(100 * m.shadows, 1)}%</td></tr>
        <tr><td>غنى الألوان</td><td>${n(m.colorfulness, 1)}</td></tr><tr><td>الضوضاء (σ)</td><td>${n(m.noise, 2)}</td></tr>` : ''}
        <tr><td>البصمة الإدراكية</td><td><code class="num">${esc(info.phash || '—')}</code></td></tr>
        ${info.gps ? `<tr><td>الموقع الجغرافي</td><td><span class="pill bad">بيانات شخصية</span> <span class="num">${f(info.gps.lat, 5)}, ${f(info.gps.lon, 5)}</span></td></tr>` : ''}
        ${metaRows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(String(v).slice(0, 200))}</td></tr>`).join('')}
      </tbody></table></div></div>
      ${info.notes && info.notes.length ? `<p class="small muted">${info.notes.map(esc).join(' · ')}</p>` : ''}
      <h3>المشكلات</h3>${issuesHTML(info.issues || [])}
      ${info.ela ? `<h3>تحليل مستوى الخطأ (ELA)</h3><p>المؤشر ${n(info.ela.score, 2)} · متوسط الفرق ${n(info.ela.mean, 2)} · المئين 99 ${n(info.ela.p99, 0)} · ${info.ela.suspicious ? '<span class="pill warn">منطقة مختلفة تستحق الفحص</span>' : '<span class="pill ok">لا منطقة بارزة</span>'}</p>
        ${info.ela.heat ? `<img src="${info.ela.heat}" alt="خريطة حرارية لفرق إعادة الضغط" style="width:min(100%,360px);image-rendering:pixelated;border-radius:4px">` : ''}
        <p class="muted small">يعيد الضغط بجودة 90 ويقارن كل كتلة 16×16 بالوسيط${info.ela.crop ? '، على مقطع مركزي بالدقة الأصلية' : ''}. دليل ضعيف: النصوص والحواف الحادة وإعادة الحفظ ترفع المؤشر، وغيابه لا يثبت أصالة الصورة.</p>` : ''}
      ${info.ocr ? `<h3>النص المستخرج ضوئياً</h3><p>${n(info.ocr.words, 0)} كلمة · الثقة ${n(info.ocr.confidence, 0)}% ${info.ocr.pii ? '<span class="pill bad">بيانات شخصية</span>' : ''}</p><div class="paper small" dir="auto" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(info.ocr.scrubbed || info.ocr.text) || '<span class="muted">لا نص</span>'}</div>${info.ocr.pii ? '<p class="muted small">طُمست البيانات الشخصية في العرض.</p>' : ''}
        ${(info.ocr.steps || []).length ? `<p class="muted small">المعالجة قبل التعرّف: ${esc(info.ocr.steps.join('، '))}${info.ocr.columns > 1 ? ` · ${n(info.ocr.columns, 0)} أعمدة رُتّبت من اليمين` : ''}${info.ocr.table ? ' · جدول قُرئ صفاً صفاً' : ''}.</p>` : ''}
        ${info.ocr.ai ? `<h4>نص مصحَّح بالذكاء الاصطناعي <span class="pill warn">راجعه قبل الاعتماد</span></h4><div class="paper small" dir="auto" style="white-space:pre-wrap;max-height:220px;overflow:auto">${esc(typeof scrub === 'function' ? scrub(info.ocr.ai) : info.ocr.ai)}</div><p class="muted small">النص الأصلي المستخرج محفوظ أعلاه دون تغيير.</p>` : aiReady() && info.ocr.text ? `<button type="button" id="image-aifix">صحّح أخطاء التعرّف بالذكاء الاصطناعي (على الجهاز)</button>` : ''}` : info.ocrError ? `<p class="pill warn">${esc(info.ocrError)}</p>` : ''}
      <p class="muted small">المقاييس تُحسب على نسخة لا يتجاوز ضلعها 2048 بكسل مع حفظ الأبعاد الأصلية؛ العتبات مُعايَرة على صور اختبارية وقد لا تناسب الرسوم واللقطات الفنية.</p></div>${card}${vision}`; }

  MB.api.image = { analyze, analyzeMany, render, ocrBlob, ocrDoc, aiCorrect, readMeta, phash, hamming, issuesFor, duplicates };

  /* ---------- shared list view ---------- */
  function listHTML(list, prefix, sel){ if (!list.length) return '';
    return `<div class="scroll"><table><thead><tr><th>الصورة</th><th>الاسم</th><th class="n">الأبعاد</th><th class="n">الحجم</th><th class="n">الحدة</th><th>أشد مشكلة</th><th></th></tr></thead><tbody>${list.map((x, i) => { const top = (x.issues || [])[0];
      return `<tr><td>${x.thumb ? `<img src="${x.thumb}" alt="" style="width:64px;max-height:48px;object-fit:contain">` : ''}</td><td>${esc(x.name)}</td><td class="n">${x.width ? x.width + '×' + x.height : '—'}</td><td class="n">${fmtB(x.bytes)}</td><td class="n">${x.metrics ? f(x.metrics.sharpness, 0) : '—'}</td>
      <td>${top ? sevPill(top.severity) + ' ' + esc(top.t) : '<span class="pill ok">لا شيء</span>'}</td><td><button type="button" id="${prefix}-show-${i}" data-image-show="${i}">${sel === i ? 'إخفاء' : 'التفاصيل'}</button></td></tr>`; }).join('')}</tbody></table></div>`; }
  function sumHTML(list){ if (!list.length) return ''; const all = list.flatMap(x => x.issues || []), c = id => list.filter(x => (x.issues || []).some(i => i.id === id)).length;
    return `<div class="tiles"><div class="tile"><b class="num">${list.length}</b><span>صورة</span></div><div class="tile"><b class="num">${c('gps')}</b><span>بموقع جغرافي</span></div><div class="tile"><b class="num">${c('blur') + c('soft')}</b><span>ضبابية أو منخفضة الحدة</span></div><div class="tile"><b class="num">${c('dup')}</b><span>مكررة</span></div><div class="tile"><b class="num">${all.filter(i => i.severity >= 4).length}</b><span>مشكلة مرتفعة أو حرجة</span></div></div>`; }
  function withDups(list){ const d = duplicates(list); list.forEach((x, i) => { const r = d.get(i); x.issues = (x.issues || []).filter(z => z.id !== 'dup'); if (r) x.issues = issuesFor(x, { ...(x.ctx || {}), dupOf: list[r.of].name, dupDist: r.dist }); }); return list; }
  const jsonOf = list => JSON.stringify(list.map(x => { const { thumb, ela, ...r } = x; return { ...r, ela: ela ? { score: ela.score, mean: ela.mean, p99: ela.p99, suspicious: ela.suspicious } : null, ocr: x.ocr ? { ...x.ocr, text: x.ocr.scrubbed } : null }; }), null, 1);

  /* ---------- corpus tab ---------- */
  let C = { key: null, list: [], running: false, cancel: false, sel: -1, ocr: false, prog: '' };
  function corpusImages(){ let cur = null; try { cur = MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current(); } catch (_) {}
    const items = Array.isArray(cur) ? cur : cur && (cur.items || cur.files) || []; return items.filter(it => it && (it.type === 'image' || (it.file && /^image\//.test(it.file.type || ''))) && (it.file || it.blob)); }
  async function runCorpus(){ const imgs = corpusImages(); C.running = true; C.cancel = false; C.list = []; rerender();
    let done = 0; const res = await pmap(imgs, async (im) => { if (C.cancel) return null; let r;
      try { r = await analyze(im.file || im.blob, { name: im.name || (im.file && (im.file.relPath || im.file.name)), ocr: C.ocr }); } catch (e) { r = { name: im.name || 'صورة', error: 'تعذّر التحليل', issues: [] }; }
      C.prog = `حُلّلت ${++done} من ${imgs.length} صورة…`; setProg('image-prog', C.prog); busy(C.prog); await tick(); return r; }, C.ocr ? POOL : 2);
    res.forEach(r => { if (r) C.list.push(r); });
    withDups(C.list); C.running = false; C.prog = C.cancel ? 'أُوقف التحليل.' : ''; rerender(); }
  const setProg = (id, t) => { const e = typeof document !== 'undefined' && document.getElementById(id); if (e) e.textContent = t; };
  const rerender = () => { if (!MB.quiet && typeof window.render === 'function') window.render(); };

  addModule({ id: 'image', label: 'الصور', mode: 'corpus', after: '',
    render(){ const imgs = corpusImages(), key = imgs.map(x => x.name).join('|');
      if (key !== C.key && !C.running){ C.key = key; C.list = []; C.sel = -1; if (imgs.length) setTimeout(runCorpus, 30); }
      return `<div class="sheet"><h2>صور المجموعة</h2><p class="muted small">يقرأ البيانات الوصفية (EXIF وGPS وXMP ونصوص PNG)، ويقيس الحدة والإضاءة والتباين والضوضاء والألوان، ويحسب بصمة إدراكية لكشف التكرار وتحليل مستوى الخطأ لصور JPEG. لا يحكم على المحتوى ولا يثبت التزوير أو الأصالة. كل شيء على جهازك.</p>
        ${!imgs.length ? '<p class="muted">لا صور في الملفات المحمّلة.</p>' : `<div class="row" style="gap:8px;flex-wrap:wrap"><label class="check"><input type="checkbox" id="image-ocr-toggle" ${C.ocr ? 'checked' : ''}> استخراج النص ضوئياً (أبطأ)</label>
          <button type="button" id="image-rerun" ${C.running ? 'disabled' : ''}>أعد التحليل</button>${C.running ? '<button type="button" id="image-cancel">إيقاف</button>' : ''}${C.list.length && !C.running ? '<button type="button" id="image-json">تنزيل النتائج JSON</button>' : ''}</div>
          <p class="small" id="image-prog" aria-live="polite">${esc(C.running ? C.prog : C.prog)}</p>`}
        ${sumHTML(C.list)}${listHTML(C.list, 'image', C.sel)}</div>${C.sel >= 0 && C.list[C.sel] ? render(C.list[C.sel]) : ''}`; },
    click(t){ if (!t.id || !t.id.startsWith('image')) return false;
      if (t.dataset.imageShow != null){ const i = +t.dataset.imageShow; (S.mode === 'corpus' ? C : Dd).sel = (S.mode === 'corpus' ? C : Dd).sel === i ? -1 : i; rerender(); return true; }
      if (t.id === 'image-aifix'){ const L = S.mode === 'corpus' ? C : Dd, it = L.list[L.sel]; if (!it || !it.ocr) return true; t.disabled = true; busy('تصحيح النص بالذكاء الاصطناعي…');
        aiCorrect(it.ocr.text).then(r => { busy(null); if (r) it.ocr.ai = r; else toast('تعذّر التصحيح بالذكاء الاصطناعي؛ بقي النص الأصلي.'); rerender(); }); return true; }
      if (t.id === 'image-cancel'){ C.cancel = true; return true; } if (t.id === 'image-rerun'){ if (!C.running) runCorpus(); return true; }
      if (t.id === 'image-json'){ saveFile('mostabeen-images.json', jsonOf(C.list), 'application/json'); return true; }
      return docClick(t); },
    change(t){ if (t.id === 'image-ocr-toggle'){ C.ocr = t.checked; return true; } if (t.id === 'imagedoc-ocr-toggle'){ Dd.ocr = t.checked; return true; } return false; },
    report(){ return C.list.length ? `<section><h2>الصور</h2>${sumHTML(C.list)}<ul class="clean">${C.list.filter(x => (x.issues || []).length).slice(0, 30).map(x => `<li><b>${esc(x.name)}</b>: ${x.issues.map(i => esc(i.t)).join('، ')}</li>`).join('')}</ul></section>` : ''; } });

  /* ---------- document tab: scanned PDF OCR + embedded images ---------- */
  let Dd = { doc: null, list: [], running: false, cancel: false, sel: -1, ocr: true, prog: '', pages: null, auto: false, err: '' };
  const docOf = () => (typeof D !== 'undefined' ? D : null);
  async function runPdfOcr(){ const d = docOf(); if (!d || !d.pdf || Dd.running) return; Dd.running = true; Dd.cancel = false; Dd.err = ''; Dd.pages = []; rerender();
    try { await getWorker(); } catch (e) { Dd.err = e.message; Dd.running = false; rerender(); return; }
    const N = d.pdf.numPages;
    let done = 0, next = 1; const got = [];
    // pages are rasterised one at a time (pdf.js), then recognised on the worker pool, POOL pages at once
    const pageBlob = async p => { const page = await d.pdf.getPage(p), vp = page.getViewport({ scale: 2 }), c = document.createElement('canvas'); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); await page.render({ canvasContext: g, viewport: vp }).promise; const b = await toBlob(c, 'image/png'); c.width = c.height = 0; return b; };
    let chain = Promise.resolve();
    await Promise.all(Array.from({ length: Math.min(POOL, N) }, async () => { while (next <= N && !Dd.cancel){ const p = next++;
      try { let b; const step = chain.catch(() => {}).then(async () => { b = await pageBlob(p); }); chain = step; await step; const r = await ocrBlob(b); got.push({ page: p, ...r }); }
      catch (e) { got.push({ page: p, text: '', confidence: null, words: 0, error: true }); }
      Dd.prog = `التعرّف الضوئي: ${++done} من ${N} صفحة…`; setProg('imagedoc-prog', Dd.prog); busy(Dd.prog); } }));
    got.sort((a, b) => a.page - b.page).forEach(x => Dd.pages.push(x));
    Dd.running = false; Dd.prog = Dd.cancel ? `أُوقف بعد ${Dd.pages.length} صفحة.` : '';
    if (Dd.autoLoad && !Dd.cancel && Dd.pages.some(p => (p.words || 0) > 0)){ Dd.autoLoad = false; const nd = ocrDoc(Dd.pages.map(p => p.text), d); nd.pdf = d.pdf; nd.bytes = d.bytes; nd.ocrConfidence = mean(Dd.pages.map(p => p.confidence).filter(x => x != null)); const keep = Dd.pages; loadDoc(nd); Dd.doc = nd; Dd.pages = keep; toast('قُرئ نص PDF ضوئياً وحُلّل'); return; }
    rerender(); }
  async function runDocImages(){ const d = docOf(); if (!d || !d.bytes || Dd.running) return; Dd.running = true; Dd.cancel = false; Dd.list = []; Dd.err = ''; rerender();
    try { await MB.lib('jszip'); const z = await JSZip.loadAsync(d.bytes), files = Object.keys(z.files).filter(n => /^(word|ppt|xl)\/media\/[^/]+$/i.test(n) && !/\.(emf|wmf)$/i.test(n)).sort();
      const alts = (d.images || []).map(im => ({ alt: im.alt || '', key: im.src && im.src.startsWith('data:') ? im.src.length : null, src: im.src || '' }));
      for (let i = 0; i < files.length && !Dd.cancel; i++){ Dd.prog = `جارٍ تحليل صورة ${i + 1} من ${files.length}…`; setProg('imagedoc-prog', Dd.prog); busy(Dd.prog);
        const bytes = await z.file(files[i]).async('uint8array'), b64 = btoa(Array.from(bytes.subarray(0, 48), c => String.fromCharCode(c)).join('')).slice(0, 60);
        const m = alts.find(a => a.src && a.src.includes(b64.slice(0, 40))), alt = m ? m.alt : (d.kind === 'PowerPoint' && alts.length && alts.every(a => a.alt) ? 'present' : '');
        const info = await analyze(new Blob([bytes]), { name: files[i].split('/').pop(), ocr: Dd.ocr, ctx: { inDoc: true, alt } }); info.ctx = { inDoc: true, alt }; info.alt = m ? m.alt : null; Dd.list.push(info); await tick(); }
      withDups(Dd.list); } catch (e) { Dd.err = 'تعذّر فتح محتوى الملف: ' + (e.message || e); }
    Dd.running = false; Dd.prog = Dd.cancel ? 'أُوقف التحليل.' : ''; rerender(); }
  function docClick(t){ if (t.id === 'imagedoc-ocr'){ runPdfOcr(); return true; } if (t.id === 'imagedoc-scan'){ runDocImages(); return true; } if (t.id === 'imagedoc-cancel'){ Dd.cancel = true; return true; }
    if (t.id === 'imagedoc-load'){ const d = docOf(), nd = ocrDoc(Dd.pages.map(p => p.text), d); nd.pdf = d.pdf; nd.bytes = d.bytes; nd.ocrConfidence = mean(Dd.pages.map(p => p.confidence).filter(x => x != null)); const keep = Dd.pages; loadDoc(nd); Dd.doc = nd; Dd.pages = keep; toast('حُلّل النص المستخرج ضوئياً'); return true; }
    if (t.id === 'imagedoc-txt'){ saveFile('mostabeen-ocr.txt', Dd.pages.map(p => `--- صفحة ${p.page} (ثقة ${p.confidence == null ? '—' : Math.round(p.confidence)}%) ---\n${p.text}`).join('\n\n'), 'text/plain'); return true; }
    if (t.id === 'imagedoc-json'){ saveFile('mostabeen-document-images.json', jsonOf(Dd.list), 'application/json'); return true; }
    return false; }
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  addModule({ id: 'imagedoc', label: 'الصور والنص الضوئي', mode: 'doc', after: 'dstruct',
    onAnalyzeDoc(){ const d = docOf(); if (d !== Dd.doc){ Dd = { ...Dd, doc: d, list: [], sel: -1, pages: d && d.kind === 'PDF (نص ضوئي)' ? Dd.pages : null, auto: false, err: '', prog: '', cancel: true, running: false }; }
      // scanned or garbled PDF: read it optically straight away (up to 40 pages), then analyse the text that was read
      if (d && d.pdf && typeof DA !== 'undefined' && DA && DA.scanned && !Dd.auto && !Dd.pages && d.pdf.numPages <= 40){ Dd.auto = true; Dd.autoLoad = true; setTimeout(runPdfOcr, 50); } },
    render(){ const d = docOf(); if (!d) return '<div class="sheet"><p class="muted">لا مستند.</p></div>';
      const isPdf = !!d.pdf, scanned = typeof DA !== 'undefined' && DA && DA.scanned, media = d.bytes && /Word|PowerPoint/.test(d.kind);
      if (isPdf && scanned && !Dd.auto && !Dd.pages){ Dd.auto = true; setTimeout(runPdfOcr, 50); }
      const pg = Dd.pages || [], conf = mean(pg.map(p => p.confidence).filter(x => x != null)), words = pg.reduce((a, p) => a + (p.words || 0), 0), piiP = pg.filter(p => p.pii).map(p => p.page);
      return `<div class="sheet"><h2>التعرّف الضوئي على الحروف</h2><p class="muted small">يعمل دون إنترنت بمحرك Tesseract ولغتي العربية والإنجليزية. يفترض نصاً مطبوعاً واضحاً؛ لا يقرأ خط اليد جيداً، ويخطئ في الجداول والأعمدة والتشكيل، فراجع النص قبل الاعتماد عليه.</p>
        ${d.kind === 'PDF (نص ضوئي)' ? `<p><span class="pill ok">هذا المستند مستخرج ضوئياً</span> متوسط الثقة ${n(d.ocrConfidence, 0)}%.</p>` : ''}
        ${isPdf ? `${scanned ? '<p><span class="pill warn">المستند يبدو مصوّراً بلا طبقة نصية</span></p>' : ''}
          <div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" id="imagedoc-ocr" ${Dd.running ? 'disabled' : ''}>تعرّف ضوئي على صفحات PDF (${d.pdf.numPages})</button>${Dd.running ? '<button type="button" id="imagedoc-cancel">إيقاف</button>' : ''}
          ${pg.length && !Dd.running && d.kind !== 'PDF (نص ضوئي)' ? '<button type="button" class="primary" id="imagedoc-load">حلّل النص المستخرج</button>' : ''}${pg.length && !Dd.running ? '<button type="button" id="imagedoc-txt">تنزيل النص</button>' : ''}</div>` : '<p class="muted">التعرّف الضوئي على الصفحات متاح لملفات PDF. للصور المنفردة استخدم عرض الملفات المتعددة.</p>'}
        <p class="small" id="imagedoc-prog" aria-live="polite">${esc(Dd.prog)}</p>${Dd.err ? `<p class="pill bad" style="white-space:normal">${esc(Dd.err)}</p>` : ''}
        ${pg.length ? `<div class="tiles"><div class="tile"><b class="num">${pg.length}</b><span>صفحة</span></div><div class="tile"><b class="num">${words}</b><span>كلمة</span></div><div class="tile"><b class="num">${conf == null ? '—' : Math.round(conf) + '%'}</b><span>متوسط الثقة</span></div><div class="tile"><b class="num">${piiP.length}</b><span>صفحة فيها بيانات شخصية</span></div></div>
          ${conf != null && conf < 60 ? '<p class="pill warn">الثقة منخفضة: النص المستخرج كثير الأخطاء على الأرجح.</p>' : ''}
          <div class="scroll"><table><thead><tr><th class="n">الصفحة</th><th class="n">الثقة</th><th class="n">الكلمات</th><th>بداية النص (بعد الطمس)</th></tr></thead><tbody>${pg.slice(0, 300).map(p => `<tr><td class="n">${p.page}</td><td class="n">${p.confidence == null ? '—' : Math.round(p.confidence) + '%'}</td><td class="n">${p.words || 0}</td><td dir="auto" class="small">${p.pii ? '<span class="pill bad">بيانات شخصية</span> ' : ''}${esc((p.scrubbed || p.text || '').slice(0, 160)) || '<span class="muted">لا نص</span>'}</td></tr>`).join('')}</tbody></table></div>` : ''}</div>
        <div class="sheet"><h2>الصور داخل المستند</h2>${media ? `<p class="muted small">يقرأ الصور المضمّنة في ملف Word أو PowerPoint (مجلد media) ويحللها كما تُحلَّل الملفات. صور EMF/WMF المتجهية لا تُحلَّل، ومطابقة الصورة بنصها البديل تقريبية في PowerPoint.</p>
          <div class="row" style="gap:8px;flex-wrap:wrap"><label class="check"><input type="checkbox" id="imagedoc-ocr-toggle" ${Dd.ocr ? 'checked' : ''}> استخراج النص من الصور</label><button type="button" id="imagedoc-scan" ${Dd.running ? 'disabled' : ''}>حلّل صور المستند</button>${Dd.list.length && !Dd.running ? '<button type="button" id="imagedoc-json">تنزيل النتائج JSON</button>' : ''}</div>
          ${Dd.list.length || Dd.running ? '' : `<p class="muted">${(d.images || []).length ? `في المستند ${(d.images || []).length} صورة؛ منها ${(d.images || []).filter(i => !i.alt).length} بلا نص بديل.` : 'اضغط الزر لتحليل الصور.'}</p>`}
          ${sumHTML(Dd.list)}${listHTML(Dd.list, 'image', Dd.sel)}` : '<p class="muted">تحليل الصور المضمّنة متاح لملفات Word وPowerPoint.</p>'}</div>
        ${Dd.sel >= 0 && Dd.list[Dd.sel] ? render(Dd.list[Dd.sel]) : ''}`; },
    click(t){ if (!t.id || !t.id.startsWith('image')) return false; if (t.dataset.imageShow != null){ const i = +t.dataset.imageShow; Dd.sel = Dd.sel === i ? -1 : i; rerender(); return true; } return docClick(t); },
    change(t){ if (t.id === 'imagedoc-ocr-toggle'){ Dd.ocr = t.checked; return true; } return false; },
    report(){ const pg = Dd.pages || [], parts = [];
      if (pg.length) parts.push(`<p>استُخرج النص ضوئياً من ${pg.length} صفحة بمتوسط ثقة ${f(mean(pg.map(p => p.confidence).filter(x => x != null)), 0)}%.</p>`);
      if (Dd.list.length) parts.push(sumHTML(Dd.list) + `<ul class="clean">${Dd.list.filter(x => (x.issues || []).length).slice(0, 30).map(x => `<li><b>${esc(x.name)}</b>: ${x.issues.map(i => esc(i.t)).join('، ')}</li>`).join('')}</ul>`);
      return parts.length ? `<section><h2>الصور والنص الضوئي</h2>${parts.join('')}</section>` : ''; } });
})();
