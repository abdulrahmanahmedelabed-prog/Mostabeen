const { chromium } = require('playwright'); const [app, ...files] = process.argv.slice(2);
(async () => { const b = await chromium.launch(); let bad=0;
 for (const f of files){ const p = await b.newPage(), errs=[]; p.on('console',m=>{ if(m.type()==='error') errs.push(m.type()+': '+m.text().slice(0,200)); }); p.on('pageerror',e=>errs.push('pageerror '+e));
  await p.goto('file://' + app + '/app.html'); await p.waitForFunction(()=>document.querySelector('#tabs button'));
  await p.setInputFiles('#file', f); await p.waitForFunction(f=>(S.mode==='doc'&&D&&D.name===f.split('/').pop())||(S.mode==='table'&&S.name===f.split('/').pop()), f, {timeout:60000}).catch(()=>{});
  const r=await p.evaluate(()=>({mode:S.mode,blocks:D&&D.blocks.length,tables:D&&D.tables.length})); const ok=r.mode==='doc'&&!errs.length; if(!ok) bad++;
  console.log(ok?'OK ':'BAD', f.split('/').pop(), JSON.stringify(r), errs.join(' | ')); await p.close(); }
 await b.close(); process.exit(bad?1:0); })();
