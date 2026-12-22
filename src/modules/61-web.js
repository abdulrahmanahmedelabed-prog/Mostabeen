// تحليل صفحات الويب: يقرأ صفحة HTML محفوظة (دون إنترنت) أو يجلب رابطاً كتبه المستخدم (بعد إخباره) ويستخرج المحتوى،
// ويفحص الإتاحة (مستمدة من WCAG 2.2) ومحركات البحث والخصوصية وأمان الترميز. الفحص آلي للترميز فقط: لا يشغّل السكربتات
// ولا يرى التباين اللوني أو سلوك لوحة المفاتيح، ولا يغني عن مراجعة يدوية.
(function(){
  /* ================= tracker / analytics / ad domains ================= */
  const TRACKERS = [
    ['google-analytics.com','Google Analytics'],['googletagmanager.com','Google Tag Manager'],['analytics.google.com','Google Analytics'],
    ['doubleclick.net','Google DoubleClick'],['googlesyndication.com','Google AdSense'],['googleadservices.com','Google Ads'],['adservice.google.com','Google Ads'],
    ['google.com/recaptcha','Google reCAPTCHA'],['connect.facebook.net','Meta Pixel'],['facebook.com/tr','Meta Pixel'],['facebook.net','Meta'],
    ['hotjar.com','Hotjar'],['hotjar.io','Hotjar'],['clarity.ms','Microsoft Clarity'],['bat.bing.com','Microsoft Advertising'],
    ['analytics.tiktok.com','TikTok Pixel'],['tiktok.com/i18n/pixel','TikTok Pixel'],['sc-static.net','Snap Pixel'],['tr.snapchat.com','Snap Pixel'],
    ['snap.licdn.com','LinkedIn Insight'],['px.ads.linkedin.com','LinkedIn Insight'],['ads-twitter.com','X (Twitter) Ads'],['static.ads-twitter.com','X (Twitter) Ads'],
    ['analytics.twitter.com','X (Twitter) Analytics'],['t.co/i/adsct','X (Twitter) Ads'],['mc.yandex.ru','Yandex Metrica'],['mc.yandex.com','Yandex Metrica'],
    ['yandex.ru/metrika','Yandex Metrica'],['segment.com','Segment'],['segment.io','Segment'],['cdn.mxpnl.com','Mixpanel'],['mixpanel.com','Mixpanel'],
    ['amplitude.com','Amplitude'],['heap.io','Heap'],['heapanalytics.com','Heap'],['fullstory.com','FullStory'],['mouseflow.com','Mouseflow'],
    ['crazyegg.com','Crazy Egg'],['luckyorange.com','Lucky Orange'],['inspectlet.com','Inspectlet'],['newrelic.com','New Relic'],['nr-data.net','New Relic'],
    ['quantserve.com','Quantcast'],['scorecardresearch.com','Comscore'],['criteo.com','Criteo'],['criteo.net','Criteo'],['taboola.com','Taboola'],
    ['outbrain.com','Outbrain'],['adnxs.com','Xandr (AppNexus)'],['rubiconproject.com','Rubicon'],['pubmatic.com','PubMatic'],['amazon-adsystem.com','Amazon Ads'],
    ['adsrvr.org','The Trade Desk'],['moatads.com','Moat'],['hubspot.com','HubSpot'],['hs-analytics.net','HubSpot'],['hs-scripts.com','HubSpot'],
    ['matomo.cloud','Matomo Cloud'],['statcounter.com','StatCounter'],['pinimg.com/ct','Pinterest Tag'],['ct.pinterest.com','Pinterest Tag'],
    ['cdn.branch.io','Branch'],['app-measurement.com','Firebase Analytics'],['onesignal.com','OneSignal'],['intercom.io','Intercom'],['tawk.to','Tawk.to'],
    ['zopim.com','Zendesk Chat'],['optimizely.com','Optimizely'],['vwo.com','VWO'],['addthis.com','AddThis'],['sharethis.com','ShareThis'],['disqus.com','Disqus'],
  ];
  const trackerOf = s => { s = String(s || '').toLowerCase(); for (const [d, n] of TRACKERS){ const i = s.indexOf(d); if (i >= 0 && (i === 0 || /[./:\s"'(]/.test(s[i - 1]))) return n; } return null; };

  /* ================= helpers ================= */
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const VAGUE = /^(اضغط|انقر|إضغط|أنقر)\s*(هنا)?$|^(هنا|المزيد|اقرأ المزيد|إقرأ المزيد|للمزيد|التفاصيل|المزيد من التفاصيل|اضغط هنا|انقر هنا|هذا الرابط|رابط|click here|click|here|read more|more|learn more|link|this link|details|more info|go)[.…!:\s]*$/i;
  const PRIV = /privacy|خصوصية|الخصوصية|حماية البيانات|data[- ]protection/i;
  const COOKIE = /cookie|الكوكيز|ملفات تعريف الارتباط|ملفات الارتباط|consent|onetrust|cookiebot|cookieyes|usercentrics|didomi|quantcast choice|osano|termly/i;
  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const PHONE = /(?:\+|00)\d{1,3}[\s-]?\d{1,4}(?:[\s-]?\d{2,4}){2,3}|\b0\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b|\b05\d{8}\b/g;
  const NATID = /national|nid|iqama|ssn|social.?security|passport|هوية|الهوية|السجل المدني|إقامة|اقامة|جواز/i;
  const PHONEF = /phone|mobile|tel\b|gsm|msisdn|جوال|هاتف|الجوال|الهاتف|رقم الجوال/i;
  const EMAILF = /e-?mail|بريد/i;
  const mask = v => v.length <= 4 ? '••••' : v.slice(0, 2) + '•'.repeat(Math.min(8, v.length - 4)) + v.slice(-2);
  const C = (id, group, t, status, e, std) => ({ id, group, t, status, e, standard: std || '' });
  const safeURL = (h, base) => { try { return base ? new URL(h, base) : new URL(h); } catch (_) { return null; } };
  const attr = (el, k) => (el.getAttribute && el.getAttribute(k)) || '';
  const textOf = el => clean(el.textContent);

  // Accessible name of a link: text, aria-label, img alt, title.
  function linkName(a){
    const al = clean(attr(a, 'aria-label')); if (al) return al;
    let t = textOf(a); if (t) return t;
    const imgs = [...a.querySelectorAll('img[alt]')].map(i => clean(attr(i, 'alt'))).filter(Boolean); if (imgs.length) return imgs.join(' ');
    return clean(attr(a, 'title'));
  }

  /* ================= fromHTML ================= */
  function parse(html){
    const P = typeof DOMParser !== 'undefined' ? DOMParser : (typeof global !== 'undefined' && global.DOMParser);
    if (!P) throw new Error('DOMParser unavailable');
    return new P().parseFromString(String(html || ''), 'text/html');
  }

  function fromHTML(html, url, name){
    html = String(html || '');
    const dom = parse(html);
    const savedFrom = (html.slice(0, 4000).match(/<!--\s*saved from url=\(\d+\)\s*(https?:\/\/[^\s>]+?)\s*-->/i) || [])[1] || '';
    const q = s => [...dom.querySelectorAll(s)];
    const meta = k => { const m = dom.querySelector(`meta[name="${k}" i], meta[property="${k}" i]`) || q('meta').find(x => (attr(x, 'name') || attr(x, 'property')).toLowerCase() === k); return m ? clean(attr(m, 'content')) : ''; };
    const canonical = clean(attr(q('link[rel]').find(l => attr(l, 'rel').toLowerCase().split(/\s+/).includes('canonical')) || { getAttribute: () => '' }, 'href'));
    const baseEl = dom.querySelector('base[href]');
    const pageURL = safeURL(url || '') || safeURL(savedFrom) || null;
    const urlSource = url ? 'given' : savedFrom ? 'saved' : '';
    const base = (pageURL && (safeURL(attr(baseEl || { getAttribute: () => '' }, 'href'), pageURL.href) || pageURL)) || safeURL(canonical) || safeURL(meta('og:url')) || null;
    const host = base ? base.hostname.replace(/^www\./, '') : '';
    const pageProto = pageURL ? pageURL.protocol : '';
    const res = h => { h = String(h || '').trim(); if (!h) return null; return base ? safeURL(h, base.href) : safeURL(h); };
    const title = clean((dom.querySelector('title') || {}).textContent);
    const htmlEl = dom.documentElement || dom.querySelector('html');
    const lang = clean(htmlEl ? attr(htmlEl, 'lang') || attr(htmlEl, 'xml:lang') : '');
    const description = meta('description');
    const robots = meta('robots');
    const viewport = meta('viewport');
    const og = {}; q('meta').forEach(m => { const p = (attr(m, 'property') || attr(m, 'name')).toLowerCase(); if (/^og:/.test(p)) og[p] = clean(attr(m, 'content')); });
    const ldTypes = [], ldBad = [];
    q('script').filter(s => /ld\+json/i.test(attr(s, 'type'))).forEach(s => { try { const j = JSON.parse(s.textContent); (Array.isArray(j) ? j : j['@graph'] || [j]).forEach(o => o && o['@type'] && ldTypes.push([].concat(o['@type']).join('/'))); if (!ldTypes.length) ldTypes.push('?'); } catch (_) { ldBad.push(1); } });
    const microdata = q('[itemscope]').length;

    /* ---- links ---- */
    const links = [], emails = new Set(), phones = new Set();
    q('a[href], area[href]').forEach(a => {
      const raw = attr(a, 'href').trim(), text = linkName(a);
      if (/^mailto:/i.test(raw)){ emails.add(decodeURIComponent(raw.slice(7).split('?')[0])); }
      if (/^tel:/i.test(raw)){ phones.add(raw.slice(4)); }
      const u = res(raw), scheme = u ? u.protocol : (/^([a-z][a-z0-9+.-]*):/i.exec(raw) || [, ''])[1].toLowerCase() + ':';
      const isWeb = u && /^https?:$/.test(u.protocol);
      const internal = isWeb ? (host ? u.hostname.replace(/^www\./, '') === host : false) : (!/^[a-z][a-z0-9+.-]*:/i.test(raw) && !raw.startsWith('//'));
      links.push({ href: u ? u.href : raw, host: u ? u.host : '', text, internal: !!internal, scheme, target: attr(a, 'target'), rel: attr(a, 'rel'), raw });
    });

    /* ---- images, scripts, iframes, stylesheets ---- */
    const images = q('img').map(i => ({ src: attr(i, 'src') || attr(i, 'data-src'), alt: i.hasAttribute('alt') ? attr(i, 'alt') : null, decorative: (i.hasAttribute('alt') && attr(i, 'alt').trim() === '') || /presentation|none/.test(attr(i, 'role')) || attr(i, 'aria-hidden') === 'true' }));
    const scripts = q('script[src]').map(s => attr(s, 'src'));
    const inlineScripts = q('script:not([src])').filter(s => !/json/i.test(attr(s, 'type')));
    const iframes = q('iframe').map(f => ({ src: attr(f, 'src'), title: clean(attr(f, 'title') || attr(f, 'aria-label')) }));
    const styles = q('link[href]').filter(l => /stylesheet|preload|icon/i.test(attr(l, 'rel'))).map(l => attr(l, 'href'));

    /* ---- trackers ---- */
    const tr = new Map(), hit = (s, where) => { const n = trackerOf(s); if (n && !tr.has(n)) tr.set(n, where); };
    scripts.forEach(s => hit(s, 'سكربت'));
    iframes.forEach(f => hit(f.src, 'إطار'));
    images.forEach(i => hit(i.src, 'صورة/بكسل'));
    q('link[href]').forEach(l => hit(attr(l, 'href'), 'رابط مسبق'));
    // Domain mentions in text: the same boundary rule as trackerOf (so «notgoogle-analytics.com» is not a hit).
    const scan = (t, where) => { t = t.toLowerCase(); for (const [d, n] of TRACKERS){ if (tr.has(n)) continue; for (let i = t.indexOf(d); i >= 0; i = t.indexOf(d, i + 1)) if (i === 0 || /[./:\s"'(]/.test(t[i - 1])){ tr.set(n, where); break; } } };
    inlineScripts.forEach(s => { const t = s.textContent || ''; if (t.length < 400000) scan(t, 'سكربت مضمَّن'); });
    q('noscript').forEach(n => scan(n.innerHTML || n.textContent || '', 'noscript'));
    // One vendor is counted once: «Meta» is dropped when «Meta Pixel» was found.
    const trackers = [...tr.keys()].filter(n => ![...tr.keys()].some(o => o !== n && o.startsWith(n + ' ')));

    /* ---- forms ---- */
    const labelFor = new Set(q('label[for]').map(l => attr(l, 'for')));
    const fieldName = el => [attr(el, 'name'), attr(el, 'id'), attr(el, 'autocomplete'), attr(el, 'placeholder'), attr(el, 'aria-label'), (el.id && labelFor.has(el.id) ? textOf(dom.querySelector(`label[for="${CSS_ESC(el.id)}"]`) || { textContent: '' }) : ''), el.closest && el.closest('label') ? textOf(el.closest('label')) : ''].join(' ');
    const ctrls = q('input, select, textarea').filter(el => !/^(hidden|submit|button|reset|image)$/i.test(attr(el, 'type')));
    const formEls = q('form');
    const forms = formEls.map(fm => {
      const action = attr(fm, 'action'), au = action ? res(action) : pageURL;
      const fs = [...fm.querySelectorAll('input, select, textarea')];
      const kinds = { password: 0, email: 0, phone: 0, nationalId: 0 };
      fs.forEach(el => { const ty = attr(el, 'type').toLowerCase(), nm = fieldName(el);
        if (ty === 'password') kinds.password++;
        else if (ty === 'email' || EMAILF.test(nm)) kinds.email++;
        else if (ty === 'tel' || PHONEF.test(nm)) kinds.phone++;
        if (ty !== 'password' && NATID.test(nm)) kinds.nationalId++; });
      return { method: (attr(fm, 'method') || 'get').toLowerCase(), action: au ? au.href : action, https: au ? au.protocol === 'https:' : null, fields: fs.length, ...kinds };
    });
    // password fields outside a <form> still count
    const loosePw = q('input[type=password i]').filter(el => !(el.closest && el.closest('form'))).length;

    /* ---- headings (whole page) ---- */
    const headings = q('h1,h2,h3,h4,h5,h6').map(h => ({ level: +h.tagName[1], text: textOf(h) }));

    /* ---- main content → blocks ---- */
    const root = dom.querySelector('main') || dom.querySelector('[role=main]') || dom.querySelector('article') || dom.body || htmlEl;
    const box = root.cloneNode(true);
    box.querySelectorAll('nav,footer,script,style,aside,noscript,template,svg,iframe,form button,[hidden],[aria-hidden="true"]').forEach(n => n.remove && n.remove());
    const blocks = [], tables = [];
    const inTable = el => { for (let p = el.parentNode; p && p !== box; p = p.parentNode) if (p.tagName && p.tagName.toUpperCase() === 'TABLE') return true; return false; };
    [...box.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,dd,dt,figcaption,pre,table')].forEach(el => {
      const tag = el.tagName.toUpperCase();
      if (tag === 'TABLE'){ if (inTable(el)) return; const rows = [...el.querySelectorAll('tr')].map(r => [...r.children].filter(c => /^T[DH]$/i.test(c.tagName)).map(textOf)).filter(r => r.some(Boolean)); if (rows.length) tables.push({ rows, at: blocks.length }); return; }
      if (inTable(el)) return;
      if (tag === 'LI' && el.querySelector('p,li,h1,h2,h3,h4,h5,h6')) return;
      if ((tag === 'BLOCKQUOTE') && el.querySelector('p')) return;
      const t = textOf(el); if (!t) return;
      if (/^H\d$/.test(tag)) blocks.push({ t: 'h', level: +tag[1], text: t }); else blocks.push({ t: 'p', text: t });
    });
    if (!blocks.some(b => b.t === 'p')){ // content in plain divs
      String(box.textContent || '').split(/\n\s*\n|\r?\n/).map(clean).filter(s => s.length > 1).slice(0, 5000).forEach(t => { if (!blocks.some(b => b.text === t)) blocks.push({ t: 'p', text: t }); });
    }
    const bodyText = clean((dom.body || htmlEl).textContent);

    /* ===================== checks ===================== */
    const a11y = [], seo = [], privacy = [], security = [];
    const W = 'WCAG 2.2';
    a11y.push(lang ? C('lang', 'a11y', 'لغة الصفحة محددة', 'pass', `lang="${lang}"`, W + ' 3.1.1') : C('lang', 'a11y', 'لغة الصفحة غير محددة', 'fail', 'لا توجد سمة lang في عنصر html، فلا تعرف قارئات الشاشة كيف تنطق النص.', W + ' 3.1.1'));
    a11y.push(title ? C('title', 'a11y', 'للصفحة عنوان', 'pass', `«${title}»`, W + ' 2.4.2') : C('title', 'a11y', 'لا عنوان للصفحة', 'fail', 'عنصر title مفقود أو فارغ.', W + ' 2.4.2'));
    const h1 = headings.filter(h => h.level === 1).length;
    a11y.push(C('h1', 'a11y', h1 === 1 ? 'عنوان رئيسي واحد (h1)' : h1 ? `${h1} عناوين رئيسية (h1)` : 'لا عنوان رئيسي (h1)', h1 === 1 ? 'pass' : h1 ? 'warn' : 'fail', h1 === 1 ? 'يوجد h1 واحد.' : h1 ? 'يُفضَّل h1 واحد يصف موضوع الصفحة.' : 'الصفحة بلا h1، فيصعب التنقل بالعناوين.', W + ' 1.3.1 / 2.4.6'));
    const skips = []; headings.forEach((h, i) => { if (i && h.level > headings[i - 1].level + 1) skips.push(`h${headings[i - 1].level} ← h${h.level} عند «${h.text.slice(0, 40)}»`); });
    a11y.push(!headings.length ? C('hord', 'a11y', 'ترتيب العناوين', 'na', 'لا عناوين في الصفحة.', W + ' 1.3.1') : skips.length ? C('hord', 'a11y', `قفز في مستويات العناوين (${skips.length})`, 'warn', skips.slice(0, 5).join('؛ '), W + ' 1.3.1') : C('hord', 'a11y', 'ترتيب العناوين متسلسل بلا قفز', 'pass', `${headings.length} عنواناً.`, W + ' 1.3.1'));
    const noAlt = images.filter(i => i.alt === null && !i.decorative), deco = images.filter(i => i.decorative).length, withAlt = images.filter(i => i.alt && i.alt.trim()).length;
    a11y.push(!images.length ? C('alt', 'a11y', 'نص بديل للصور', 'na', 'لا صور في الصفحة.', W + ' 1.1.1') : C('alt', 'a11y', noAlt.length ? `${noAlt.length} من ${images.length} صورة بلا نص بديل` : 'لكل صورة نص بديل أو وسم زخرفي', noAlt.length ? 'fail' : 'pass', `بنص بديل: ${withAlt}، زخرفية (alt فارغ): ${deco}، بلا alt: ${noAlt.length}.${noAlt.length ? ' أمثلة: ' + noAlt.slice(0, 3).map(i => i.src.split('/').pop().slice(0, 40)).join('، ') : ''} لا نحكم على جودة النص البديل نفسه.`, W + ' 1.1.1'));
    const webLinks = links.filter(l => !/^(javascript|data):$/.test(l.scheme) || l.text);
    const emptyL = links.filter(l => !l.text), vague = links.filter(l => l.text && VAGUE.test(l.text));
    a11y.push(!links.length ? C('ltext', 'a11y', 'نص الروابط', 'na', 'لا روابط.', W + ' 2.4.4') : C('ltext', 'a11y', emptyL.length || vague.length ? `روابط فارغة أو مبهمة (${emptyL.length + vague.length})` : 'نصوص الروابط واضحة', emptyL.length ? 'fail' : vague.length ? 'warn' : 'pass', `فارغة: ${emptyL.length}، مبهمة: ${vague.length}${vague.length ? ' (' + [...new Set(vague.map(l => '«' + l.text + '»'))].slice(0, 4).join('، ') + ')' : ''}، من ${webLinks.length} رابطاً.`, W + ' 2.4.4'));
    const isLabelled = el => attr(el, 'aria-label').trim() || attr(el, 'aria-labelledby').trim() || attr(el, 'title').trim() || (el.id && labelFor.has(el.id)) || (el.closest && el.closest('label'));
    const unl = ctrls.filter(el => !isLabelled(el)), phOnly = unl.filter(el => attr(el, 'placeholder').trim());
    a11y.push(!ctrls.length ? C('labels', 'a11y', 'تسميات حقول النماذج', 'na', 'لا حقول إدخال.', W + ' 1.3.1 / 3.3.2 / 4.1.2') : C('labels', 'a11y', unl.length ? `${unl.length} من ${ctrls.length} حقلاً بلا تسمية` : 'لكل حقل تسمية', unl.length ? 'fail' : 'pass', unl.length ? `منها ${phOnly.length} تعتمد على النص التوضيحي (placeholder) وحده، وهو لا يكفي.` : `${ctrls.length} حقلاً مُسمّى (label أو aria-label).`, W + ' 1.3.1 / 3.3.2 / 4.1.2'));
    const dataTables = q('table').filter(t => !/presentation|none/.test(attr(t, 'role'))), noTh = dataTables.filter(t => !t.querySelector('th'));
    a11y.push(!dataTables.length ? C('th', 'a11y', 'رؤوس الجداول', 'na', 'لا جداول.', W + ' 1.3.1') : C('th', 'a11y', noTh.length ? `${noTh.length} من ${dataTables.length} جدولاً بلا خلايا رأس (th)` : 'للجداول خلايا رأس', noTh.length ? 'warn' : 'pass', noTh.length ? 'إن كانت جداول بيانات فتحتاج th؛ وإن كانت للتخطيط فأضف role="presentation".' : `${dataTables.length} جدولاً.`, W + ' 1.3.1'));
    const ifNo = iframes.filter(f => !f.title);
    a11y.push(!iframes.length ? C('iframe', 'a11y', 'عناوين الإطارات', 'na', 'لا إطارات مضمَّنة.', W + ' 4.1.2') : C('iframe', 'a11y', ifNo.length ? `${ifNo.length} من ${iframes.length} إطاراً بلا عنوان` : 'لكل إطار عنوان', ifNo.length ? 'fail' : 'pass', ifNo.length ? 'أضف سمة title تصف محتوى الإطار.' : `${iframes.length} إطاراً.`, W + ' 4.1.2'));
    const vp = viewport.toLowerCase().replace(/\s/g, ''), maxS = (vp.match(/maximum-scale=([\d.]+)/) || [])[1], noZoom = /user-scalable=(no|0)/.test(vp) || (maxS != null && +maxS < 2);
    a11y.push(!viewport ? C('zoom', 'a11y', 'وسم viewport غير موجود', 'warn', 'قد تُعرض الصفحة مصغّرة على الجوال.', W + ' 1.4.4 / 1.4.10') : C('zoom', 'a11y', noZoom ? 'الصفحة تمنع التكبير' : 'التكبير مسموح', noZoom ? 'fail' : 'pass', `viewport: ${viewport}`, W + ' 1.4.4'));

    /* ---- keyboard and focus, derivable from markup alone ---- */
    const posTab = q('[tabindex]').filter(el => +attr(el, 'tabindex') > 0);
    a11y.push(C('tabidx', 'a11y', posTab.length ? `${posTab.length} عنصراً بقيمة tabindex موجبة` : 'لا قيم tabindex موجبة', posTab.length ? 'warn' : 'pass', posTab.length ? 'القيم الموجبة تفرض ترتيب تنقل مخالفاً لترتيب القراءة. أمثلة: ' + posTab.slice(0, 3).map(el => `<${el.tagName.toLowerCase()} tabindex="${attr(el, 'tabindex')}">`).join('، ') : 'ترتيب التنقل بلوحة المفاتيح يتبع ترتيب الترميز.', W + ' 2.4.3'));
    const inter = q('button, [role=button], [role=link], [role=tab], [role=menuitem], input[type=submit i], input[type=button i], input[type=image i], summary');
    const nameOf = el => clean(attr(el, 'aria-label')) || clean(attr(el, 'aria-labelledby')) || textOf(el) || clean(attr(el, 'value')) || clean(attr(el, 'alt')) || clean(attr(el, 'title')) || [...(el.querySelectorAll ? el.querySelectorAll('img[alt]') : [])].map(i => clean(attr(i, 'alt'))).join('');
    const noName = inter.filter(el => !nameOf(el));
    a11y.push(!inter.length ? C('iname', 'a11y', 'أسماء الأزرار والعناصر التفاعلية', 'na', 'لا أزرار أو عناصر بدور تفاعلي.', W + ' 4.1.2') : C('iname', 'a11y', noName.length ? `${noName.length} من ${inter.length} زراً أو عنصراً تفاعلياً بلا اسم` : 'لكل زر وعنصر تفاعلي اسم', noName.length ? 'fail' : 'pass', noName.length ? 'قارئ الشاشة يعلن «زر» فقط. أضف نصاً أو aria-label. أمثلة: ' + noName.slice(0, 3).map(el => '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '>').join('، ') : `${inter.length} عنصراً.`, W + ' 4.1.2'));
    const NATIVE = /^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|AREA|OPTION|LABEL|BODY|HTML|IFRAME|VIDEO|AUDIO)$/;
    const clickOnly = q('[onclick]').filter(el => !NATIVE.test(el.tagName.toUpperCase()) && !el.hasAttribute('tabindex') && !/^(button|link|tab|menuitem|checkbox|radio|switch|option)$/.test(attr(el, 'role')));
    a11y.push(C('kbd', 'a11y', clickOnly.length ? `${clickOnly.length} عنصراً يستجيب للنقر ولا يصله التنقل بلوحة المفاتيح` : 'لا عناصر نقر غير قابلة للتركيز في الترميز', clickOnly.length ? 'fail' : 'pass', clickOnly.length ? 'عناصر مثل div أو span بسمة onclick دون tabindex أو دور. أمثلة: ' + clickOnly.slice(0, 3).map(el => '<' + el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ' onclick>').join('، ') : 'فحص للسمة onclick فقط؛ المعالجات المضافة بالسكربت لا تظهر في الترميز.', W + ' 2.1.1'));
    const ids = new Set(q('[id]').map(el => attr(el, 'id'))), early = links.slice(0, 5);
    const skip = early.find(l => /^#./.test(l.raw) && (ids.has(decodeURIComponent(l.raw.slice(1))) || dom.querySelector('a[name="' + CSS_ESC(l.raw.slice(1)) + '"]')));
    const longPage = links.length >= 15 || bodyText.length > 3000;
    a11y.push(skip ? C('skip', 'a11y', 'رابط تخطٍّ إلى المحتوى موجود', 'pass', `«${skip.text || skip.raw}» ← ${skip.raw}`, W + ' 2.4.1') : C('skip', 'a11y', 'لا رابط تخطٍّ إلى المحتوى', longPage ? (dom.querySelector('main, [role=main]') ? 'warn' : 'fail') : 'na', longPage ? 'الصفحة طويلة أو كثيرة الروابط، ولا يوجد بين أول خمسة روابط رابط داخلي (#…) إلى المحتوى.' + (dom.querySelector('main, [role=main]') ? ' يوجد معلم main يساعد قارئات الشاشة، لكن مستخدم لوحة المفاتيح وحدها يحتاج الرابط.' : '') : 'صفحة قصيرة؛ رابط التخطي غير لازم غالباً.', W + ' 2.4.1'));

    const tl = title.length, dl = description.length;
    seo.push(!title ? C('stitle', 'seo', 'العنوان مفقود', 'fail', 'محركات البحث تعرض العنوان في النتائج.') : C('stitle', 'seo', `طول العنوان ${tl} حرفاً`, tl >= 10 && tl <= 60 ? 'pass' : 'warn', tl < 10 ? 'قصير جداً (المعتاد 10–60 حرفاً).' : tl > 60 ? 'قد يُقتطع في النتائج (المعتاد حتى 60 حرفاً تقريباً).' : 'ضمن المدى المعتاد 10–60.'));
    seo.push(!description ? C('sdesc', 'seo', 'وصف الصفحة (meta description) مفقود', 'warn', 'سيختار المحرك مقتطفاً بنفسه.') : C('sdesc', 'seo', `طول الوصف ${dl} حرفاً`, dl >= 50 && dl <= 160 ? 'pass' : 'warn', dl < 50 ? 'قصير (المعتاد 50–160).' : dl > 160 ? 'طويل وقد يُقتطع (المعتاد حتى 160).' : 'ضمن المدى المعتاد 50–160.'));
    seo.push(canonical ? C('canon', 'seo', 'رابط أساسي (canonical) محدد', 'pass', canonical) : C('canon', 'seo', 'لا رابط أساسي (canonical)', 'warn', 'قد تُفهرس نسخ مكررة من الصفحة.'));
    const noindex = /noindex/i.test(robots);
    seo.push(C('robots', 'seo', noindex ? 'الصفحة مستبعدة من الفهرسة (noindex)' : 'الفهرسة غير ممنوعة في الصفحة', noindex ? 'warn' : 'pass', robots ? `robots: ${robots}` : 'لا وسم robots (الافتراضي: يُسمح بالفهرسة). لا نقرأ robots.txt.'));
    const ogMiss = ['og:title', 'og:description', 'og:image'].filter(k => !og[k]);
    seo.push(C('og', 'seo', ogMiss.length === 3 ? 'لا وسوم Open Graph' : ogMiss.length ? 'وسوم Open Graph ناقصة' : 'وسوم Open Graph كاملة', ogMiss.length === 3 ? 'warn' : ogMiss.length ? 'warn' : 'pass', ogMiss.length ? 'الناقص: ' + ogMiss.join('، ') : Object.keys(og).join('، ')));
    seo.push(ldTypes.length || microdata ? C('ld', 'seo', 'بيانات منظَّمة موجودة', 'pass', (ldTypes.length ? 'JSON-LD: ' + [...new Set(ldTypes)].join('، ') : '') + (microdata ? ` microdata: ${microdata}` : '') + (ldBad.length ? ` (${ldBad.length} كتلة JSON-LD لا تُقرأ)` : '')) : C('ld', 'seo', 'لا بيانات منظَّمة', ldBad.length ? 'fail' : 'warn', ldBad.length ? 'كتل JSON-LD بصيغة غير صالحة.' : 'لا JSON-LD ولا microdata. لا نتحقق من صحتها وفق schema.org.'));

    privacy.push(trackers.length ? C('trk', 'privacy', `${trackers.length} أداة تتبع أو تحليلات أو إعلانات من طرف ثالث`, 'warn', trackers.map(n => `${n} (${tr.get(n)})`).join('، ') + '. الكشف بالمطابقة مع قائمة نطاقات مضمَّنة وقد يفوته غيرها أو ما يُحمَّل لاحقاً بالسكربت.') : C('trk', 'privacy', 'لم تُكتشف أدوات تتبع معروفة', 'pass', `قائمة من ${TRACKERS.length} نطاقاً. ما يُحمَّل ديناميكياً لا يظهر في الترميز.`));
    const privLinks = links.filter(l => PRIV.test(l.text) || PRIV.test(l.raw));
    privacy.push(privLinks.length ? C('ppl', 'privacy', 'رابط سياسة الخصوصية موجود', 'pass', privLinks.slice(0, 2).map(l => `«${l.text || l.raw}»`).join('، ')) : C('ppl', 'privacy', 'لا رابط لسياسة الخصوصية', trackers.length || forms.length ? 'fail' : 'warn', 'لم نجد رابطاً نصه أو عنوانه يتضمن «الخصوصية» أو privacy.'));
    const consentSign = COOKIE.test(q('[id],[class]').map(e => attr(e, 'id') + ' ' + attr(e, 'class')).join(' ')) || scripts.some(s => COOKIE.test(s)) || /ملفات تعريف الارتباط|الكوكيز|cookies?\b/i.test(bodyText);
    privacy.push(consentSign ? C('cookie', 'privacy', 'توجد علامات على إشعار ملفات الارتباط', 'pass', 'وُجدت إشارة نصية أو أداة موافقة معروفة. لا نستطيع التحقق من أن الموافقة تسبق التتبع فعلاً.') : C('cookie', 'privacy', 'لا علامات على إشعار ملفات الارتباط', trackers.length ? 'warn' : 'na', trackers.length ? 'توجد أدوات تتبع دون إشعار ظاهر في الترميز.' : 'لا أدوات تتبع ظاهرة، فقد لا يلزم إشعار.'));
    const pForms = forms.filter(f => f.password || f.email || f.phone || f.nationalId);
    const pInsecure = pForms.filter(f => f.https === false);
    privacy.push(!pForms.length ? C('pform', 'privacy', 'نماذج تجمع بيانات شخصية', 'na', forms.length ? `${forms.length} نموذجاً لا تطلب بريداً أو هاتفاً أو هوية أو كلمة مرور.` : 'لا نماذج.') : C('pform', 'privacy', `${pForms.length} نموذجاً يجمع بيانات شخصية`, pInsecure.length ? 'fail' : pForms.some(f => f.https == null) ? 'warn' : 'pass', pForms.map(f => [f.email && 'بريد', f.phone && 'هاتف', f.nationalId && 'رقم هوية', f.password && 'كلمة مرور'].filter(Boolean).join('+') + ` ← ${f.method.toUpperCase()} ${f.https === true ? 'عبر HTTPS' : f.https === false ? 'عبر HTTP غير مشفّر' : '(وجهة غير معروفة: الصفحة محفوظة بلا رابط)'}`).join('؛ ') + (pForms.some(f => f.nationalId && f.method === 'get') ? '. إرسال رقم هوية بطريقة GET يضعه في الرابط والسجلات.' : '')));
    const txtEmails = (bodyText.match(EMAIL) || []).filter(e => !/\.(png|jpe?g|gif|svg|webp)$/i.test(e)), txtPhones = bodyText.match(PHONE) || [];
    const allE = [...new Set([...emails, ...txtEmails])], allP = [...new Set([...phones, ...txtPhones].map(p => p.replace(/[\s-]/g, '')))];
    privacy.push(allE.length || allP.length ? C('expose', 'privacy', `عناوين بريد وأرقام هواتف ظاهرة (${allE.length + allP.length})`, 'warn', `بريد: ${allE.length}، هاتف: ${allP.length} (مثال: ${[...allE, ...allP].slice(0, 3).map(mask).join('، ')}). عادية إن كانت للتواصل الرسمي، ومشكلة إن كانت لأفراد.`) : C('expose', 'privacy', 'لا عناوين بريد أو هواتف ظاهرة', 'pass', 'بحث بالأنماط في نص الصفحة وروابط mailto/tel.'));

    const httpRes = [...scripts.map(s => ['سكربت', s]), ...images.map(i => ['صورة', i.src]), ...iframes.map(f => ['إطار', f.src]), ...styles.map(s => ['ملف تنسيق', s]), ...q('video[src],audio[src],source[src],embed[src],object[data]').map(m => ['وسائط', attr(m, 'src') || attr(m, 'data')])].filter(([, s]) => /^http:\/\//i.test(String(s || '').trim()));
    security.push(!httpRes.length ? C('mixed', 'security', 'لا موارد تُحمَّل عبر HTTP', 'pass', 'كل الموارد المطلقة عبر HTTPS أو نسبية.') : C('mixed', 'security', `${httpRes.length} مورداً عبر HTTP غير مشفّر`, pageProto === 'https:' ? 'fail' : 'warn', (pageProto === 'https:' ? 'محتوى مختلط في صفحة HTTPS: ' : pageProto ? '' : 'يصبح محتوى مختلطاً إن قُدمت الصفحة عبر HTTPS: ') + httpRes.slice(0, 3).map(([k, s]) => `${k} ${s.slice(0, 60)}`).join('؛ ')));
    const blank = links.filter(l => /_blank/i.test(l.target) && !/noopener|noreferrer/i.test(l.rel) && /^https?:$/.test(l.scheme) && !l.internal);
    security.push(C('blank', 'security', blank.length ? `${blank.length} رابطاً خارجياً يفتح نافذة جديدة دون rel="noopener"` : 'الروابط الخارجية في نافذة جديدة محمية', blank.length ? 'warn' : 'pass', blank.length ? 'المتصفحات الحديثة تفترض noopener، لكن الأقدم قد تسمح للصفحة الخارجية بالتحكم في هذه الصفحة. ' + blank.slice(0, 2).map(l => l.href.slice(0, 60)).join('، ') : 'لا روابط target="_blank" ناقصة.'));
    let handlers = 0; const hNames = new Set(); q('*').forEach(el => { const at = el.attributes; if (at) for (let i = 0; i < at.length; i++) if (/^on[a-z]+$/i.test(at[i].name)){ handlers++; hNames.add(at[i].name.toLowerCase()); } });
    const jsLinks = links.filter(l => l.scheme === 'javascript:').length;
    security.push(handlers || jsLinks ? C('inline', 'security', `معالجات أحداث مضمَّنة (${handlers})${jsLinks ? ` وروابط javascript: (${jsLinks})` : ''}`, 'warn', `${[...hNames].slice(0, 6).join('، ')}. تمنع تفعيل سياسة أمان محتوى (CSP) صارمة.`) : C('inline', 'security', 'لا معالجات أحداث مضمَّنة', 'pass', 'لا سمات on* ولا روابط javascript:.'));
    const pwTotal = forms.reduce((s, f) => s + f.password, 0) + loosePw, pwHttp = pageProto === 'http:' || forms.some(f => f.password && f.https === false);
    security.push(!pwTotal ? C('pwhttp', 'security', 'حقول كلمة المرور', 'na', 'لا حقول كلمة مرور.') : C('pwhttp', 'security', pwHttp ? 'كلمة مرور تُرسل أو تُعرض عبر HTTP' : 'حقل كلمة المرور عبر HTTPS', pwHttp ? 'fail' : pageProto || forms.every(f => !f.password || f.https != null) ? 'pass' : 'warn', pwHttp ? 'كلمات المرور تنتقل دون تشفير.' : pageProto ? 'الصفحة ووجهة النموذج عبر HTTPS.' : 'الصفحة محفوظة بلا رابط، فلا نعرف بروتوكولها.'));

    // Secrets left in the page source (keys, tokens, passwords) and links to internal hosts that the public cannot reach.
    const SECRET_RX = /(?:\b(?:api[_-]?key|apikey|secret|access[_-]?token|auth[_-]?token|password|passwd|client[_-]?secret)\b\s*["']?\s*[:=]\s*["'][^"'\s]{6,}["']|\bsk-[A-Za-z0-9_-]{6,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bAIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._-]{16,})/gi;
    const srcAll = inlineScripts.map(s => s.textContent || '').join('\n') + '\n' + q('[value],[data-key],[data-token]').map(e => attr(e, 'value') || attr(e, 'data-key') || attr(e, 'data-token') || '').join('\n');
    const secrets = [...new Set((srcAll.match(SECRET_RX) || []).map(x => x.slice(0, 18) + '…'))];
    security.push(secrets.length ? C('secret', 'security', `${secrets.length} مفتاح أو رمز سري ظاهر في مصدر الصفحة`, 'fail', `مثال: ${secrets.slice(0, 2).join('، ')}. أي زائر يستطيع نسخه؛ ألغِه وأصدر بديلاً واحفظه في الخادم.`, 'OWASP A02/A05') : C('secret', 'security', 'لا مفاتيح أو رموز سرية ظاهرة في المصدر', 'pass', 'فُحصت السكربتات المضمّنة وقيم الحقول.', 'OWASP A05'));
    const INTERNAL_HOST = /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|[^/]*\.(?:local|lan|internal|intranet|corp|home)(?::|$)|intranet\b)/i;
    const intLinks = links.filter(l => /^https?:$/.test(l.scheme) && l.host && INTERNAL_HOST.test(l.host));
    security.push(intLinks.length ? C('intranet', 'security', `${intLinks.length} رابطاً إلى عنوان داخلي لا يصل إليه الجمهور`, 'warn', `مثال: ${intLinks.slice(0, 2).map(l => l.host).join('، ')}. يكشف أسماء خوادم داخلية ويظهر للزائر رابطاً معطلاً.`, 'OWASP A05') : C('intranet', 'security', 'لا روابط إلى عناوين داخلية', 'pass', '', 'OWASP A05'));

    const extLinks = links.filter(l => !l.internal && /^https?:$/.test(l.scheme));
    const nm = name || title || (pageURL ? pageURL.href : 'صفحة ويب');
    // Which DOM was analysed: a fetched page is the server's source before scripts; a page saved by the browser as
    // «complete page» is the DOM as rendered after its scripts ran (Chrome, Edge and Firefox serialise the live DOM).
    const renderedHints = [savedFrom && 'تعليق «saved from url»', /(?:src|href)=["'][^"']*_files\//i.test(html) && 'موارد في مجلد _files', /<(?:div|iframe)[^>]+id=["']?(?:google_ads|ad[-_]|onetrust|CybotCookiebot)/i.test(html) && 'عناصر تحقنها السكربتات'].filter(Boolean);
    const domSource = url ? { kind: 'source', t: 'الترميز كما أرسله الخادم، قبل تشغيل أي سكربت', why: 'جُلبت الصفحة مباشرة' }
      : renderedHints.length ? { kind: 'rendered', t: 'الصفحة كما عرضها المتصفح بعد تشغيل سكربتاتها (حفظ «صفحة كاملة»)', why: renderedHints.join('، ') }
      : { kind: 'unknown', t: 'ملف HTML لا نعرف أهو المصدر الأصلي أم صفحة محفوظة بعد العرض', why: 'لا علامات حفظ من المتصفح' };
    const web = {
      url: pageURL ? pageURL.href : '', urlSource, title, lang, description, canonical, robots, viewport, og,
      jsonLd: ldTypes, microdata, links: links.map(l => ({ href: l.href, text: l.text, internal: l.internal })),
      images: images.map(i => ({ src: i.src, alt: i.alt })), scripts, inlineScripts: inlineScripts.length, iframes, forms, headings,
      meta: { description, robots, viewport, canonical, og }, trackers, trackerWhere: Object.fromEntries(tr),
      emails: allE.length, phones: allP.length, external: extLinks.length,
      a11y, seo, privacy, security, bytes: html.length, domSource,
    };
    const metaOut = { 'العنوان': title, 'اللغة': lang, 'الرابط': web.url, 'الوصف': description }; Object.keys(metaOut).forEach(k => { if (!metaOut[k]) delete metaOut[k]; });
    Object.defineProperty(web, 'html', { value: html, enumerable: false, writable: true });      // kept for the contrast pass, never exported
    return { name: nm, kind: 'صفحة ويب', blocks, tables, images: images.map(i => ({ alt: i.alt == null ? '' : i.alt, src: i.src, page: null })), pages: 0, meta: Object.keys(metaOut).length ? metaOut : null, web };
  }
  const CSS_ESC = s => String(s).replace(/["\\]/g, '\\$&');

  /* ================= colour contrast (WCAG 2.2, 1.4.3) ================= */
  // "rgb(…)"/"rgba(…)" as returned by getComputedStyle -> [r,g,b,a] or null.
  function parseColor(s){
    const m = String(s || '').match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)/i); if (!m) return null;
    const a = m[4] == null ? 1 : /%$/.test(m[4]) ? parseFloat(m[4]) / 100 : +m[4]; return [+m[1], +m[2], +m[3], a];
  }
  const blend = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1]; };
  const relLum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // Large text: at least 24px, or at least 18.66px (14pt) and bold.
  const isLarge = (px, weight) => px >= 24 || (px >= 18.66 && weight >= 700);
  // The saved page is rendered in a sandboxed iframe: no allow-scripts, and a CSP that refuses every network request
  // (only inline styles and data: images/fonts load). Returns {checked, fail:[{sel,ratio,need,fg,bg,text}], unknown}.
  function contrastPass(html){
    return new Promise(resolve => {
      const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
      // Scripts are removed as well as blocked by the sandbox, so the browser logs no blocked-script errors.
      let src = String(html || '').replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<base\b[^>]*>/gi, '').replace(/<meta[^>]+http-equiv=["']?refresh[^>]*>/gi, '');
      src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, m => m + csp) : csp + src;
      const fr = document.createElement('iframe');
      fr.setAttribute('sandbox', 'allow-same-origin'); fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
      fr.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:900px;border:0;visibility:hidden';
      let doneFlag = false; const finish = r => { if (doneFlag) return; doneFlag = true; fr.remove(); resolve(r); };
      fr.onload = () => { try { finish(measure(fr.contentDocument, fr.contentWindow)); } catch (e) { console.warn(e); finish(null); } };
      setTimeout(() => finish(null), 15000);
      fr.srcdoc = src; document.body.appendChild(fr);
    });
  }
  function selectorOf(el){
    const parts = []; for (let e = el, k = 0; e && e.nodeType === 1 && k < 4; e = e.parentElement, k++){ let s = e.tagName.toLowerCase(); if (e.id){ parts.unshift(s + '#' + e.id); break; } const c = [...e.classList].slice(0, 2); if (c.length) s += '.' + c.join('.'); parts.unshift(s); }
    return parts.join(' > ');
  }
  function measure(doc, win){
    const out = { checked: 0, fail: [], unknown: 0 }, WHITE = [255, 255, 255, 1], seen = new Set();
    const bgOf = el => { const layers = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement){ const cs = win.getComputedStyle(e); if (cs.backgroundImage && cs.backgroundImage !== 'none') return null; const c = parseColor(cs.backgroundColor); if (c && c[3] > 0){ layers.push(c); if (c[3] >= 1) break; } } let bg = WHITE; for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg); return bg; };
    const walker = doc.createTreeWalker(doc.body || doc.documentElement, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()){
      if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName)) continue;
      const cs = win.getComputedStyle(el); if (cs.visibility !== 'visible' || cs.display === 'none' || +cs.opacity === 0) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const fg0 = parseColor(cs.color); const bg = bgOf(el); if (!fg0 || !bg || (cs.textShadow && cs.textShadow !== 'none')){ out.unknown++; continue; }
      const fg = fg0[3] < 1 ? blend(fg0, bg) : fg0, px = parseFloat(cs.fontSize) || 16, wt = parseInt(cs.fontWeight, 10) || 400, need = isLarge(px, wt) ? 3 : 4.5, rt = ratio(fg, bg);
      out.checked++;
      if (rt + 1e-9 < need && out.fail.length < 200) out.fail.push({ sel: selectorOf(el), ratio: Math.round(rt * 100) / 100, need, large: need === 3, fg: cs.color, bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(', ') + ')', text: n.nodeValue.trim().slice(0, 60) });
    }
    return out;
  }
  function contrastCheck(res){
    if (!res) return C('contrast', 'a11y', 'تباين الألوان', 'na', 'تعذّر عرض الصفحة في الإطار المعزول.', W2 + ' 1.4.3');
    if (!res.checked) return C('contrast', 'a11y', 'تباين الألوان', 'na', `لا نصوص ظاهرة يمكن قياسها${res.unknown ? ` (${res.unknown} على خلفية صورة أو بظل نص لم تُقَس)` : ''}.`, W2 + ' 1.4.3');
    const f = res.fail;
    return C('contrast', 'a11y', f.length ? `${f.length} عنصراً نصياً تباينه أقل من الحد` : 'تباين النصوص المقيسة كافٍ', f.length ? 'fail' : 'pass',
      `قيس ${res.checked} عنصراً نصياً (الحد 4.5:1 للنص العادي و3:1 للكبير)${res.unknown ? `، ولم يُقس ${res.unknown} لأن خلفيتها صورة أو تدرج أو لنصها ظل` : ''}. ` + (f.length ? 'أمثلة: ' + f.slice(0, 5).map(x => `${x.sel} «${x.text.slice(0, 25)}» ${x.ratio}:1 (المطلوب ${x.need}:1)`).join('؛ ') + '. ' : '') + 'القياس على الأنماط المضمَّنة فقط: ملفات CSS الخارجية والخطوط لا تُحمَّل، فقد يختلف عن الصفحة الحية.', W2 + ' 1.4.3');
  }
  const W2 = 'WCAG 2.2';

  /* ================= network (only on explicit request) ================= */
  function normURL(s){
    s = String(s || '').trim(); if (!s) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
    const u = safeURL(s); return u && /^https?:$/.test(u.protocol) && u.hostname ? u : null;
  }
  const OFFLINE_ROUTE = 'البديل دون إنترنت: افتح الصفحة في المتصفح، واحفظها (Ctrl+S أو ⌘+S، «صفحة ويب كاملة»)، ثم حمّل ملف HTML أو المجلد عبر «حمّل ملفات» أو «حمّل مجلداً».';
  async function fetchPage(u, timeout){
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, tm = ctl && setTimeout(() => ctl.abort(), timeout || 15000);
    let r;
    try { r = await fetch(u.href, { mode: 'cors', credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl && ctl.signal }); }
    catch (e) { const err = new Error(e && e.name === 'AbortError' ? 'انتهت مهلة الاتصال بالموقع.' : (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'الجهاز غير متصل بالإنترنت.' : 'رفض الموقع القراءة من تطبيق آخر (سياسة CORS) أو تعذّر الاتصال به. معظم المواقع تمنع ذلك، ولا نستخدم أي وسيط خارجي لتجاوزه حفاظاً على خصوصيتك.'); err.web = true; throw err; }
    finally { if (tm) clearTimeout(tm); }
    if (!r.ok){ const err = new Error(`ردّ الموقع بالرمز ${r.status}.`); err.web = true; throw err; }
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (ct && !/html|xml|text\/plain/.test(ct)){ const err = new Error('الرابط ليس صفحة HTML (' + ct.split(';')[0] + ').'); err.web = true; throw err; }
    const html = await r.text();
    return fromHTML(html, r.url || u.href, (safeURL(r.url) || u).href);
  }
  const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|zip|rar|7z|mp4|mp3|wav|avi|mov|docx?|xlsx?|pptx?|exe|dmg|css|js|json|xml|ico|woff2?|ttf)(\?|#|$)/i;
  async function crawl(url, opts){
    opts = opts || {}; const max = Math.max(1, Math.min(30, Math.floor(+opts.pages || +opts.max || 1)));
    const u = normURL(url); if (!u){ const e = new Error('الرابط غير صالح. اكتب رابطاً يبدأ بـ https:// أو http://'); e.web = true; throw e; }
    const first = await fetchPage(u, opts.timeout); const pages = [first];
    if (max > 1){
      const origin = new URL(first.web.url || u.href).origin, seen = new Set([u.href.split('#')[0], (first.web.url || '').split('#')[0]]), queue = [];
      const enqueue = p => p.web.links.forEach(l => { const x = safeURL(l.href); if (!x || x.origin !== origin || SKIP_EXT.test(x.pathname)) return; x.hash = ''; if (!seen.has(x.href)){ seen.add(x.href); queue.push(x); } });
      enqueue(first); let failed = 0;
      while (pages.length < max && queue.length){
        const batch = queue.splice(0, Math.min(3, max - pages.length));
        if (opts.onProgress) opts.onProgress(pages.length, max);
        const got = await Promise.all(batch.map(x => fetchPage(x, opts.timeout).catch(() => { failed++; return null; })));
        got.forEach(p => { if (p && pages.length < max){ pages.push(p); enqueue(p); } });
      }
      pages.failed = failed;
    }
    return pages;
  }

  /* ================= opening pages in the app ================= */
  function openPages(pages){
    if (!pages.length) return;
    if (pages.length === 1){ loadDoc(pages[0]); return; }
    if (MB.api.corpus && MB.api.corpus.loadItems){ try { return MB.api.corpus.loadItems(pages.map(p => ({ name: p.name, type: 'doc', doc: p }))); } catch (e) { console.error(e); } }
    loadDoc(pages[0]); toast(`عُرضت الصفحة الأولى فقط من ${pages.length}: عرض عدة ملفات غير متاح في هذه النسخة`);
  }
  const isHTMLName = n => /\.(html?|xhtml)$/i.test(n);
  const ASSET = /\.(css|js|mjs|woff2?|ttf|eot|otf|map|ico|svg|png|jpe?g|gif|webp|avif|bmp|json|txt)$/i;
  // A saved web page: one or more .html files, plus only the assets the browser saved beside them (*_files folders, css/js/fonts).
  function savedPageSet(files){
    const html = files.filter(f => isHTMLName(f.name)); if (!html.length) return null;
    const rest = files.filter(f => !isHTMLName(f.name)), p = f => f.relPath || f.webkitRelativePath || f.name;
    return rest.every(f => /_files\//i.test(p(f)) || (/\.(css|js|mjs|woff2?|ttf|eot|otf|map|ico)$/i.test(f.name) && ASSET.test(f.name))) ? html : null;
  }
  // saved pages declare their charset (old Arabic sites use windows-1256); otherwise strict UTF-8, then windows-1256
  const readText = async f => { const buf = f.arrayBuffer ? await f.arrayBuffer() : await new Promise((ok, no) => { const r = new FileReader(); r.onerror = no; r.onload = () => ok(r.result); r.readAsArrayBuffer(f); });
    const u = new Uint8Array(buf), head = new TextDecoder('latin1').decode(u.subarray(0, 2048)), cs = (head.match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1];
    if (cs && !/utf-?8/i.test(cs)){ try { return new TextDecoder(cs).decode(u); } catch (_){ } }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u).replace(/^\uFEFF/, ''); } catch (_){ try { return new TextDecoder('windows-1256').decode(u); } catch (e){ return new TextDecoder().decode(u); } } };
  async function loadHTMLFiles(files){
    const pages = [];
    for (let i = 0; i < files.length; i++){
      busy(`جارٍ قراءة صفحات الويب… ${i + 1} من ${files.length}`); await new Promise(z => setTimeout(z, 0));
      try { pages.push(fromHTML(await readText(files[i]), '', files[i].relPath || files[i].webkitRelativePath || files[i].name)); } catch (e) { console.error(e); }
    }
    if (!pages.length){ render(); toast('تعذّرت قراءة ملفات HTML'); return; }
    openPages(pages); MB.goTab && S.mode === 'doc' && MB.goTab('web');
  }

  /* ================= dialog ================= */
  let dlg = null, running = false;
  function prompt(){
    if (!dlg){
      dlg = document.createElement('dialog'); dlg.id = 'web-dlg'; dlg.setAttribute('dir', 'rtl'); dlg.setAttribute('lang', 'ar'); dlg.setAttribute('aria-labelledby', 'web-dlg-h');
      dlg.style.cssText = 'max-width:min(520px,calc(100vw - 32px));width:100%;box-sizing:border-box;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--ink);padding:18px';
      dlg.innerHTML = `<h2 id="web-dlg-h" style="margin:0 0 10px;font-size:1.15rem">تحليل صفحة ويب</h2>
        <div style="display:flex;flex-direction:column;gap:10px">
          <label for="web-url">رابط الصفحة</label>
          <input type="url" id="web-url" dir="ltr" inputmode="url" autocomplete="url" placeholder="https://example.com" style="width:100%;box-sizing:border-box;font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:6px 8px">
          <label for="web-n">عدد صفحات الموقع نفسه (1 إلى 30)</label>
          <input type="number" id="web-n" min="1" max="30" step="1" value="1" style="width:7em">
          <p class="small" id="web-note" style="margin:0"><b>يحتاج الجلب إلى إنترنت، ويرسل طلباً من جهازك مباشرة إلى ذلك الموقع</b> (فيعرف الموقع عنوان جهازك). لا نستخدم أي خادم وسيط. كثير من المواقع تمنع القراءة من تطبيق آخر؛ عندها احفظ الصفحة من المتصفح (Ctrl+S) وحمّل ملف HTML: يعمل دون إنترنت.</p>
          <p class="small muted" id="web-msg" role="status" aria-live="polite" style="margin:0"></p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="primary" id="web-go">اجلب وحلّل</button>
            <button type="button" id="web-pick">حمّل صفحة محفوظة (دون إنترنت)</button>
            <button type="button" id="web-cancel">إغلاق</button>
          </div>
        </div>`;
      dlg.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target && e.target.id === 'web-url'){ e.preventDefault(); go(); } });
      document.body.appendChild(dlg);
    }
    dlg.querySelector('#web-msg').textContent = '';
    if (dlg.showModal && !dlg.open) dlg.showModal(); else dlg.setAttribute('open', '');
    setTimeout(() => { const i = dlg.querySelector('#web-url'); i && i.focus(); }, 0);
  }
  function closeDlg(){ if (!dlg) return; if (dlg.close && dlg.open) dlg.close(); else dlg.removeAttribute('open'); }
  async function go(){
    if (running || !dlg) return;
    const msg = dlg.querySelector('#web-msg'), u = normURL(dlg.querySelector('#web-url').value), n = Math.max(1, Math.min(30, Math.round(+dlg.querySelector('#web-n').value || 1)));
    dlg.querySelector('#web-n').value = n;
    if (!u){ msg.textContent = 'اكتب رابطاً صالحاً يبدأ بـ https:// أو http://'; dlg.querySelector('#web-url').focus(); return; }
    running = true; msg.textContent = `جارٍ الاتصال بـ ${u.hostname}…`;
    try {
      const pages = await crawl(u.href, { pages: n, onProgress: (k, m) => { msg.textContent = `جُلبت ${k} من ${m} صفحة…`; } });
      closeDlg(); openPages(pages);
      if (S.mode === 'doc') MB.goTab('web');
      toast(pages.length > 1 ? `حُلّلت ${pages.length} صفحة${pages.failed ? ` وتعذّرت ${pages.failed}` : ''}` : 'حُلّلت الصفحة');
    } catch (e) {
      console.warn(e); msg.textContent = 'تعذّر جلب الصفحة: ' + (e && e.web ? e.message : 'خطأ غير متوقع.') + ' ' + OFFLINE_ROUTE;
    } finally { running = false; }
  }

  /* ================= tab ================= */
  const GROUPS = [['a11y', 'إتاحة', 'مستمدة من WCAG 2.2. التباين يُقاس بعرض الصفحة في إطار معزول بلا سكربتات ولا اتصال؛ ولوحة المفاتيح تُفحص من الترميز فقط (لا نضغط المفاتيح فعلاً).'], ['seo', 'محركات البحث', 'إشارات تقنية في الترميز، لا ترتيب فعلي في النتائج.'], ['privacy', 'خصوصية', 'ما يظهر في الترميز فقط؛ لا نرى ما تحمّله السكربتات لاحقاً ولا نحكم بالامتثال لأي نظام.'], ['security', 'أمان', 'أمان الترميز فقط؛ لا نفحص الخادم أو ترويسات HTTP أو الشهادة.']];
  const ST_ = { pass: 'ok', warn: 'warn', fail: 'bad', na: '' };
  const checkHTML = c => `<div class="check">${pill(ST_[c.status])}<span>${esc(c.t)}${c.standard ? ` <span class="muted small">(${esc(c.standard)})</span>` : ''}</span><small>${esc(c.e)}</small></div>`;
  let linkFilter = 'all';
  function view(){
    if (typeof D === 'undefined' || !D || !D.web) return `<div class="sheet"><h2>تحليل موقع</h2><p>لتحليل صفحة ويب: اضغط «حلّل رابطاً» واكتب الرابط (يحتاج إنترنت ويرسل طلباً إلى الموقع)، أو احفظ الصفحة من المتصفح (Ctrl+S) وحمّل ملف HTML أو مجلدها عبر «حمّل ملفات» أو «حمّل مجلداً»، وهذا يعمل دون إنترنت.</p><p class="muted small">المستند الحالي ليس صفحة ويب.</p></div>`;
    const w = D.web; scheduleContrast(w);
    const all = [...w.a11y, ...w.seo, ...w.privacy, ...w.security], cnt = s => all.filter(c => c.status === s).length;
    const int = w.links.filter(l => l.internal).length, ext = w.links.length - int;
    const tiles = [['اجتاز', cnt('pass')], ['يحتاج مراجعة', cnt('warn')], ['لم يجتز', cnt('fail')], ['أدوات تتبع', w.trackers.length], ['روابط', w.links.length], ['صور', w.images.length]];
    const shown = w.links.filter(l => linkFilter === 'all' || (linkFilter === 'int' ? l.internal : !l.internal)).slice(0, 300);
    return `<div class="sheet"><h2>الموقع</h2>
      <p class="muted small">فحص آلي لترميز الصفحة كما وصلنا، دون تشغيل سكربتاتها أو تحميل مواردها. ليس شهادة مطابقة لأي معيار ولا يغني عن مراجعة يدوية.</p>
      <table><tbody><tr><th>العنوان</th><td>${esc(w.title || '—')}</td></tr><tr><th>الرابط</th><td dir="ltr" style="word-break:break-all">${esc(w.url || 'غير معروف (صفحة محفوظة)')}${w.urlSource === 'saved' ? ' <span class="muted small" dir="rtl">مستنتج من تعليق الحفظ</span>' : ''}</td></tr><tr><th>ما حُلِّل</th><td>${esc(w.domSource ? w.domSource.t : '—')}${w.domSource ? ` <span class="muted small">(${esc(w.domSource.why)})</span>` : ''}</td></tr><tr><th>اللغة</th><td>${esc(w.lang || '—')}</td></tr><tr><th>الوصف</th><td>${esc(w.description || '—')}</td></tr></tbody></table>
      <div class="tiles">${tiles.map(([k, v]) => `<div class="tile"><span class="k">${k}</span><span class="v num">${v}</span></div>`).join('')}</div></div>
      ${GROUPS.map(([g, lab, note]) => `<div class="sheet"><h3>${lab}</h3><p class="muted small">${note}</p>${(w[g] || []).map(checkHTML).join('')}</div>`).join('')}
      <div class="sheet"><h3>أدوات التتبع والتحليلات والإعلانات</h3><p class="muted small">مطابقة مع قائمة مضمَّنة من ${TRACKERS.length} نطاقاً معروفاً؛ قد يفوتها غيرها.</p>${w.trackers.length ? `<ul>${w.trackers.map(t => `<li>${esc(t)} <span class="muted small">(${esc((w.trackerWhere || {})[t] || '')})</span></li>`).join('')}</ul>` : '<p>لم تُكتشف أدوات معروفة.</p>'}
      <p class="small">سكربتات خارجية: <span class="num">${w.scripts.length}</span> · مضمَّنة: <span class="num">${w.inlineScripts}</span> · إطارات: <span class="num">${w.iframes.length}</span> · نماذج: <span class="num">${w.forms.length}</span></p></div>
      <div class="sheet"><h3>الروابط</h3><div class="row"><label for="web-lf">عرض</label><select id="web-lf"><option value="all"${linkFilter === 'all' ? ' selected' : ''}>الكل (${w.links.length})</option><option value="int"${linkFilter === 'int' ? ' selected' : ''}>داخلية (${int})</option><option value="ext"${linkFilter === 'ext' ? ' selected' : ''}>خارجية (${ext})</option></select></div>
      ${shown.length ? `<div class="scroll"><table><thead><tr><th>النص</th><th>الرابط</th><th>النوع</th></tr></thead><tbody>${shown.map(l => `<tr><td>${esc(l.text || '(فارغ)')}</td><td dir="ltr" style="word-break:break-all">${esc(l.href)}</td><td>${l.internal ? 'داخلي' : 'خارجي'}</td></tr>`).join('')}</tbody></table></div>${w.links.length > 300 ? '<p class="muted small">يُعرض أول 300 رابط.</p>' : ''}` : '<p class="muted">لا روابط.</p>'}</div>
      <div class="sheet"><h3>الصور</h3>${w.images.length ? `<div class="scroll"><table><thead><tr><th>الملف</th><th>النص البديل</th></tr></thead><tbody>${w.images.slice(0, 300).map(i => `<tr><td dir="ltr" style="word-break:break-all">${esc(String(i.src || '').slice(0, 120))}</td><td>${i.alt == null ? '<span class="pill bad">مفقود</span>' : i.alt.trim() ? esc(i.alt) : '<span class="muted">زخرفية (فارغ)</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">لا صور.</p>'}
      <div class="row"><button type="button" id="web-json">نزّل نتائج الفحص (JSON)</button></div></div>`;
  }
  // Contrast needs layout, so it runs once per page in the browser, after the tab first renders.
  const pending = new WeakSet();
  function scheduleContrast(w){
    if (!w.html || w.a11y.some(c => c.id === 'contrast') || pending.has(w) || typeof document === 'undefined') return;
    pending.add(w);
    setTimeout(async () => { let r = null; try { r = await contrastPass(w.html); } catch (e) { console.warn(e); } w.contrast = r; w.a11y.push(contrastCheck(r)); if (D && D.web === w) render(); }, 0);
  }
  function reportHTML(){
    if (typeof D === 'undefined' || !D || !D.web) return '';
    const w = D.web; return `<h2>فحص صفحة الويب</h2><p class="muted small">فحص آلي للترميز؛ ليس شهادة مطابقة.</p>${GROUPS.map(([g, lab]) => `<h3>${lab}</h3>${(w[g] || []).map(checkHTML).join('')}`).join('')}<h3>أدوات التتبع</h3><p>${w.trackers.length ? esc(w.trackers.join('، ')) : 'لم تُكتشف أدوات معروفة.'}</p>`;
  }

  if (typeof addModule === 'function') addModule({
    id: 'web', label: 'الموقع', mode: 'doc', after: 'dsum',
    render: view, report: reportHTML,
    click(t){
      const id = t.id;
      if (id === 'web-go'){ go(); return true; }
      if (id === 'web-cancel'){ closeDlg(); return true; }
      if (id === 'web-pick'){ closeDlg(); const f = document.getElementById('file'); f && f.click(); return true; }
      if (id === 'web-json' && D && D.web){ saveFile('mostabeen-web-checks.json', JSON.stringify(D.web, null, 2), 'application/json'); return true; }
    },
    change(t){
      if (t.id === 'web-lf'){ linkFilter = t.value; render(); return true; }
      if ((t.id === 'file' || t.id === 'folder') && t.files && t.files.length){
        const files = [...t.files].filter(f => !/(^|\/)(\.|__MACOSX)/.test(f.relPath || f.webkitRelativePath || f.name)), html = savedPageSet(files);
        if (!html) return false;
        t.value = ''; loadHTMLFiles(html); return true;
      }
    },
  });
  if (typeof MB !== 'undefined') MB.api.web = { prompt, fromHTML, crawl, trackerOf, TRACKERS, contrastPass };
  if (typeof module !== 'undefined' && module.exports) module.exports = { fromHTML, trackerOf, TRACKERS, normURL, savedPageSet, crawl, parseColor, blend, relLum, ratio, isLarge, contrastCheck };
})();
