const { ok, close, done } = require('./helpers');
const M = require('../src/modules/50-improve.js');
const { T, B, improve, niceScale, tableCharts, chartSVG, parseNum, missingMeta, digitMajority, longSentences } = M;
const t = (rule, s, ctx) => T[rule](s, ctx);
const eq = (name, got, want) => ok(`${name}: got «${got}» want «${want}»`, got === want);

// spaces
eq('spaces collapse', t('spaces', 'مرحبا   بك')[0], 'مرحبا بك');
eq('space before punct ar', t('spaces', 'مرحبا ، بك')[0], 'مرحبا، بك');
eq('space before punct latin', t('spaces', 'Hello , world')[0], 'Hello, world');
eq('spaces untouched', t('spaces', 'نص سليم.')[1], 0);
// arabic punctuation
eq('comma ar', t('arpunct', 'التعليم,الصحة')[0], 'التعليم،الصحة');
eq('semicolon ar', t('arpunct', 'أولاً; ثانياً')[0], 'أولاً؛ ثانياً');
eq('question ar', t('arpunct', 'هل حضرت?')[0], 'هل حضرت؟');
eq('number comma kept', t('arpunct', 'المبلغ 1,250,000 ريال')[0], 'المبلغ 1,250,000 ريال');
eq('latin comma kept', t('arpunct', 'apples, pears')[0], 'apples, pears');
eq('url kept', t('arpunct', 'راجع https://ex.com/a?b=1,2 هنا')[0], 'راجع https://ex.com/a?b=1,2 هنا');
eq('email kept', t('arpunct', 'راسل a,b@x.com فوراً')[1], 0);
eq('latin question kept', t('arpunct', 'Is it ok?')[0], 'Is it ok?');
// space after
eq('space after ar comma', t('spaceafter', 'التعليم،الصحة')[0], 'التعليم، الصحة');
eq('decimal untouched', t('spaceafter', 'النسبة 3.5 بالمئة')[1], 0);
eq('abbrev untouched', t('spaceafter', 'د.أحمد')[1], 0);
eq('latin space after', t('spaceafter', 'one,two')[0], 'one, two');
eq('domain untouched', t('spaceafter', 'زر example.com اليوم')[1], 0);
// tatweel / invisibles
eq('tatweel', t('tatweel', 'الســـلام')[0], 'السلام');
eq('zwsp', t('tatweel', 'كلمة​أخرى')[0], 'كلمةأخرى');
eq('zwnj between ar kept', t('tatweel', 'می‌خواهم')[1], 0);
eq('stray zwnj', t('tatweel', 'abc‌ ')[0], 'abc ');
// doubled
eq('doubled !!', t('doubled', 'رائع!!')[0], 'رائع!');
eq('doubled ،،', t('doubled', 'أ،، ب')[0], 'أ، ب');
eq('ellipsis kept', t('doubled', 'وهكذا...')[0], 'وهكذا...');
eq('two dots', t('doubled', 'انتهى..')[0], 'انتهى.');
eq('version kept', t('doubled', 'v1.2.3')[1], 0);
// digits
eq('digits off by default', t('digits', 'عام 2024 و٢٠٢٣', {})[1], 0);
eq('digits to west', t('digits', 'عام ٢٠٢٣', { digitTarget: 'west' })[0], 'عام 2023');
eq('digits to ar', t('digits', 'عام 2023', { digitTarget: 'ar' })[0], 'عام ٢٠٢٣');
eq('digits ar keeps latin-bound', t('digits', 'ISO27001 و A4', { digitTarget: 'ar' })[0], 'ISO27001 و A4');
eq('digits url kept', t('digits', 'www.x2.com', { digitTarget: 'ar' })[1], 0);
eq('majority', digitMajority([{ text: '١٢٣ و 4' }]), 'ar');
eq('majority none', digitMajority([{ text: '123' }]), null);

// block rules
const it = bs => bs.map((b, i) => ({ b: Object.assign({}, b), src: i }));
let r = B.emptyh(it([{ t: 'h', text: '  —  ' }, { t: 'h', text: 'مقدمة' }]));
ok('emptyh', r.n === 1 && r.items.length === 1);
r = B.dups(it([{ t: 'p', text: 'هذه فقرة طويلة بما يكفي لاعتبارها مكررة في المستند كله.' }, { t: 'p', text: 'هذه فقرة طويلة بما يكفي لاعتبارها مكررة في المستند كله.' }, { t: 'p', text: 'قصيرة' }, { t: 'p', text: 'قصيرة' }]));
ok('dups removes long only', r.n === 1 && r.items.length === 3);
r = B.hlevels(it([{ t: 'h', level: 1, text: 'أ' }, { t: 'h', level: 3, text: 'ب' }, { t: 'h', level: 1, text: 'ج' }]));
ok('hlevels', r.n === 1 && r.items[1].b.level === 2 && r.items[2].b.level === 1);
r = B.join(it([{ t: 'p', text: 'يجب على جميع الموظفين الالتزام بالسياسة المعتمدة في الإدارة' }, { t: 'p', text: 'وفق الإجراءات.' }]), { kind: 'PDF' });
ok('join pdf mid-sentence', r.n === 1 && r.items.length === 1);
r = B.join(it([{ t: 'p', text: 'يجب على جميع الموظفين الالتزام بالسياسة المعتمدة في الإدارة' }, { t: 'p', text: 'وفق الإجراءات.' }]), { kind: 'Word' });
ok('join word not arabic', r.n === 0);
r = B.join(it([{ t: 'p', text: 'انتهت الجملة هنا تماماً بلا شك.' }, { t: 'p', text: 'وبدأت أخرى.' }]), { kind: 'PDF' });
ok('join keeps sentence end', r.n === 0);
r = B.join(it([{ t: 'p', text: 'The committee reviewed the' }, { t: 'p', text: 'budget in detail.' }]), {});
ok('join latin lowercase', r.n === 1);

// long sentences / meta
const longS = Array(40).fill('كلمة').join(' ') + '.';
ok('long sentence', longSentences([{ t: 'p', text: longS + ' قصيرة هنا.' }]).length === 1);
const filler = Array(160).fill('نص').join(' ');
ok('meta all missing', missingMeta(it([{ t: 'p', text: filler }])).length === 3);
ok('meta owner present', missingMeta(it([{ t: 'p', text: filler + ' مالك الوثيقة إدارة الجودة وتاريخ المراجعة القادمة 2025' }])).length === 0);
ok('meta short skipped', missingMeta(it([{ t: 'p', text: 'قصير' }])).length === 0);

// parse / scale / charts (references computed by hand: nice steps 1-2-5)
ok('parseNum', parseNum('1,250').v === 1250 && parseNum('٤٥٪').pct && parseNum('abc') === null && parseNum('1,25') === null);
let sc = niceScale(0, 87); ok('scale 0-87', sc.lo === 0 && sc.hi === 100 && sc.step === 20 && sc.ticks.length === 6);
sc = niceScale(-12, 30); ok('scale neg', sc.lo === -20 && sc.hi === 30 && sc.step === 10);
sc = niceScale(0.1, 0.43); ok('scale frac', sc.hi === 0.5 && sc.step === 0.1);
const table = { rows: [['الإدارة', 'الموظفون', 'الرضا %'], ['المالية', '40', '70%'], ['الموارد', '25', '82%'], ['التقنية', '60', '64%'], ['الإجمالي', '125', '72%']] };
const specs = tableCharts(table);
ok('two charts (count vs pct)', specs.length === 2 && !specs[0].pct && specs[1].pct);
ok('total row dropped', specs[0].labels.length === 3 && specs[0].notes.length === 1);
const svg = chartSVG(specs[0]);
ok('svg root', /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/.test(svg) && svg.endsWith('</svg>') && /role="img"/.test(svg) && /<title>/.test(svg) && /<desc>/.test(svg));
const plot = +svg.match(/data-improve-plot="([\d.]+)"/)[1], hi = +svg.match(/data-improve-hi="([\d.]+)"/)[1];
const bars = [...svg.matchAll(/data-improve-v="([\d.-]+)" data-improve-w="([\d.]+)"/g)].map(m => [+m[1], +m[2]]);
ok('3 bars', bars.length === 3);
bars.forEach(([v, w]) => close('bar width ∝ value ' + v, w, v / hi * plot, 1e-3));
ok('explicit fills', (svg.match(/fill="#/g) || []).length >= 3);
ok('value labels', svg.includes('>40<') && svg.includes('>60<'));
const g3 = tableCharts({ rows: [['x', 'a', 'b', 'c', 'd'], ['p', '1', '2', '3', '4'], ['q', '2', '3', '4', '5']] });
ok('max 3 series per chart', g3[0].series.length === 3 && g3[1].series.length === 1);
ok('xss escaped', !chartSVG(tableCharts({ rows: [['<b>', 'n'], ['<img src=x onerror=alert(1)>', '1'], ['b', '2']] })[0]).includes('<img'));
ok('no label col -> none', tableCharts({ rows: [['a'], ['1'], ['2']] }).length === 0);

// apply / revert round trip
const orig = { name: 'سياسة.docx', kind: 'Word', blocks: [{ t: 'h', level: 1, text: 'السياسة' }, { t: 'h', level: 3, text: 'النطاق' }, { t: 'p', text: 'تسري هذه   السياسة على الموظفين,والمتعاقدين.' }, { t: 'h', text: '' }], tables: [Object.assign({ at: 2 }, table)], images: [{ alt: '', src: '' }], pages: null, meta: null };
const frozen = JSON.stringify(orig);
const res = improve(orig, {});
eq('original untouched', JSON.stringify(orig), frozen);
ok('new object', res.doc !== orig && res.doc.blocks !== orig.blocks && res.doc.improvedFrom === 'سياسة.docx');
eq('name', res.doc.name, 'سياسة (محسَّن).docx');
eq('text fixed', res.doc.blocks.find(b => b.t === 'p').text, 'تسري هذه السياسة على الموظفين، والمتعاقدين.');
ok('empty heading gone & level fixed', res.doc.blocks.filter(b => b.t === 'h').length === 2 && res.doc.blocks[1].level === 2);
ok('table kept', res.doc.tables.length === 1 && res.doc.tables[0].rows[1][0] === 'المالية');
ok('counts', res.log.total >= 4 && res.log.counts.emptyh === 1 && res.log.counts.hlevels === 1);
const res2 = improve(orig, { rules: Object.fromEntries(M.RULES.map(r => [r.id, false])), gaps: { summary: false, sections: false, meta: false } });
ok('all off = no change', res2.log.total === 0 && res2.doc.blocks.length === 4);
const html = M.toHTML(res.doc, res.log);
ok('html rtl + chart + log', html.includes('dir="rtl"') && html.includes('<svg') && html.includes('سجل التحسينات') && !/cdn|https:\/\/(?!www\.w3)/.test(html));
ok('md', M.toMarkdown(res.doc).includes('## النطاق') && M.toMarkdown(res.doc).includes('| المالية |'));
ok('txt', M.toText(res.doc).includes('المتعاقدين'));
// gaps on long unstructured text
const para = i => `الفقرة ${i} تتحدث عن التدريب والتطوير المهني للموظفين في المؤسسة وتعرض خطط التدريب السنوية ومؤشرات الأداء المرتبطة بها بالتفصيل الكافي للقارئ.`;
const long = { name: 'n.txt', kind: 'Text', blocks: Array.from({ length: 40 }, (_, i) => ({ t: 'p', text: para(i) })), tables: [] };
const rl = improve(long, { keyS: [para(1), para(2)] });
ok('suggested headings', rl.doc.blocks.some(b => b.t === 'h' && b.text.endsWith('(عنوان مقترح)')));
ok('summary added', rl.doc.blocks.some(b => b.text === M.SUMMARY_HEAD));
ok('meta placeholders', rl.doc.blocks.some(b => b.text === '[يُستكمل: تاريخ المراجعة]'));
ok('generated flagged', rl.doc.blocks.filter(b => b.gen).every(b => b.gen === true));
// rev2 regression: the digit rule never splits or half-converts dotted tokens
eq('rev2 IP kept', t('digits', 'IP 192.168.1.1 هنا', { digitTarget: 'ar' })[0], 'IP 192.168.1.1 هنا');
eq('rev2 version kept', t('digits', 'الإصدار 2.0.1', { digitTarget: 'ar' })[0], 'الإصدار 2.0.1');
eq('rev2 v1..2 kept', t('digits', 'v1..2', { digitTarget: 'ar' })[0], 'v1..2');
eq('rev2 decimal whole', t('digits', 'رقم 3.14', { digitTarget: 'ar' })[0], 'رقم ٣.١٤');
eq('rev2 date whole', t('digits', 'في 2024-01-05', { digitTarget: 'ar' })[0], 'في ٢٠٢٤-٠١-٠٥');
{ const q = 'قال تعالى: ﴿وَمَا تَوْفِيقِى إِلَّا بِٱللَّهِ ۚ عَلَيْهِ تَوَكَّلْتُ﴾ بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';
  ok('rev2 quranic untouched by all text rules', M.RULES.filter(r => r.text).every(r => r.text(q, { digitTarget: 'ar' })[0] === q)); }
{ const u = 'زر https://example.gov.sa/a,b?x=1;y=2 وراسل info@moe.gov.sa';
  ok('rev2 url/email untouched', M.RULES.filter(r => r.text).every(r => { const o = r.text(u, { digitTarget: 'ar' })[0]; return o.includes('https://example.gov.sa/a,b?x=1;y=2') && o.includes('info@moe.gov.sa'); })); }
done();
