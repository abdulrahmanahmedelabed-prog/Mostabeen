const { chromium } = require('playwright'); const fs=require('fs'); (async()=>{ const b=await chromium.launch(),p=await b.newPage(); await p.goto('file:///tmp/mod-perf/app.html'); await p.waitForFunction(()=>document.querySelector('#tabs button'));
 const text=fs.readFileSync('survey-20k.csv','utf8').split('\n').slice(0,3001).join('\n');
 console.log(await p.evaluate(async text=>{ const rows=parseCSV(text); const snap=await MB.analyzeTableDataAsync(rows,'x.csv'); const a=JSON.stringify(snap.integrity), b=JSON.stringify(MB.api.integrity.table({S:{...snap.S},A:snap.A}));
   return JSON.stringify({has:!!snap.integrity,same:a===b,len:a&&a.length}); },text)); await b.close(); })();
