// Rasterises icon.svg for the apps (needs sharp: `npm ci` in apps/).
//   res/icon-1024.png, res/icon-512.png, res/icon.ico (16-256 px, PNG entries) for Electron
//   res/android/<res dirs> launcher icons (legacy, round, adaptive foreground) and splash images, colour #0a6b6b
// Usage: node apps/icons.js [android-res-dir-to-patch]
const fs = require('fs'), path = require('path'), sharp = require('sharp');
const root = path.join(__dirname, '..'), out = path.join(__dirname, 'res'), BG = '#0a6b6b';
// Inputs (brand/tools/make-logos.js draws them): icon.svg for large sizes, brand/favicon.svg (heavier strokes) for <= 48 px,
// brand/android-foreground.svg (mark inside the 66 % safe zone) and brand/icon-maskable.svg (80 % safe zone, full bleed).
const read = f => fs.readFileSync(path.join(root, f));
const svg = read('icon.svg'), small = read('brand/favicon.svg'), fg = read('brand/android-foreground.svg'), mask = read('brand/icon-maskable.svg');
const raster = (src, s) => sharp(src, { density: Math.max(72, Math.ceil(72 * s / 64)) }).resize(s, s).png().toBuffer();
const png = s => raster(s <= 48 ? small : svg, s);
function ico(list){ // ICO container with PNG images (Windows Vista and later)
  const head = Buffer.alloc(6 + 16 * list.length); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(list.length, 4);
  let off = head.length; list.forEach(([s, b], i) => { const o = 6 + 16 * i; head[o] = s >= 256 ? 0 : s; head[o + 1] = s >= 256 ? 0 : s; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(off, o + 12); off += b.length; });
  return Buffer.concat([head, ...list.map(x => x[1])]); }
(async () => {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon-1024.png'), await png(1024));
  fs.writeFileSync(path.join(out, 'icon-512.png'), await png(512));
  // PWA icons for manifest.webmanifest (any + maskable).
  const pdir = path.join(root, 'brand', 'png'); fs.mkdirSync(pdir, { recursive: true });
  for (const s of [192, 512]) { fs.writeFileSync(path.join(pdir, `icon-${s}.png`), await png(s)); fs.writeFileSync(path.join(pdir, `icon-maskable-${s}.png`), await raster(mask, s)); }
  for (const s of [16, 32, 48, 180]) fs.writeFileSync(path.join(pdir, `icon-${s}.png`), await png(s));
  const sizes = [16, 24, 32, 48, 64, 128, 256]; fs.writeFileSync(path.join(out, 'icon.ico'), ico(await Promise.all(sizes.map(async s => [s, await png(s)]))));
  const resDir = process.argv[2]; if (!resDir) return console.log('icons in ' + out);
  const D = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(D)) {
    const dir = path.join(resDir, 'mipmap-' + d); fs.mkdirSync(dir, { recursive: true });
    const L = Math.round(48 * k), F = Math.round(108 * k);
    const legacy = await png(L); fs.writeFileSync(path.join(dir, 'ic_launcher.png'), legacy);
    const circle = Buffer.from(`<svg width="${L}" height="${L}"><circle cx="${L / 2}" cy="${L / 2}" r="${L / 2}"/></svg>`);
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), await sharp(legacy).composite([{ input: circle, blend: 'dest-in' }]).png().toBuffer());
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), await raster(fg, F));
  }
  // Adaptive icon background colour and splash images (every existing splash.png keeps its size).
  const vdir = path.join(resDir, 'values'); fs.mkdirSync(vdir, { recursive: true });
  fs.writeFileSync(path.join(vdir, 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
  for (const e of fs.readdirSync(resDir)) { const f = path.join(resDir, e, 'splash.png'); if (!/^drawable/.test(e) || !fs.existsSync(f)) continue;
    const m = await sharp(f).metadata(), s = Math.round(Math.min(m.width, m.height) * 0.28);
    fs.writeFileSync(f, await sharp({ create: { width: m.width, height: m.height, channels: 4, background: BG } }).composite([{ input: await png(s), gravity: 'centre' }]).png().toBuffer()); }
  console.log('android icons and splash written to ' + resDir);
})().catch(e => { console.error(e); process.exit(1); });
