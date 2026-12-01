// Scorecard: formulas on fixtures, grade boundaries, degree/severity mapping, card schema, caps.
// Reference values computed with numpy.interp (python3) and pasted.
const { close, ok, done } = require('./helpers');
const SC = require('../src/modules/64-scorecard.js');

// piecewise mapping, reference numpy.interp
close('pw moe 4', SC.pw(4, [[3,100],[5,85],[7,70],[10,50],[15,25],[20,0]]), 92.5);
close('pw alpha .75', SC.pw(.75, [[.5,0],[.6,40],[.7,70],[.8,85],[.9,100]]), 77.5);
close('moe n=100', 100 * SC.moe(100), 9.8);
// grades
[[85,'A'],[84.9,'B'],[70,'B'],[69.9,'C'],[55,'C'],[54.9,'D'],[40,'D'],[39.9,'E'],[0,'E']].forEach(([s,g]) => ok('grade '+s, SC.grade(s).grade === g));
ok('label A', SC.grade(90).gradeLabel === 'ممتاز'); ok('label E', SC.grade(10).gradeLabel === 'حرج');
// degree/severity
ok('deg 70', SC.degree(70) === 1); ok('deg 76', SC.degree(76) === 2); ok('deg 100', SC.degree(100) === 5); ok('deg 69', SC.degree(69) === 0);
ok('sev 69', SC.severity(69) === 1); ok('sev 0', SC.severity(0) === 5); ok('sev 42 crit2', SC.severity(42, 1) === 4); ok('sev 70', SC.severity(70) === 0);
close('flag penalty', SC.flagPenalty([{severity:3},{severity:2}]), 32.5);
close('checksScore', SC.checksScore([{status:'pass'},{status:'warn'},{status:'fail'},{status:'na'}]), 50);
ok('years hijri', SC.years([{v:'1445 هـ'}])[0] === 2024);
ok('numbering gaps', SC.numberingGaps([{text:'1. a'},{text:'2. b'},{text:'4. c'},{text:'1. d'}]) === 1);
ok('level skips', SC.levelSkips([{level:1},{level:3},{level:2}]) === 1);

// table fixture: n=100, 10 missing out of 400 cells, 2 duplicates, alpha .75, one pii col
const num = Array.from({length:100}, (_, i) => 1 + i % 5);
const col = (name, type, extra) => Object.assign({ name, type, raw: num.map(String), num, lo:1, hi:5, unmapped:0 }, extra || {});
const S = { n:100, title:'t', cols:[col('a','scale'),col('b','scale'),col('c','scale'),col('d','scale'),{name:'email',type:'pii',raw:[],num:null}], checks:{prob:true,disclose:false}, pop:null };
const A = { scales:S.cols.slice(0,4), q:{cells:400,miss:10,missRate:.025,full:95,dup:2,straight:0,speed:null,dur:null},
  rel:{alpha:.75,k:4,n:100,rows:[{name:'a',rit:.5},{name:'b',rit:.2}]}, comp:{pii:[{name:'email',kind:'بريد'}],tp:[],kan:{risk:5,min:2,uniq:1},small:[]} };
const t = SC.table({S, A}), d = id => t.dims.find(x => x.id === id).score;
close('completeness', d('completeness'), 97.5); close('uniqueness', d('uniqueness'), 80);
close('reliability', d('reliability'), 72.5); close('power', d('power'), 51.3, 1e-3);
close('disclosure', d('disclosure'), 70); close('privacy', d('privacy'), 35);
ok('credibility null without duration', d('credibility') === null);
ok('pii cap applied', t.overall <= 69 && t.caps.length === 1 && t.uncapped > 69);
ok('cap explained', t.summary.some(s => s.includes('سُقّفت')));
// schema
const schema = c => typeof c.kind === 'string' && isFinite(c.overall) && 'ABCDE'.includes(c.grade) && c.gradeLabel && Array.isArray(c.dims)
  && c.dims.every(x => x.id && x.name && (x.score === null || (x.score >= 0 && x.score <= 100)) && x.weight > 0 && x.standard && x.method && Array.isArray(x.evidence))
  && c.strengths.every(x => x.t && x.degree >= 1 && x.degree <= 5) && c.weaknesses.every(x => x.t && x.severity >= 1 && x.severity <= 5)
  && c.gaps.every(x => x.t && x.severity >= 1 && x.severity <= 5) && Array.isArray(c.manipulation)
  && c.compliance.every(r => r.standard && r.clause && ['pass','warn','fail','na'].includes(r.status) && r.e.includes('مستوحى من')) && Array.isArray(c.summary);
ok('table schema', schema(t));
ok('privacy weakness critical', t.weaknesses.find(w => w.dim === 'privacy').severity === 5);
ok('credibility gap sev 4', t.gaps.find(g => g.dim === 'credibility').severity === 4);
// overall without pii: weighted mean check
const A2 = JSON.parse(JSON.stringify(A)); A2.comp.pii = []; A2.scales = A.scales; A2.rel = A.rel;
const t2 = SC.table({S, A:A2}); const av = t2.dims.filter(x => x.score != null);
close('weighted mean', t2.uncapped, Math.round(10 * av.reduce((a,x)=>a+x.weight*x.score,0) / av.reduce((a,x)=>a+x.weight,0)) / 10, 1e-9);

// document fixture
const sent = n => ({ w: Array(n).fill('ك'), text: '' });
const DA = { words:200, sents:[sent(10),sent(20),sent(40),sent(30),sent(25),sent(25),sent(25),sent(25)], paras:[{text:'المصدر: تقرير 2025 نسبة 30% '},{text:'x'}],
  heads:[{level:1,text:'تاريخ الإصدار 2025'}], long:[{}], facts:{'تواريخ':[{v:'2025-01-01',n:1}],'نسب مئوية':[{v:'30%',n:1}],'مبالغ مالية':[]}, piiN:2, pii:{'بريد إلكتروني':[{n:2}]}, marks:[], scanned:false, dupP:0 };
const Dd = { name:'d', kind:'Word', blocks:[{t:'h',level:1,text:'x'}], tables:[], images:[{alt:'a'},{alt:''}], meta:null };
const c = SC.doc({D:Dd, DA}, { now:2026, integrity:null });
const dd = id => c.dims.find(x => x.id === id).score;
// plain: avgS=200/10=20 ->100; longR=.1 -> 60; avgP=100 -> 80  avgS 25->85, longR 1/8 ->50, avgP 100->80 => 75
close('plain', dd('plain'), 75);
close('currency', dd('currency'), 100); // age 1 -> 100*.6 + 40
close('privacy doc', dd('privacy'), 48);
ok('integrity gap', dd('integrity') === null);
ok('doc cap pii', c.overall <= 69); ok('doc schema', schema(c));
const img = SC.image({ name:'i', width:2000, height:1000, metrics:{sharpness:300,brightness:128,contrast:55,noise:2}, gps:{lat:1,lon:2}, ela:null, ocr:null, exif:{} }, { integrity:null });
close('image technical', img.dims[0].score, 100); ok('image gps cap', img.overall <= 69); ok('image schema', schema(img));
const corp = SC.corpus([t, c, img, Object.assign({}, img, {name:'j'})]);
ok('corpus dup', corp.duplicates.length >= 1); ok('corpus worst first', corp.worst[0].overall <= corp.worst[3].overall); ok('corpus schema', schema(corp));
const wb = SC.web({ name:'w', web:{ url:'http://x.com', title:'T', lang:'ar', scripts:['https://a.com/a.js'], trackers:['ga'], a11y:[{t:'x',status:'pass'}], seo:[], privacy:[{t:'p',status:'fail'}], images:[] } }, { snap:{D:Dd, DA}, integrity:null, now:2026 });
ok('web schema', schema(wb)); ok('web cap', wb.overall <= 69);
const html = SC.render(t); ok('render svg', html.includes('<svg') && !/NaN|undefined/.test(html));
// reviewer regressions: shared 1-5 severity labels; corpus cap line refers to the size-weighted mean; plain-language with no paragraphs
{ const good = { width: 4000, height: 3000, metrics: { sharpness: 300, brightness: 128, contrast: 55, noise: 2 }, exif: {} };
  const a = SC.image({ ...good, name: 'a' }, { integrity: { flags: [] } }), b = SC.image({ ...good, name: 'b', gps: { lat: 1, lon: 1 } }, { integrity: { flags: [] } });
  ok('gps cap', b.overall === 69 && b.caps.length === 1);
  const c = SC.corpus([a, b]); ok('corpus capped', c.overall === 69 && c.uncapped === 84.5);
  ok('corpus cap line uses file mean', c.summary.some(x => /كانت 85/.test(x)) && c.summary.filter(x => /^سُقّفت/.test(x)).length === 1);
  const h = SC.render({ ...t, weaknesses: [{ t: 'x', e: '', severity: 2 }] }); ok('severity 2 label', h.includes('خطورة 2/5 · منخفض'));
  const d = SC.doc({ D: { name: 'd', blocks: [] }, DA: { words: 40, sents: [{ w: new Array(20).fill('a') }, { w: new Array(20).fill('a') }], paras: [], heads: [], facts: {} } }, { integrity: { flags: [] } });
  const pl = d.dims.find(x => x.id === 'plain'); ok('plain with no paragraphs is finite', isFinite(pl.score) && pl.score === 100); }
done();
