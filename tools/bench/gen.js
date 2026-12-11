// Generates the reproducible benchmark fixtures (seeded, deterministic).
// Usage: NODE_PATH=<dir with xlsx docx pdf-lib playwright> node tools/bench/gen.js <outDir> [--quick]
// Writes: survey-100k.csv/.xlsx, survey-500k.csv/.xlsx, doc-300p.pdf, doc-100p.docx, folder-2000/ (mixed), ocr-50/ (PNG)
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const out = path.resolve(process.argv[2] || 'bench-data'); fs.mkdirSync(out, { recursive: true });
let seed = 20261209; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = a => a[Math.floor(rnd() * a.length)];
const LIK = ['غير موافق بشدة', 'غير موافق', 'محايد', 'موافق', 'موافق بشدة'];
const HEAD = ['المعرف', 'البريد الإلكتروني', 'الجنس', 'الفئة العمرية', 'الإدارة', 'سنوات الخبرة', ...Array.from({ length: 8 }, (_, i) => 'البند ' + (i + 1)), 'ما مدى احتمال أن توصي بالعمل لدينا', 'مدة الإجابة بالثواني', 'ملاحظات'];
const NOTES = ['بيئة العمل جيدة', 'نحتاج تدريباً أكثر', 'الرواتب منخفضة مقارنة بالسوق', 'الإدارة متعاونة', '', '', '', 'ساعات العمل طويلة', 'التواصل بين الأقسام ضعيف'];
function surveyRow(i){ const g = pick(['ذكر', 'أنثى']), dep = pick(['المالية', 'الموارد البشرية', 'التقنية', 'العمليات', 'المبيعات', 'خدمة العملاء']), base = rnd() * 2 - 1 + (dep === 'التقنية' ? .4 : 0);
  const lik = Array.from({ length: 8 }, () => rnd() < .02 ? '' : LIK[Math.max(0, Math.min(4, Math.round(2 + base + (rnd() - .5) * 2)))]);
  return [i + 1, `user${i + 1}@example.com`, g, pick(['18-24', '25-34', '35-44', '45-54', '55+']), dep, String(Math.floor(rnd() * 30)), ...lik, String(Math.max(0, Math.min(10, Math.round(7 + base * 2 + (rnd() - .5) * 4)))), String(Math.round(60 + rnd() * 600)), pick(NOTES) + (rnd() < .3 ? ' رقم ' + Math.floor(rnd() * 1000) : '')]; }
const csvCell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
function survey(n){ const rows = [HEAD]; for (let i = 0; i < n; i++) rows.push(surveyRow(i)); return rows; }
const quick = process.argv.includes('--quick');
const XLSX = require('xlsx');
for (const [n, tag] of [[100000, '100k'], [500000, '500k']]){ if (quick && n > 100000) continue;
  const f = path.join(out, `survey-${tag}.csv`); if (fs.existsSync(f) && (n > 100000 || fs.existsSync(path.join(out, `survey-${tag}.xlsx`)))) continue;
  seed = 7 + n; const rows = survey(n); fs.writeFileSync(f, '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\n'));
  // The 500k XLSX (9M cells) takes over 15 min to write with SheetJS here, so it is built only with --xlsx500k.
  if (n <= 100000 || process.argv.includes('--xlsx500k')){ const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Survey'); XLSX.writeFile(wb, path.join(out, `survey-${tag}.xlsx`), { compression: true }); }
  console.log('survey', tag); }
const WORDS = 'the policy shall apply to all employees and contractors who process personal data within the organisation every department must keep records of processing activities review access rights each quarter and report incidents within seventy two hours to the data protection officer training is mandatory for new staff'.split(' ');
const sentence = () => { const k = 8 + Math.floor(rnd() * 14); const w = Array.from({ length: k }, () => pick(WORDS)); w[0] = w[0][0].toUpperCase() + w[0].slice(1); return w.join(' ') + '.'; };
async function pdf(){ const f = path.join(out, 'doc-300p.pdf'); if (fs.existsSync(f)) return; const { PDFDocument, StandardFonts } = require('pdf-lib'); seed = 300;
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica), bold = await d.embedFont(StandardFonts.HelveticaBold);
  for (let p = 1; p <= 300; p++){ const pg = d.addPage([595, 842]); let y = 790; if (p % 5 === 1){ pg.drawText(`Section ${Math.ceil(p / 5)}: Data handling rules`, { x: 50, y, size: 18, font: bold }); y -= 36; }
    while (y > 60){ pg.drawText(sentence().slice(0, 95), { x: 50, y, size: 11, font }); y -= 15; if (rnd() < .15) y -= 12; } }
  fs.writeFileSync(f, await d.save()); console.log('pdf'); }
async function docx(pages, f, s = 100){ if (fs.existsSync(f)) return; const { Document, Packer, Paragraph, HeadingLevel, Table, TableRow, TableCell, TextRun } = require('docx'); seed = s; const ch = [];
  for (let p = 0; p < pages; p++){ ch.push(new Paragraph({ text: `Chapter ${p + 1}: Controls and responsibilities`, heading: HeadingLevel.HEADING_1 }));
    for (let k = 0; k < 6; k++) ch.push(new Paragraph({ children: [new TextRun(Array.from({ length: 4 }, sentence).join(' '))] }));
    if (p % 10 === 0) ch.push(new Table({ rows: [0, 1, 2, 3].map(r => new TableRow({ children: [0, 1, 2].map(c => new TableCell({ children: [new Paragraph(r ? String(Math.floor(rnd() * 100)) : 'Col ' + c)] })) })) })); }
  fs.writeFileSync(f, await Packer.toBuffer(new Document({ sections: [{ children: ch }] }))); }
// Minimal PNG writer (RGB) for synthetic images in the folder fixture.
function png(w, h, fn){ const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){ const [r, g, b] = fn(x, y), o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); }
async function folder(){ const dir = path.join(out, 'folder-2000'); if (fs.existsSync(path.join(dir, 'done'))) return; seed = 2000; fs.mkdirSync(dir, { recursive: true });
  // 2,000 files: 900 txt, 300 md, 300 small csv, 200 json, 120 docx, 100 pdf, 80 png (some exact and near duplicates)
  const { PDFDocument, StandardFonts } = require('pdf-lib'); let k = 0; const sub = () => { const d = path.join(dir, 'dept-' + (k % 10)); fs.mkdirSync(d, { recursive: true }); return d; };
  const para = n => Array.from({ length: n }, sentence).join(' ');
  for (let i = 0; i < 900; i++, k++) fs.writeFileSync(path.join(sub(), `note-${i}.txt`), i % 50 === 0 && i ? fs.readFileSync(path.join(dir, 'dept-0', 'note-0.txt')) : para(20 + Math.floor(rnd() * 40)));
  for (let i = 0; i < 300; i++, k++) fs.writeFileSync(path.join(sub(), `memo-${i}.md`), `# Memo ${i}\n\n## Scope\n\n${para(10)}\n\n## Actions\n\n${para(15)}\n`);
  for (let i = 0; i < 300; i++, k++){ seed = 9000 + i; fs.writeFileSync(path.join(sub(), `survey-${i}.csv`), survey(40 + Math.floor(rnd() * 160)).map(r => r.map(csvCell).join(',')).join('\n')); }
  for (let i = 0; i < 200; i++, k++) fs.writeFileSync(path.join(sub(), `records-${i}.json`), JSON.stringify(Array.from({ length: 30 }, (_, j) => ({ id: j + 1, dept: pick(['A', 'B', 'C']), score: Math.round(rnd() * 100), ok: pick(['yes', 'no']) }))));
  for (let i = 0; i < 120; i++, k++) await docx(2 + (i % 4), path.join(sub(), `policy-${i}.docx`), 500 + i);
  for (let i = 0; i < 100; i++, k++){ const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica); for (let p = 0; p < 3; p++){ const pg = d.addPage([595, 842]); let y = 790; while (y > 80){ pg.drawText(sentence().slice(0, 95), { x: 50, y, size: 11, font }); y -= 15; } } fs.writeFileSync(path.join(sub(), `report-${i}.pdf`), await d.save()); }
  for (let i = 0; i < 80; i++, k++){ const a = rnd() * 255, b = rnd() * 255, w = 320, h = 240; fs.writeFileSync(path.join(sub(), `photo-${i}.png`), png(w, h, (x, y) => [(x * a / w) | 0, (y * b / h) | 0, ((x ^ y) & 255) * (i % 3 === 0 ? 1 : .5) | 0])); }
  fs.writeFileSync(path.join(dir, 'done'), String(k)); console.log('folder', k, 'files'); }
async function ocr(){ const dir = path.join(out, 'ocr-50'); if (fs.existsSync(path.join(dir, 'img-49.png'))) return; fs.mkdirSync(dir, { recursive: true }); seed = 50;
  const { chromium } = require('playwright'); const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 900, height: 500 } });
  const AR = ['تلتزم الإدارة بحماية البيانات الشخصية للموظفين', 'يجب مراجعة صلاحيات الوصول كل ثلاثة أشهر', 'التدريب إلزامي لجميع الموظفين الجدد', 'يبلغ عن الحوادث خلال اثنتين وسبعين ساعة'];
  for (let i = 0; i < 50; i++){ const ar = i % 2 === 0, lines = Array.from({ length: 6 }, () => ar ? pick(AR) : sentence());
    await p.setContent(`<body style="margin:30px;background:#fff;color:#111;font:24px sans-serif" dir="${ar ? 'rtl' : 'ltr'}">${lines.map(l => `<p>${l}</p>`).join('')}</body>`);
    await p.screenshot({ path: path.join(dir, `img-${i}.png`) }); }
  await b.close(); console.log('ocr images'); }
(async () => { await pdf(); await docx(100, path.join(out, 'doc-100p.docx')); console.log('docx'); await folder(); await ocr(); })();
