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
// rev2 regressions: one vendor counted once; inline mentions use the domain boundary rule
{ const pg = W.fromHTML('<html lang="ar"><head><title>خبر</title><script>!function(){}(window,"https://connect.facebook.net/en_US/fbevents.js");var u="https://notgoogle-analytics.com/x";</script></head><body><p>نص</p></body></html>', '', 'n.html');
  ok('rev2 meta once', JSON.stringify(pg.web.trackers) === JSON.stringify(['Meta Pixel']));
  ok('rev2 inline boundary', !pg.web.trackers.includes('Google Analytics')); }
// rev2: contrast maths (reference values from python, WCAG 2.2 relative luminance formula)
{ const { close } = require('./helpers');
  close('rev2 ratio black/white', W.ratio([0, 0, 0], [255, 255, 255]), 21, 1e-9);
  close('rev2 ratio #777/white', W.ratio([119, 119, 119], [255, 255, 255]), 4.478089453577214, 1e-9);
  close('rev2 ratio #767676/white', W.ratio([118, 118, 118], [255, 255, 255]), 4.542224959605253, 1e-9);
  close('rev2 ratio blue/yellow', W.ratio([0, 0, 255], [255, 255, 0]), 8.00163666121113, 1e-9);
  ok('rev2 parse rgba', JSON.stringify(W.parseColor('rgba(10, 20, 30, 0.5)')) === '[10,20,30,0.5]');
  ok('rev2 blend half black on white', JSON.stringify(W.blend([0, 0, 0, 0.5], [255, 255, 255, 1])) === '[127.5,127.5,127.5,1]');
  ok('rev2 large text', W.isLarge(24, 400) && W.isLarge(18.67, 700) && !W.isLarge(18.67, 400) && !W.isLarge(16, 700));
  ok('rev2 contrast check fail', W.contrastCheck({ checked: 3, unknown: 0, fail: [{ sel: 'p', ratio: 2.1, need: 4.5, text: 'x' }] }).status === 'fail');
  ok('rev2 contrast check pass', W.contrastCheck({ checked: 3, unknown: 1, fail: [] }).status === 'pass'); }
// rev2: keyboard and focus (positive and negative fixtures)
{ const bad = W.fromHTML('<html lang="ar"><head><title>اختبار لوحة المفاتيح</title></head><body>' + '<a href="/x">رابط</a>'.repeat(16) + '<div onclick="go()">افتح</div><button></button><input tabindex="3" aria-label="بحث"><main><p>نص</p></main></body></html>', '', 'k.html');
  ok('rev2 positive tabindex warn', st(bad, 'a11y', 'tabidx') === 'warn');
  ok('rev2 unnamed button fail', st(bad, 'a11y', 'iname') === 'fail');
  ok('rev2 click-only div fail', st(bad, 'a11y', 'kbd') === 'fail');
  ok('rev2 no skip link on long page warn', st(bad, 'a11y', 'skip') === 'warn');
  ok('rev2 dom source unknown', bad.web.domSource.kind === 'unknown');
  const good = W.fromHTML('<!-- saved from url=(0022)https://ex.sa/page -->\n<html lang="ar"><head><title>اختبار جيد للوحة المفاتيح</title></head><body><a href="#main">تخطَّ إلى المحتوى</a>' + '<a href="/x">رابط</a>'.repeat(16) + '<button>إرسال</button><div role="button" tabindex="0" onclick="go()">افتح</div><main id="main"><p>نص</p></main></body></html>', '', 'g.html');
  ok('rev2 tabindex pass', st(good, 'a11y', 'tabidx') === 'pass');
  ok('rev2 named controls pass', st(good, 'a11y', 'iname') === 'pass');
  ok('rev2 kbd pass', st(good, 'a11y', 'kbd') === 'pass');
  ok('rev2 skip link pass', st(good, 'a11y', 'skip') === 'pass');
  ok('rev2 dom source rendered', good.web.domSource.kind === 'rendered');
  ok('rev2 dom source fetched', W.fromHTML('<html><body><p>x</p></body></html>', 'https://ex.sa/', '').web.domSource.kind === 'source');
  ok('rev2 html not serialised', !('html' in JSON.parse(JSON.stringify(good.web)))); }
{ // secrets in the page source and links to internal hosts
  const lk = W.fromHTML('<html lang="ar"><body><p>نص</p><a href="http://intranet.local/admin">لوحة</a><script>var apiKey="sk-test-1234567";</script></body></html>', 'https://ex.sa/', '');
  ok('secret in inline script fails', st(lk, 'security', 'secret') === 'fail');
  ok('internal host link warns', st(lk, 'security', 'intranet') === 'warn');
  const cl = W.fromHTML('<html lang="ar"><body><p>نص</p><a href="https://ex.sa/a">a</a><script>var mode="dark";</script></body></html>', 'https://ex.sa/', '');
  ok('clean page passes both', st(cl, 'security', 'secret') === 'pass' && st(cl, 'security', 'intranet') === 'pass'); }
done();
