// Renders the OCR benchmark images (rendered text, so the ground truth is exact). Needs playwright.
// Renders the Arabic / mixed OCR benchmark images with their ground-truth text.
const { chromium } = require('playwright'); const fs = require('fs');
const P1 = ['تهدف هذه الدراسة إلى قياس رضا الموظفين عن بيئة العمل', 'وقد شارك في الاستبيان مئتان واثنان وأربعون موظفاً من جميع الإدارات', 'وأظهرت النتائج أن التواصل الداخلي يحتاج إلى تحسين واضح'];
const P2 = ['يجب على كل إدارة أن تراجع سياسة الإجازات مرة في السنة', 'وترفع تقريراً مكتوباً إلى الموارد البشرية قبل نهاية الربع الأول'];
const MIX = ['أرسل التقرير إلى البريد hr@example.com قبل يوم الخميس', 'استخدمنا برنامج Excel وبرنامج SPSS في تحليل البيانات', 'بلغ مؤشر NPS في عام 2024 قيمة 37 نقطة'];
const COLR = ['العمود الأيمن يبدأ هنا', 'وفيه حديث عن خطة التدريب', 'التي ستنفذ خلال الصيف'], COLL = ['العمود الأيسر يأتي بعده', 'ويتناول الميزانية المقترحة', 'وطريقة توزيعها على الفرق'];
const TBL = [['الإدارة', 'العدد', 'الرضا'], ['المالية', '45', 'مرتفع'], ['التسويق', '38', 'متوسط'], ['التقنية', '61', 'مرتفع']];
const F = { plex: "'IBM Plex Sans Arabic'", alex: "'Alexandria'", dejavu: "'DejaVu Sans'", serif: "'FreeSerif'" };
const para = (lines, font, size, extra = '') => `<div class=pg style="font-family:${font};font-size:${size}px;${extra}">${lines.map(l => `<p>${l}</p>`).join('')}</div>`;
const cases = [
  ['plex-24', para(P1, F.plex, 24), P1],
  ['alex-24', para(P1, F.alex, 24), P1],
  ['dejavu-22', para(P1, F.dejavu, 22), P1],
  ['serif-28', para(P2, F.serif, 28), P2],
  ['small-13', para(P1, F.plex, 13), P1],
  ['small-11-serif', para(P2, F.serif, 12), P2],
  ['large-40', para(P2, F.plex, 40), P2],
  ['rot+2', para(P1, F.plex, 22, 'transform:rotate(2deg);'), P1],
  ['rot-3', para(P2, F.dejavu, 22, 'transform:rotate(-3deg);'), P2],
  ['noise', para(P1, F.plex, 22, 'background-image:url(NOISE);'), P1],
  ['lowcontrast', para(P1, F.plex, 22, 'color:#9a9a9a;background:#d8d8d8;'), P1],
  ['scanned', para(P2, F.serif, 22, 'color:#555;background:#e6e2d6;filter:blur(.6px);background-image:url(NOISE);'), P2],
  ['mixed', para(MIX, F.plex, 22), MIX],
  ['mixed-small', para(MIX, F.dejavu, 14), MIX],
  ['two-col', `<div class=pg style="font-family:${F.plex};font-size:22px;display:flex;gap:90px">${para(COLR, F.plex, 22)}${para(COLL, F.plex, 22)}</div>`, [...COLR, ...COLL]],
  ['table', `<div class=pg style="font-family:${F.plex};font-size:22px"><table style="border-collapse:collapse">${TBL.map(r => `<tr>${r.map(c => `<td style="border:1px solid #000;padding:8px 30px">${c}</td>`).join('')}</tr>`).join('')}</table></div>`, TBL.map(r => r.join(' '))],
  ['heading+body', `<div class=pg style="font-family:${F.alex}"><h1 style="font-size:36px">سياسة العمل عن بعد</h1>${para(P2, F.plex, 20)}</div>`, ['سياسة العمل عن بعد', ...P2]],
  ['blur', para(P1, F.dejavu, 20, 'filter:blur(1px);'), P1],
];
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const noise = await (async () => { await p.setContent('<canvas id=c width=300 height=300></canvas>'); return p.evaluate(() => { const c = document.getElementById('c'), x = c.getContext('2d'), d = x.createImageData(300, 300); for (let i = 0; i < d.data.length; i += 4){ const r = Math.random(); const v = r < .04 ? 0 : r > .96 ? 255 : 255 - Math.random() * 60; d.data[i] = d.data[i+1] = d.data[i+2] = v; d.data[i+3] = r < .04 || r > .9 ? 255 : 90; } x.putImageData(d, 0, 0); return c.toDataURL(); }); })();
  const gt = {};
  for (const [id, html, truth] of cases){
    await p.setContent(`<html dir=rtl><head><link rel=stylesheet href="file://${require('path').resolve(__dirname, '../../vendor/fonts.css')}"><style>body{margin:0;background:#fff}.pg{padding:40px;display:inline-block;background-color:inherit} p{margin:.5em 0} #w{display:inline-block;background:#fff;padding:20px}</style></head><body><div id=w>${html.replace(/NOISE/g, noise)}</div></body></html>`);
    await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150);
    fs.writeFileSync(__dirname + `/${id}.png`, await p.locator('#w').screenshot()); gt[id] = truth.join('\n'); }
  fs.writeFileSync(__dirname + '/truth.json', JSON.stringify(gt, null, 1)); console.log(Object.keys(gt).length, 'cases'); await b.close(); })();
