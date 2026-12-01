// Web page checks (src/modules/61-web.js). Needs a DOM parser under Node:
// Run: NODE_PATH=<dir with linkedom> node tests/web.test.js   (npm install linkedom)
const { ok, done } = require('./helpers');
let L; try { L = require('linkedom'); } catch (_) { console.log('linkedom not installed: skipped'); process.exit(0); }
global.DOMParser = L.DOMParser;
const W = require('../src/modules/61-web.js');
const st = (p, g, id) => (p.web[g].find(c => c.id === id) || {}).status;

const AR = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>وزارة الاختبار - الخدمات الإلكترونية</title>
<meta name="description" content="صفحة تجريبية لخدمات الوزارة الإلكترونية تشرح طريقة التقديم والمتطلبات بالتفصيل للمستفيدين.">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="canonical" href="https://moe.example.sa/services">
<meta property="og:title" content="خدمات"><meta property="og:description" content="وصف"><meta property="og:image" content="https://moe.example.sa/a.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"GovernmentOrganization","name":"x"}</script></head>
<body><nav><a href="/">الرئيسية</a></nav><main><h1>الخدمات</h1><h2>التقديم</h2><p>اقرأ الشروط قبل التقديم.</p><ul><li>البند الأول</li><li>البند الثاني</li></ul>
<h3>المتطلبات</h3><table><tr><th>المستند</th><th>إلزامي</th></tr><tr><td>الهوية</td><td>نعم</td></tr></table>
<img src="logo.png" alt="شعار الوزارة"><img src="line.png" alt="">
<a href="/privacy">سياسة الخصوصية</a> <a href="https://other.example.com" target="_blank" rel="noopener">موقع شريك</a>
<form action="https://moe.example.sa/apply" method="post"><label for="e">البريد</label><input id="e" type="email" name="email"><label>رقم الهوية <input name="national_id"></label></form>
<iframe src="https://maps.example.com" title="خريطة الموقع"></iframe><div id="cookie-banner">نستخدم ملفات تعريف الارتباط</div></main>
<footer>تذييل</footer></body></html>`;
const EN = `<!-- saved from url=(0027)http://shop.example.com/  --><html><head><meta name="viewport" content="width=device-width,user-scalable=no">
<meta name="robots" content="noindex,nofollow"><script async src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>
<script src="https://connect.facebook.net/en_US/fbevents.js"></script><script>(function(){var s='https://static.hotjar.com/c/hotjar-1.js';})()</script>
<script type="application/ld+json">{bad json</script></head><body>
<h1>Shop</h1><h1>Sale</h1><h4>Deep</h4><p>Call +966 50 123 4567 or write to owner@shop.example.com today.</p>
<img src="http://cdn.example.com/x.jpg"><a href="/x">click here</a><a href="/y"></a><a href="https://ext.example.org" target="_blank">partner</a>
<button onclick="buy()">Buy</button><a href="javascript:void(0)">اضغط هنا</a>
<form action="http://shop.example.com/login"><input type="password" name="pw"><input type="tel" placeholder="Phone"></form>
<table><tr><td>a</td><td>b</td></tr></table><iframe src="https://www.youtube.com/embed/x"></iframe>
<img src="https://www.facebook.com/tr?id=1&ev=PageView" width="1" height="1"></body></html>`;

const a = W.fromHTML(AR, '', 'ar.html'), e = W.fromHTML(EN, '', 'en.html');
ok('doc kind', a.kind === 'صفحة ويب' && a.name === 'ar.html');
ok('blocks: headings, paras, list, nav/footer stripped', a.blocks.some(b => b.t === 'h' && b.level === 1 && b.text === 'الخدمات') && a.blocks.some(b => b.text === 'البند الثاني') && !a.blocks.some(b => /تذييل|الرئيسية/.test(b.text)));
ok('table extracted', a.tables.length === 1 && a.tables[0].rows[1][0] === 'الهوية');
ok('meta', a.web.lang === 'ar' && a.web.canonical === 'https://moe.example.sa/services' && /وزارة/.test(a.web.title));
ok('links internal/external via canonical', a.web.links.find(l => l.text === 'سياسة الخصوصية').internal && !a.web.links.find(l => l.text === 'موقع شريك').internal);
ok('saved-from url', e.web.url === 'http://shop.example.com/' && e.web.urlSource === 'saved');
const pairs = [['a11y','lang','pass','fail'],['a11y','title','pass','fail'],['a11y','h1','pass','warn'],['a11y','hord','pass','warn'],['a11y','alt','pass','fail'],
 ['a11y','ltext','pass','fail'],['a11y','labels','pass','fail'],['a11y','th','pass','warn'],['a11y','iframe','pass','fail'],['a11y','zoom','pass','fail'],
 ['seo','stitle','pass','fail'],['seo','sdesc','pass','warn'],['seo','canon','pass','warn'],['seo','robots','pass','warn'],['seo','og','pass','warn'],['seo','ld','pass','fail'],
 ['privacy','trk','pass','warn'],['privacy','ppl','pass','fail'],['privacy','cookie','pass','warn'],['privacy','pform','pass','fail'],['privacy','expose','pass','warn'],
 ['security','mixed','pass','warn'],['security','blank','pass','warn'],['security','inline','pass','warn'],['security','pwhttp','na','fail']];
for (const [g, id, pa, pe] of pairs){ ok(`ar ${id}=${pa} (got ${st(a,g,id)})`, st(a, g, id) === pa); ok(`en ${id}=${pe} (got ${st(e,g,id)})`, st(e, g, id) === pe); }
ok('decorative alt counted separately', /زخرفية \(alt فارغ\): 1/.test(a.web.a11y.find(c => c.id === 'alt').e));
ok('vague arabic link', /اضغط هنا/.test(e.web.a11y.find(c => c.id === 'ltext').e));
ok('trackers', ['Google Tag Manager', 'Meta Pixel', 'Hotjar'].every(t => e.web.trackers.includes(t)) && a.web.trackers.length === 0);
ok('national id + email form', a.web.forms[0].nationalId === 1 && a.web.forms[0].email === 1 && a.web.forms[0].https === true);
ok('http form password', e.web.forms[0].password === 1 && e.web.forms[0].https === false && e.web.forms[0].phone === 1);
ok('trackerOf', W.trackerOf('https://mc.yandex.ru/metrika/tag.js') === 'Yandex Metrica' && W.trackerOf('https://snap.licdn.com/li.lms-analytics/insight.min.js') === 'LinkedIn Insight' && W.trackerOf('https://notgoogle-analytics.com.evil') === null && W.TRACKERS.length >= 60);
ok('given https url mixed = fail', st(W.fromHTML(EN, 'https://shop.example.com/', 'x'), 'security', 'mixed') === 'fail');
ok('normURL', W.normURL('example.com/a').href === 'https://example.com/a' && W.normURL('ftp://x') === null && W.normURL('javascript:alert(1)') === null);
const fl = (n, p) => ({ name: n, relPath: p || n });
ok('savedPageSet', W.savedPageSet([fl('a.html'), fl('x.js', 'a_files/x.js'), fl('p.png', 'a_files/p.png')]).length === 1 && W.savedPageSet([fl('a.html'), fl('data.xlsx')]) === null && W.savedPageSet([fl('a.csv')]) === null);
done();
