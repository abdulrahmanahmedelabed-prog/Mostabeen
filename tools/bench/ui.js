// 390 px overflow, dark mode readability and HTML-in-file-name checks in table, doc and corpus modes.
const { chromium } = require('playwright'); const path=require('path'), fs=require('fs'); const [app, SP] = process.argv.slice(2);
(async()=>{ const b=await chromium.launch(); const bad=[]; let dialogs=0;
 for (const scheme of ['light','dark']){ const ctx=await b.newContext({viewport:{width:390,height:800}}); await ctx.route('**/*',r=>/^(file:|data:|blob:)/.test(r.request().url())?r.continue():r.abort()); const p=await ctx.newPage(); await p.emulateMedia({colorScheme:scheme});
  p.on('dialog',d=>{ dialogs++; d.dismiss(); }); const errs=[]; p.on('pageerror',e=>errs.push(String(e))); p.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); });
  await p.goto('file://'+app+'/app.html'); await p.waitForFunction(()=>document.querySelector('#tabs button'));
  const check=async label=>{ await p.waitForTimeout(400); const ids=await p.$$eval('#tabs button',bs=>bs.map(b=>b.id));
   for(const id of ids){ await p.evaluate(id=>document.getElementById(id).click(),id); await p.waitForTimeout(80);
    const r=await p.evaluate(()=>{ const sw=document.documentElement.scrollWidth, cs=getComputedStyle(document.body), lum=c=>{ const m=c.match(/[\d.]+/g).map(Number); return (.2126*m[0]+.7152*m[1]+.0722*m[2])/255; }; const t=document.querySelector('#panels section:not([hidden])'); return {sw, bg:lum(cs.backgroundColor), fg:lum(cs.color), raw:!!(t&&t.querySelector('img[src="x"]'))}; });
    if(r.sw>392) bad.push(`${scheme} ${label} ${id}: overflow ${r.sw}px`); if(scheme==='dark'&&!(r.bg<.3&&r.fg>.6)) bad.push(`${scheme} ${label} ${id}: not dark (bg ${r.bg.toFixed(2)} fg ${r.fg.toFixed(2)})`); if(r.raw) bad.push(`${label} ${id}: injected <img>`); } };
  await check('table'); await p.setInputFiles('#file',path.join(SP,'xss','<img src=x onerror=alert(1)>.csv')); await p.waitForFunction(()=>S.name.includes('onerror'),null,{timeout:60000}); await check('table-xss');
  await p.setInputFiles('#file',path.join(SP,'xss','<img src=x onerror=alert(1)>.docx')); await p.waitForFunction(()=>S.mode==='doc'&&D.name.includes('onerror'),null,{timeout:60000}); await check('doc-xss');
  await p.setInputFiles('#file',fs.readdirSync(path.join(SP,'xss')).map(f=>path.join(SP,'xss',f)).concat([path.join(SP,'t.pdf')])); await p.waitForFunction(()=>S.mode==='corpus'&&!document.querySelector('#corpus-cancel')&&document.querySelector('#panels').innerText.includes('onerror'),null,{timeout:120000}); await check('corpus-xss');
  if(errs.length) bad.push(scheme+' errors: '+errs.slice(0,3).join(' | ')); await ctx.close(); }
 console.log(bad.length?bad.join('\n'):'all ok', '\ndialogs', dialogs); await b.close(); process.exit(bad.length||dialogs?1:0); })();
