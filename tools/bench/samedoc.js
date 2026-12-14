// Document analysis: synchronous core vs the worker path must give identical DA (blocks compared by index).
const { chromium } = require('playwright'); const path=require('path'); const [app, SP] = process.argv.slice(2);
(async()=>{ const b=await chromium.launch(),p=await b.newPage(); await p.goto('file://'+app+'/app.html'); await p.waitForFunction(()=>document.querySelector('#tabs button'));
 await p.evaluate(()=>{ const i=document.createElement('input'); i.type='file'; i.multiple=true; i.id='bin'; document.body.appendChild(i); });
 await p.setInputFiles('#bin',[path.join(SP,'t.pdf'),path.join(SP,'t.docx'),path.join(SP,'benchdata/doc-100p.docx'),path.join(SP,'integrity-tricks.docx')]);
 const r=await p.evaluate(async()=>{ const out=[]; const ser=(snap)=>{ const bi=new Map(snap.D.blocks.map((b,i)=>[b,i])); return JSON.stringify(snap.DA,(k,v)=>v&&typeof v==='object'&&bi.has(v)?'#b'+bi.get(v):typeof v==='function'?String(v):v); };
   const docs=[]; sampleDoc(); docs.push(D); for(const f of document.getElementById('bin').files){ const x=await MB.parseFile(f); if(x.type==='doc') docs.push(x.doc); }
   for(const d of docs){ const c=JSON.parse(JSON.stringify({...d,pdf:null,bytes:null})); const a=ser(MB.analyzeDocData(d)), bsn=ser(await MB.analyzeDocDataAsync(c)); out.push([d.name,a.length,a===bsn]); } return out; });
 console.log(JSON.stringify(r)); await b.close(); process.exit(r.every(x=>x[2])?0:1); })();
