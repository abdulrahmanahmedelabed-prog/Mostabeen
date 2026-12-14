// Prints a before/after Markdown table from two result files of run.js.
// Usage: node tools/bench/table.js <result-before.json> <result-after.json>
const fs = require('fs'); const [a, b] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const s = x => x == null ? '—' : (x / 1000).toFixed(2) + ' ث';
const L = { csv100k: 'استبانة 100 ألف صف CSV', xlsx100k: 'استبانة 100 ألف صف XLSX', csv500k: 'استبانة 500 ألف صف CSV', xlsx500k: 'استبانة 500 ألف صف XLSX', pdf300: 'PDF نصي 300 صفحة', docx100: 'DOCX من 100 صفحة', folder2000: 'مجلد مختلط 2,000 ملف', ocr50: '50 صورة للتعرّف الضوئي' };
console.log('| الحالة | أول نتيجة (قبل → بعد) | كل النتائج (قبل → بعد) | أطول مهمة على الخيط الرئيسي (قبل → بعد) | مهام > 100 م.ث (قبل → بعد) | ذروة الذاكرة (قبل → بعد) |');
console.log('|---|---|---|---|---|---|');
for (const k of Object.keys(L)){ const x = a[k], y = b[k]; if (!x && !y) continue; const g = (o, f) => o && !o.error ? f(o) : (o && o.error ? 'خطأ' : '—');
  console.log(`| ${L[k]} | ${g(x, o => s(o.first ?? o.full))} → ${g(y, o => s(o.first ?? o.full))} | ${g(x, o => s(o.full))} → ${g(y, o => s(o.full))} | ${g(x, o => o.longTasks ? o.longTasks.max + ' م.ث' : '—')} → ${g(y, o => o.longTasks ? o.longTasks.max + ' م.ث' : '—')} | ${g(x, o => o.longTasks ? o.longTasks.over100 : '—')} → ${g(y, o => o.longTasks ? o.longTasks.over100 : '—')} | ${g(x, o => o.peakHeapMB + ' م.ب')} → ${g(y, o => o.peakHeapMB + ' م.ب')} |`); }
if (a.startup && b.startup) console.log(`\nبدء التشغيل (الوسيط من 5): جاهزية الواجهة ${a.startup.interactive} → ${b.startup.interactive} م.ث، حدث load ${a.startup.load} → ${b.startup.load} م.ث.`);
for (const k of ['csv100k', 'pdf300', 'folder2000']) if (a[k] && b[k] && a[k].tabs && b[k].tabs){ const ids = Object.keys(b[k].tabs); console.log(`\nزمن عرض كل تبويب أول مرة — ${L[k]} (م.ث، قبل → بعد): ` + ids.map(t => `${t} ${a[k].tabs[t] ?? '—'}→${b[k].tabs[t]}`).join('، ')); }
