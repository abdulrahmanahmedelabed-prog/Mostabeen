// Regenerates every SVG in brand/ from the mark geometry below and outlined Alexandria glyphs
// (vendor/fonts), so the logos render without the font. Needs fontkit:  npm i fontkit  then
//   node brand/tools/make-logos.js
const fs = require('fs'), path = require('path'), fk = require('fontkit');
const R = path.join(__dirname, '..', '..'), B = path.join(R, 'brand');
const C = { teal: '#0a6b6b', tealDeep: '#074f4f', gold: '#f3d27a', ink: '#10282b', bg: '#f1f5f4', white: '#ffffff' };
const font = f => fk.openSync(path.join(R, 'vendor/fonts', f));
// Outline a string: returns {d, w, asc, desc} in font units (y down), visual order handled by fontkit.
function outline(fnt, text, track = 0) {
  const run = fnt.layout(text); let x = 0, d = '', minY = 0, maxY = 0;
  run.glyphs.forEach((g, i) => { const p = run.positions[i];
    const gp = g.path.scale(1, -1).translate(x + p.xOffset, -p.yOffset);
    d += gp.toSVG(); const bb = g.bbox; maxY = Math.max(maxY, bb.maxY + p.yOffset); minY = Math.min(minY, bb.minY + p.yOffset);
    x += p.xAdvance + track; });
  return { d, w: x - track, top: -maxY, bottom: -minY };
}
const AR = outline(font('alexandria-arabic-800-normal.woff2'), 'مُستبين');
const EN = outline(font('alexandria-latin-700-normal.woff2'), 'Mostabeen', 8);
const r1 = n => Math.round(n * 10) / 10;

// The mark: the head of the letter meem (a ring) on a vertical tail that turns at the foot,
// with a gold point of clarity in the ring's eye. Drawn on a 512 grid.
const MARK = (ring, dot, sw = 58) => `<circle cx="282" cy="196" r="${110 - sw / 2}" fill="none" stroke="${ring}" stroke-width="${sw}"/>` +
  `<path d="M226 254C206 290 200 330 200 376q0 48-48 48h-36" fill="none" stroke="${ring}" stroke-width="${sw}" stroke-linecap="round"/>` +
  `<circle cx="282" cy="196" r="30" fill="${dot}"/>`;
// Tighter, heavier version for 16-32 px (fewer details, bigger dot, pixel-aligned).
const MARK_SMALL = (ring, dot) => `<circle cx="280" cy="200" r="96" fill="none" stroke="${ring}" stroke-width="80"/>` +
  `<path d="M212 268C196 300 192 340 192 384q0 48-48 48h-24" fill="none" stroke="${ring}" stroke-width="80" stroke-linecap="round"/>` +
  `<circle cx="280" cy="200" r="36" fill="${dot}"/>`;
const tile = (bg, inner, rx = 112) => `<rect width="512" height="512" rx="${rx}" fill="${bg}"/><g transform="translate(16 4)">${inner}</g>`;
const svg = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r1(w)} ${r1(h)}" role="img" aria-label="${title}"><title>${title}</title>${body}</svg>\n`;
const W = (n, s) => fs.writeFileSync(path.join(B, n), s);

// Mark bounding box on its 512 grid: x 106..392, y 86..453 (tail end + ring)
const MB = { x: 86, y: 86, w: 306, h: 368 };
const markIn = (x, y, h, ring, dot) => { const k = h / MB.h; return `<g transform="translate(${r1(x - MB.x * k)} ${r1(y - MB.y * k)}) scale(${k.toFixed(4)})">${MARK(ring, dot)}</g>`; };
const markW = h => MB.w * h / MB.h;

// Wordmark scaled so its cap/body height balances the mark.
function horizontal(ring, dot, wordFill, bg) {
  const h = 120, ws = h / (AR.bottom - AR.top), ww = AR.w * ws, gap = 26, mh = 118;
  const wy = -AR.top * ws;
  const W0 = ww + gap + markW(mh);
  const body = (bg ? `<rect x="-40" y="-40" width="${r1(W0 + 80)}" height="${h + 80}" rx="24" fill="${bg}"/>` : '') +
    `<path transform="translate(0 ${r1(wy)}) scale(${ws})" fill="${wordFill}" d="${AR.d}"/>` + markIn(ww + gap, 0, mh, ring, dot);
  return bg ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -40 ${r1(W0 + 80)} ${h + 80}" role="img" aria-label="مُستبين"><title>مُستبين</title>${body}</svg>\n` : svg(W0, h, body, 'مُستبين');
}
function stacked(ring, dot, wordFill) {
  const mh = 150, ws = 110 / (AR.bottom - AR.top), ww = AR.w * ws, wordH = (AR.bottom - AR.top) * ws, Wd = Math.max(ww, markW(mh)), y2 = mh + 30;
  return svg(Wd, y2 + wordH, markIn((Wd - markW(mh)) / 2, 0, mh, ring, dot) +
    `<path transform="translate(${r1((Wd - ww) / 2)} ${r1(y2 - AR.top * ws)}) scale(${ws})" fill="${wordFill}" d="${AR.d}"/>`, 'مُستبين');
}
function english(ring, dot, wordFill) {
  const mh = 120, ws = 84 / (EN.bottom - EN.top), ww = EN.w * ws, gap = 28, mw = markW(mh), wordH = (EN.bottom - EN.top) * ws;
  return svg(mw + gap + ww, mh, markIn(0, 0, mh, ring, dot) +
    `<path transform="translate(${r1(mw + gap)} ${r1((mh - wordH) / 2 - EN.top * ws)}) scale(${ws})" fill="${wordFill}" d="${EN.d}"/>`, 'Mostabeen');
}
W('logo-horizontal.svg', horizontal(C.teal, C.gold, C.ink));
W('logo-stacked.svg', stacked(C.teal, C.gold, C.ink));
W('logo-mono-dark.svg', horizontal(C.ink, C.ink, C.ink).replace('r="30" fill', 'r="30" fill-opacity="1" fill'));
W('logo-mono-light.svg', horizontal(C.white, C.white, C.white));
W('logo-reversed.svg', horizontal(C.white, C.gold, C.white, C.teal));
W('logo-dark-bg.svg', horizontal('#43b8b0', C.gold, '#e8efee'));
W('logo-en.svg', english(C.teal, C.gold, C.ink));
const k0 = 120 / (AR.bottom - AR.top);
W('wordmark.svg', svg(AR.w * k0, 120, `<path transform="translate(0 ${r1(-AR.top * k0)}) scale(${k0.toFixed(4)})" fill="${C.ink}" d="${AR.d}"/>`, 'مُستبين'));
W('mark.svg', svg(512, 512, MARK(C.teal, C.gold).replace('282" cy="196" r="30" fill="#f3d27a"', '282" cy="196" r="30" fill="#d9a92e"'), 'مُستبين'));
W('mark-on-teal.svg', svg(512, 512, tile(C.teal, MARK(C.white, C.gold)), 'مُستبين'));
W('favicon.svg', svg(512, 512, tile(C.teal, MARK_SMALL(C.white, C.gold), 96), 'مُستبين'));
// Maskable / adaptive: full-bleed background, mark inside the 80 % (PWA) / 66 % (Android) safe circle.
const safe = (k) => `<g transform="translate(${256 - 256 * k + 16 * k} ${256 - 256 * k + 4 * k}) scale(${k})">${MARK(C.white, C.gold)}</g>`;
W('icon-maskable.svg', svg(512, 512, `<rect width="512" height="512" fill="${C.teal}"/>` + safe(0.78), 'مُستبين'));
W('android-background.svg', svg(512, 512, `<rect width="512" height="512" fill="${C.teal}"/>`, 'background'));
W('android-foreground.svg', svg(512, 512, safe(0.62), 'مُستبين'));
fs.copyFileSync(path.join(B, 'mark-on-teal.svg'), path.join(R, 'icon.svg'));

// Concepts (exploration, kept for the record).
W('concepts/a-meem-lens.svg', svg(512, 512, tile(C.teal, MARK(C.white, C.gold)), 'A: meem lens'));
W('concepts/b-bars-check.svg', svg(512, 512, tile(C.ink,
  `<g fill="#fff"><rect x="104" y="300" width="64" height="108" rx="14"/><rect x="200" y="236" width="64" height="172" rx="14"/></g>` +
  `<path d="M232 236l64 64 120-168" fill="none" stroke="${C.gold}" stroke-width="56" stroke-linecap="round" stroke-linejoin="round"/>`), 'B: bars to check'));
W('concepts/c-kashida-wordmark.svg', svg(AR.w * 0.2 + 40, 300,
  `<path transform="translate(20 ${r1(-AR.top * 0.2 + 10)}) scale(0.2)" fill="${C.ink}" d="${AR.d}"/>` +
  `<path d="M20 270H${r1(AR.w * 0.2 + 20)}" stroke="${C.teal}" stroke-width="14" stroke-linecap="round"/><circle cx="${r1(AR.w * 0.2 * 0.5 + 20)}" cy="270" r="16" fill="${C.gold}"/>`, 'C: kashida wordmark'));
console.log('ok', AR.w, AR.top, AR.bottom, EN.top, EN.bottom);
