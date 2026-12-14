// Bit-identity check: the full analysis (types, every number in A) of several tables must be identical between the
// baseline build and the new build, and between the sync and the worker path of the new build.
const { chromium } = require('playwright'); const fs=require('fs'); const [base, neu, csv] = process.argv.slice(2);
const SER = `window.__ser=(snap)=>{ const seen=new Map(snap.S.cols.map((c,i)=>[c,'#col'+i])); return JSON.stringify({cols:snap.S.cols.map(c=>({n:c.name,t:c.type,num:c.num,fam:c.fam&&c.fam.labels,lo:c.lo,hi:c.hi,u:c.unmapped,p:c.pii})),A:snap.A,qi:[...snap.S.qi||[]],rel:[...snap.S.rel||[]]},(k,v)=>v&&typeof v==='object'&&seen.has(v)?seen.get(v):v instanceof Set?[...v]:typeof v==='number'&&!isFinite(v)?String(v):v); };`;
async function run(app, async){ const b=await chromium.launch(), p=await b.newPage(); await p.goto('file://'+app+'/app.html'); await p.waitForFunction(()=>document.querySelector('#tabs button')); await p.evaluate(SER);
  const text=fs.readFileSync(csv,'utf8').split('\n').slice(0,20001).join('\n');
  const out=await p.evaluate(async ([text,async])=>{ const sets={ sample:[S.cols.map(c=>c.name),...Array.from({length:S.n},(_,i)=>S.cols.map(c=>c.raw[i]))], big:parseCSV(text) };
    const r={}; for(const k in sets){ const snap=async&&MB.analyzeTableDataAsync?await MB.analyzeTableDataAsync(sets[k],k):MB.analyzeTableData(sets[k],k); r[k]=__ser(snap); } return r; },[text,async]);
  await b.close(); return out; }
(async()=>{ const a=await run(base,false), b=await run(neu,false), c=await run(neu,true); let ok=true;
  for(const k in a){ const s1=a[k]===b[k], s2=b[k]===c[k]; console.log(k,'len',a[k].length,'base==new(sync)',s1,'sync==worker',s2); ok=ok&&s1&&s2;
    if(!s1||!s2){ const x=a[k],y=s1?c[k]:b[k]; let i=0; while(x[i]===y[i]) i++; console.log(' diff at',i,x.slice(i-80,i+80),'\n vs',y.slice(i-80,i+80)); } }
  process.exit(ok?0:1); })();
