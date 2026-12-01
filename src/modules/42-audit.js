// قوائم الفحص والتدقيق: generate checklists from regulation / procedure documents, built-in generic templates,
// filling UI for the specialist, import of filled checklists from tables, and analysis (compliance rates, grade,
// non-conformity register, systemic issues, CAPA plan, consistency checks, comparison across checklists).
// A working tool for a qualified specialist: not professional judgement, not certification.
(function(){
  /* ================= pure helpers (exported for tests) ================= */
  const nrm = s => String(s == null ? '' : s).replace(/[ً-ْٰـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\s+/g, ' ').trim().toLowerCase();
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const SEV_L = { 1: 'طفيف', 2: 'منخفض', 3: 'متوسط', 4: 'مرتفع', 5: 'حرج' };
  const ST_L = { c: 'مطابق', p: 'مطابق جزئياً', n: 'غير مطابق', na: 'لا ينطبق', u: 'لم يُفحص' };
  const METHODS = ['مراجعة مستندات', 'مقابلة', 'ملاحظة', 'عيّنة'];
  const GRADES = [['A', .9, 'ممتاز'], ['B', .8, 'جيد جداً'], ['C', .7, 'جيد'], ['D', .6, 'مقبول'], ['E', 0, 'ضعيف']];

  /* ---- requirement extraction ---- */
  const AR_MODAL = /(^|[^\p{L}])(يجب|يلزم|يلتزم|تلتزم|يتعين|تتعين|يشترط|تشترط|يراعي|تراعي|لا يجوز|لا يحق|يمنع|تمنع|يحظر|تحظر|ممنوع|محظور)(?!\p{L})/u;
  const AR_ALA = /(^|[^\p{L}])علي\s+(?:\S+\s+){0,6}?ان\s/u;
  const EN_MODAL = /\b(shall|must|is required to|are required to|may not|is prohibited|are prohibited)\b/i;
  const PROHIB = /لا يجوز|لا يحق|يمنع|تمنع|يحظر|تحظر|ممنوع|محظور|shall not|must not|may not|prohibit/i;
  const SEV_GROUPS = [
    /مالي|مبلغ|صرف|دفع|ريال|بدل|تكلف|ميزاني|موازن|فاتور|مشتري|عهده|رواتب|payment|financ|budget|cost|invoice|fund/i,
    /امن|سري|كلمه مرور|اختراق|تشفير|security|confidential|password|encrypt/i,
    /سلامه|حريق|اصاب|اخطار مهني|safety|hazard|fire/i,
    /قانون|لائح|عقوب|مخالف|نظامي|شرعي|legal|law|statut|regulat|penalt/i,
    /خلال\s|مهله|موعد|في موعد|ساعه|ايام|يوما|اسبوع|within|deadline|days|hours/i];
  const EVID = [
    [/موافق|اعتماد|يعتمد|معتمد|approv|authori[sz]/i, 'موافقة/اعتماد موقّع'],
    [/سجل|قيد|record|log|register/i, 'سجل'],
    [/نموذج|استمار|form\b/i, 'نموذج معبّأ'],
    [/تقرير|report/i, 'تقرير'],
    [/عقد|اتفاقي|contract|agreement/i, 'عقد/اتفاقية'],
    [/فاتور|سند|ايصال|invoice|receipt|voucher/i, 'مستند مالي (فاتورة/سند)'],
    [/محضر|اجتماع|لجنه|minutes|committee/i, 'محضر'],
    [/ابلاغ|بلاغ|تبلغ|يبلغ|اشعار|notif/i, 'إشعار/بلاغ مؤرّخ'],
    [/تدريب|training/i, 'سجل تدريب'],
    [/جرد|inventory|count/i, 'محضر جرد'],
    [/كلمه مرور|صلاحي|حساب|access|password|vpn|شبكه/i, 'إعدادات/سجلات النظام']];
  const REF_IN = /(?:المادة|مادة|البند|بند|الفقرة|فقرة|Article|Art\.|Section|Clause)\s*\(?\s*[\d٠-٩]+(?:[.\-/][\d٠-٩]+)*\s*\)?|(?:المادة|البند)\s+ال[ء-ي]+(?:\s+(?:عشرة|عشر))?/i;
  const NUM_LEAD = /^\s*\(?([\d٠-٩]+(?:[.\-][\d٠-٩]+)*)\s*[.)\-–:]\s+/;

  function isRequirement(s){ const n = nrm(s); return AR_MODAL.test(n) || AR_ALA.test(n) || EN_MODAL.test(s); }
  function severityOf(s){ const n = nrm(s); let v = 2 + (PROHIB.test(n) ? 1 : 0); SEV_GROUPS.forEach(r => { if (r.test(n)) v++; }); return Math.max(1, Math.min(5, v)); }
  function evidenceOf(s){ const n = nrm(s), out = []; for (const [r, l] of EVID) if (r.test(n) && !out.includes(l)) out.push(l); return out.slice(0, 2).join('، ') || 'مستند أو دليل يثبت التطبيق'; }
  function methodOf(s, ev){ const n = nrm(s);
    if (SEV_GROUPS[4].test(n)) return 'عيّنة';
    if (ev && !/^مستند أو دليل/.test(ev)) return 'مراجعة مستندات';
    if (/جهاز|اجهز|حاسوب|استخدام|حفظ|اتصال|ارتداء|مكان|موقع|device|use|wear|premises/i.test(n)) return 'ملاحظة';
    return 'مقابلة'; }
  function splitSent(t){ return String(t || '').split(/(?<=[.!؟?؛;])\s+|\n+/).map(x => x.trim()).filter(x => x.length >= 8); }
  function refOf(t){ const m = String(t).match(REF_IN); return m ? m[0].replace(/\s+/g, ' ').trim() : ''; }

  // doc: {name, blocks:[{t:'h'|'p', level, text, page}]} -> [{req, ref, cat, sev, evidence, method, page, source}]
  function extractRequirements(doc){
    const out = [], seen = new Set(); let cat = '', headRef = '';
    for (const b of (doc && doc.blocks) || []){
      const text = String(b.text || '').trim(); if (!text) continue;
      if (b.t === 'h'){ cat = text.replace(NUM_LEAD, '').slice(0, 80) || text.slice(0, 80); const m = text.match(NUM_LEAD); headRef = refOf(text) || (m ? 'البند ' + m[1] : ''); continue; }
      const lead = text.match(NUM_LEAD), paraRef = lead ? 'البند ' + lead[1] : '';
      for (const s0 of splitSent(text)){
        if (!isRequirement(s0)) continue;
        const s = s0.replace(NUM_LEAD, '').slice(0, 400), key = nrm(s); if (seen.has(key)) continue; seen.add(key);
        const ev = evidenceOf(s);
        out.push({ req: s, ref: refOf(s0) || paraRef || headRef, cat: cat || 'عام', sev: severityOf(s), evidence: ev, method: methodOf(s, ev), page: b.page || null, source: (doc && doc.name) || '' });
      }
    }
    return out;
  }

  /* ---- status parsing ---- */
  // scale: 'auto' (text only + 0/1/2), '01' (1 = compliant), 'pct' (0-100 or 0-1)
  function parseStatus(v, scale){
    scale = scale || 'auto'; const raw = String(v == null ? '' : v).trim(); if (!raw) return 'u';
    const s = nrm(raw).replace(/[.!]+$/, '');
    const pm = s.match(/^(\d+(?:\.\d+)?)\s*[%٪]$/);
    if (pm || (scale === 'pct' && /^\d+(\.\d+)?$/.test(s))){ let x = parseFloat(pm ? pm[1] : s); if (!pm && scale === 'pct' && x <= 1) x *= 100; return x >= 95 ? 'c' : x <= 5 ? 'n' : 'p'; }
    if (/^\d+(\.\d+)?$/.test(s)){ const x = +s; if (scale === '01') return x === 1 ? 'c' : x === 0 ? 'n' : null; return x === 2 ? 'c' : x === 1 ? 'p' : x === 0 ? 'n' : null; }
    if (/^(لا ينطبق|غير منطبق|لا تنطبق|غير قابل للتطبيق|n\/?a|not applicable|غ\.?م)$/.test(s)) return 'na';
    if (/^(لم يفحص|لم تفحص|غير مفحوص|لم يقيم|not checked|not assessed|pending|قيد الفحص)$/.test(s)) return 'u';
    if (/^(غير مطابق|غير ملتزم|غير متوافق|غير مستوفي|مخالف|لا|كلا|✗|✘|×|x|❌|no|non[- ]?compliant|not compliant|nc|fail|failed|غير مكتمل)$/.test(s)) return 'n';
    if (/^(مطابق جزئيا|جزئي|جزئيا|ملتزم جزئيا|مستوفي جزئيا|partial|partially|partially compliant|pc|½|~)$/.test(s)) return 'p';
    if (/^(مطابق|ملتزم|متوافق|مستوفي|نعم|✓|✔|✅|yes|y|compliant|c|pass|passed|ok|done|مكتمل)$/.test(s)) return 'c';
    return null;
  }
  function parseSeverity(v, max){
    const s = nrm(v); if (!s) return null;
    if (/^\d+(\.\d+)?$/.test(s)){ const x = +s; if (max && max > 5) return Math.max(1, Math.min(5, Math.ceil(x / max * 5))); return Math.max(1, Math.min(5, Math.round(x))); }
    if (/حرج|critical|جسيم/.test(s)) return 5; if (/عالي|مرتفع|high|major|كبير/.test(s)) return 4; if (/متوسط|medium|moderate/.test(s)) return 3;
    if (/منخفض|low|minor|بسيط/.test(s)) return 2; if (/طفيف|negligible|trivial/.test(s)) return 1; return null;
  }
  function parseDate(v){
    if (v == null || v === '') return null; if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 864e5);
    const s = nrm(v); let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); if (m) return new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/); if (m) return new Date(Date.UTC(+m[3], m[2] - 1, +m[1]));
    if (/^\d{5}$/.test(s)) return parseDate(+s); return null;
  }

  /* ---- import detection ---- */
  const H = {
    text: /البند|بند|المتطلب|متطلب|العنصر|السؤال|المعيار|الضابط|الوصف|نص|item|requirement|criteri|control|question|check/i,
    status: /الحاله|حاله|المطابقه|مطابق|النتيجه|التقييم|status|result|complian|conform|rating/i,
    sev: /الخطوره|خطوره|الوزن|وزن|الاهميه|اهميه|الاولويه|severity|weight|risk|priority|impact/i,
    cat: /القسم|المحور|الفئه|المجال|الباب|التصنيف|section|category|domain|area|chapter/i,
    evidence: /دليل|الدليل|شاهد|اثبات|evidence|proof/i,
    notes: /ملاحظ|تعليق|notes?|comment|remark|finding/i,
    ref: /مرجع|الماده|reference|clause|ref\b/i,
    owner: /المسؤول|مسؤول|owner|responsible/i,
    due: /استحقاق|موعد|due|deadline|target date/i };
  function detectImport(rows){
    if (!Array.isArray(rows) || rows.length < 4) return null;
    const head = (rows[0] || []).map(h => nrm(h)), body = rows.slice(1, 501), w = head.length; if (w < 2) return null;
    const colVals = j => body.map(r => r && r[j]).filter(v => v != null && String(v).trim() !== '');
    const used = new Set(), pick = (key, ok) => { for (let j = 0; j < w; j++) if (!used.has(j) && H[key].test(head[j]) && (!ok || ok(j))){ used.add(j); return j; } return -1; };
    // status column: header match with parsable values, else mostly textual status words
    let status = -1, scale = 'auto';
    const scaleFor = j => { const v = colVals(j); const nums = v.map(x => nrm(x)).filter(x => /^\d+(\.\d+)?$/.test(x)).map(Number);
      if (nums.length < .8 * v.length || !nums.length) return 'auto'; if (nums.every(x => x === 0 || x === 1)) return '01'; if (nums.every(x => x === 0 || x === 1 || x === 2)) return 'auto'; if (nums.every(x => x >= 0 && x <= 100)) return 'pct'; return null; };
    const share = (j, sc) => { const v = colVals(j); if (v.length < 3) return 0; return v.filter(x => parseStatus(x, sc) != null).length / v.length; };
    for (let j = 0; j < w && status < 0; j++) if (H.status.test(head[j]) && !H.text.test(head[j].replace(/حاله|status/g, ''))){ const sc = scaleFor(j); if (sc && share(j, sc) >= .7){ status = j; scale = sc; } }
    if (status < 0) for (let j = 0; j < w; j++){ const v = colVals(j); if (v.length < 3) continue; const words = v.filter(x => !/^\d+(\.\d+)?$/.test(nrm(x)) && parseStatus(x, 'auto') != null).length; if (words / v.length >= .8){ status = j; scale = 'auto'; break; } }
    if (status < 0) return null; used.add(status);
    let text = pick('text', j => colVals(j).length >= 3);
    if (text < 0){ let best = -1, bl = 11; for (let j = 0; j < w; j++){ if (used.has(j)) continue; const v = colVals(j); if (v.length < 3 || v.filter(x => /^[\d.,%\s-]+$/.test(String(x))).length > .3 * v.length) continue; const al = v.reduce((a, x) => a + String(x).length, 0) / v.length; if (al > bl){ bl = al; best = j; } } text = best; if (text >= 0) used.add(text); }
    if (text < 0) return null;
    const map = { text, status, scale };
    ['sev', 'cat', 'ref', 'evidence', 'owner', 'due', 'notes'].forEach(k => { map[k] = pick(k); });
    const parsed = body.filter(r => r && String(r[text] ?? '').trim() && parseStatus(r[status], scale) != null).length;
    if (parsed < 3) return null;
    map.headers = rows[0].map(h => String(h ?? ''));
    return map;
  }
  function importRows(rows, map, name){
    const sevMax = map.sev >= 0 ? Math.max(0, ...rows.slice(1).map(r => +nrm(r && r[map.sev])).filter(Number.isFinite)) : 0;
    const items = [];
    for (const r of rows.slice(1)){
      if (!r) continue; const t = String(r[map.text] ?? '').trim(); if (!t) continue;
      const g = k => map[k] >= 0 ? String(r[map[k]] ?? '').trim() : '';
      const st = parseStatus(r[map.status], map.scale); const due = map.due >= 0 ? parseDate(r[map.due]) : null;
      items.push(newItem({ req: t.slice(0, 600), cat: g('cat') || 'عام', ref: g('ref'), sev: parseSeverity(g('sev'), sevMax) || 3, evidence: '', status: st == null ? 'u' : st,
        note: g('evidence'), finding: g('notes'), owner: g('owner'), due: due ? due.toISOString().slice(0, 10) : '' }));
    }
    return { id: uid(), name: name || 'قائمة مستوردة', source: 'استيراد جدول', meta: { auditor: '', role: '', entity: '', period: '', sampling: '' }, items, imported: { headers: map.headers } };
  }

  /* ---- analysis ---- */
  let _uid = 0; function uid(){ return 'a' + Date.now().toString(36) + (++_uid); }
  function newItem(o){ return Object.assign({ id: uid(), req: '', ref: '', cat: 'عام', sev: 3, evidence: '', method: 'مراجعة مستندات', page: null, status: 'u', note: '', finding: '', owner: '', due: '', risk: null }, o || {}); }
  const SCORE = { c: 1, p: .5, n: 0 };
  const effSev = it => +(it.risk || it.sev || 3);
  function rates(items){
    let num = 0, den = 0, wn = 0, wd = 0; const cnt = { c: 0, p: 0, n: 0, na: 0, u: 0 };
    for (const it of items){ const s = it.status || 'u'; cnt[s] = (cnt[s] || 0) + 1; if (s in SCORE){ const w = effSev(it); num += SCORE[s]; den++; wn += w * SCORE[s]; wd += w; } }
    return { cnt, applicable: den, rate: den ? num / den : null, weightedRate: wd ? wn / wd : null, coverage: items.length ? (items.length - cnt.u) / items.length : null };
  }
  function gradeOf(r){ if (r == null || !isFinite(r)) return null; for (const g of GRADES) if (r >= g[1] - 1e-12) return g[0]; return 'E'; }
  function analyse(cl, today){
    if (!cl || !Array.isArray(cl.items)) return null;
    const now = today ? new Date(today) : new Date(), items = cl.items, R = rates(items);
    const cats = new Map(); items.forEach(it => { const k = it.cat || 'عام'; if (!cats.has(k)) cats.set(k, []); cats.get(k).push(it); });
    const byCat = [...cats].map(([cat, arr]) => { const r = rates(arr); return { cat, n: arr.length, applicable: r.applicable, rate: r.rate, weightedRate: r.weightedRate, nc: r.cnt.n, partial: r.cnt.p, major: arr.filter(it => it.status === 'n' && effSev(it) >= 4).length }; });
    const findings = items.map((it, i) => ({ it, i })).filter(x => x.it.status === 'n' || x.it.status === 'p').map(({ it, i }) => {
      const d = parseDate(it.due), od = d ? Math.floor((now - d) / 864e5) : null;
      return { i, id: it.id, req: it.req, ref: it.ref, cat: it.cat, sev: effSev(it), status: it.status, priority: effSev(it) * (it.status === 'n' ? 2 : 1), finding: it.finding, owner: it.owner, due: it.due, overdue: od != null && od > 0 ? od : 0, evidence: it.evidence };
    }).sort((a, b) => b.priority - a.priority || b.overdue - a.overdue);
    const systemic = byCat.filter(c => c.major >= 2).map(c => ({ cat: c.cat, major: c.major }));
    const DAYS = { 5: 15, 4: 30, 3: 60, 2: 90, 1: 120 };
    const capa = findings.map(f => ({ req: f.req, ref: f.ref, sev: f.sev, rootCause: '', action: (f.status === 'n' ? 'تصحيح عدم المطابقة' : 'استكمال المطابقة الجزئية') + (f.finding ? ': ' + f.finding : '') + '؛ ثم معالجة السبب (إجراء أو تدريب أو ضبط) وتوثيق الدليل' + (f.evidence ? ' (' + f.evidence + ')' : ''), owner: f.owner || '', due: f.due || '', suggestedDays: DAYS[f.sev] || 60 }));
    const checks = [], insp = items.filter(it => it.status !== 'u');
    const noEv = items.filter(it => it.status === 'c' && !String(it.note || '').trim()).length;
    if (noEv) checks.push({ t: `${noEv} بنداً مطابقاً بلا ملاحظة دليل`, e: 'الحكم بالمطابقة يحتاج إلى دليل مُسجّل (رقم مستند، عيّنة، مقابلة).', severity: noEv > 5 ? 3 : 2 });
    if (insp.length >= 5 && new Set(insp.map(it => it.status)).size === 1) checks.push({ t: 'كل البنود المفحوصة لها الحالة نفسها', e: `الحالة «${ST_L[insp[0].status]}» في ${insp.length} بنداً: نمط غير معتاد يستحق التأكد من أن الفحص تم بنداً بنداً.`, severity: 3 });
    if (items.length && R.cnt.na / items.length > .2) checks.push({ t: `«لا ينطبق» في ${Math.round(100 * R.cnt.na / items.length)}% من البنود`, e: 'النسبة تتجاوز 20%: راجع مبرر استبعاد كل بند، فالاستبعاد يرفع نسبة الامتثال.', severity: 3 });
    const hiU = items.filter(it => it.status === 'u' && effSev(it) >= 4).length;
    if (hiU) checks.push({ t: `${hiU} بنداً عالي الخطورة لم يُفحص`, e: 'البنود ذات الخطورة 4-5 أولى بالفحص؛ النتيجة الحالية لا تشملها.', severity: 4 });
    const nNoFind = items.filter(it => it.status === 'n' && !String(it.finding || '').trim()).length;
    if (nNoFind) checks.push({ t: `${nNoFind} بنداً غير مطابق بلا وصف للملاحظة`, e: 'وصف الملاحظة لازم لبناء الإجراء التصحيحي.', severity: 2 });
    const grade = gradeOf(R.weightedRate);
    return { name: cl.name, items: items.length, counts: R.cnt, applicable: R.applicable, rate: R.rate, weightedRate: R.weightedRate, coverage: R.coverage, grade, byCat, findings, systemic, capa, checks };
  }

  /* ================= built-in templates (generic, written for this tool) ================= */
  const MC = { 'د': 'مراجعة مستندات', 'ق': 'مقابلة', 'ل': 'ملاحظة', 'ع': 'عيّنة' };
  const TPL = {
    fin: ['الرقابة المالية الداخلية', `الفصل بين المهام|5|مصفوفة الصلاحيات وتوزيع المهام|د|لا يجمع موظف واحد بين صلاحية اعتماد العملية وتسجيلها محاسبياً وحفظ الأصل المرتبط بها.
الفصل بين المهام|4|سجلات صلاحيات النظام المالي|ع|صلاحيات المستخدمين في النظام المالي تعكس المهام المسندة فعلاً وتُراجع دورياً وتُسحب عند انتهاء الحاجة.
مصفوفة الصلاحيات|5|مصفوفة صلاحيات معتمدة|د|توجد مصفوفة صلاحيات مالية معتمدة تحدد حدود الاعتماد لكل مستوى إداري.
مصفوفة الصلاحيات|4|عيّنة معاملات معتمدة|ع|المعاملات المعتمدة في العيّنة لم تتجاوز حدود الصلاحية المقررة لمعتمِدها.
مصفوفة الصلاحيات|3|قرارات التفويض|د|تفويض الصلاحيات المالية مكتوب ومحدد المدة والسقف ويُلغى بانتهاء سببه.
دورة المشتريات|4|طلبات شراء معتمدة|ع|كل عملية شراء تبدأ بطلب شراء معتمد ومبرَّر قبل الالتزام مع المورد.
دورة المشتريات|4|عروض أسعار ومحضر مقارنة|ع|تُطلب عروض أسعار متعددة وفق الحدود المقررة وتوثَّق أسباب اختيار المورد.
دورة المشتريات|5|أمر الشراء وسند الاستلام والفاتورة|ع|لا يُصرف لمورد قبل مطابقة أمر الشراء وسند الاستلام والفاتورة (المطابقة الثلاثية) وتسوية الفروق.
دورة المشتريات|3|سجل تعديلات بيانات الموردين|د|بيانات الموردين الرئيسية (الحساب البنكي خاصة) لا تُعدَّل إلا بطلب موثق ومراجعة مستقلة.
دورة المشتريات|4|إقرارات أعضاء اللجان|د|أعضاء لجان الترسية يقدّمون إقرارات عدم تعارض المصالح لكل منافسة.
المدفوعات|5|سندات صرف مؤيدة|ع|كل سند صرف مؤيد بمستندات أصلية ومعتمد من صاحب الصلاحية قبل التنفيذ.
المدفوعات|4|مستندات مختومة بالصرف|ع|تُعلَّم المستندات المصروفة بما يمنع صرفها مرة ثانية.
المدفوعات|4|إعدادات التحويل البنكي|د|التحويلات البنكية فوق حد محدد تتطلب اعتمادين مستقلين على الأقل.
التسويات البنكية|5|تسويات بنكية شهرية موقّعة|د|تُعدّ تسوية لكل حساب بنكي شهرياً ويعتمدها شخص غير معدّها.
التسويات البنكية|4|كشف البنود المعلقة|د|البنود المعلقة في التسويات تُتابع ولا يبقى منها ما تجاوز مدة معقولة دون تفسير.
العهد النقدية|3|سجل العهدة ومحاضر الجرد المفاجئ|ل|للعهدة النقدية سقف معتمد وأمين محدد، وتُجرد جرداً مفاجئاً موثقاً.
العهد النقدية|3|مستندات تعويض العهدة|ع|تعويض العهدة يتم بمستندات مؤيدة ولا تُستخدم لمصروفات تتجاوز الحد المسموح.
الرواتب|5|مسير الرواتب ومطابقته|ع|مسير الرواتب يطابَق مع سجلات الموظفين الفعليين ويعتمده غير معدّه قبل الصرف.
الرواتب|4|قرارات التعديل|ع|أي تعديل على الراتب أو البدلات مستند إلى قرار معتمد ومؤرخ.
الرواتب|4|كشف المنتهية خدماتهم|د|يوقف صرف رواتب المنتهية خدماتهم في موعده ويُراجع ذلك دورياً.
الأصول الثابتة|3|سجل الأصول|د|يوجد سجل محدّث للأصول الثابتة يتضمن الموقع والمسؤول والتكلفة والإهلاك.
الأصول الثابتة|3|محاضر الجرد|ل|تُجرد الأصول دورياً وتُسوّى الفروق بين السجل والواقع بقرار معتمد.
الأصول الثابتة|3|محاضر الاستبعاد|د|بيع الأصول أو استبعادها يتم بموافقة مختصة ويُثبت في السجلات.
المخزون|4|محاضر الجرد الدوري|ل|يُجرد المخزون دورياً بحضور طرف مستقل عن أمين المخزن.
المخزون|3|تقرير المخزون الراكد|د|يُحدد المخزون الراكد أو التالف ويُعالج محاسبياً بقرار معتمد.
الإيرادات والذمم|4|فواتير مرقمة تسلسلياً|ع|الإيرادات تُثبت بفواتير مرقمة تسلسلياً ويُتحقق من اكتمال التسلسل.
الإيرادات والذمم|4|تقرير أعمار الذمم|د|تُعدّ أعمار الذمم المدينة دورياً وتُتابع المتأخرات ويُحدد المشكوك في تحصيله.
الإيرادات والذمم|4|قرارات الإعدام والخصم|د|إعدام الديون أو منح الخصومات لا يتم إلا بموافقة صاحب صلاحية مستقل عن التحصيل.
القيود اليومية|4|قيود يدوية معتمدة|ع|القيود اليومية اليدوية مؤيدة بمستندات ومعتمدة من غير معدّها.
القيود اليومية|4|تقرير القيود غير الاعتيادية|ع|تُراجع القيود غير الاعتيادية (نهاية الفترة، مبالغ مستديرة، خارج أوقات العمل) مراجعة مستقلة.
الموازنة|3|تقرير الانحرافات|د|تُقارن المصروفات الفعلية بالموازنة دورياً وتُفسَّر الانحرافات الجوهرية.
الموازنة|4|موافقات المناقلة|د|لا يُتجاوز اعتماد بند في الموازنة ولا يُناقل بين البنود إلا بموافقة معتمدة.
حفظ المستندات|3|جدول الاحتفاظ|د|المستندات المالية محفوظة طوال المدة المقررة ويمكن استرجاعها عند الطلب.
حفظ المستندات|3|سجل النسخ الاحتياطي|د|للبيانات المالية الإلكترونية نسخ احتياطية مختبرة قابلة للاستعادة.`],
    hr: ['الشؤون الإدارية والموارد البشرية', `ملفات الموظفين|3|ملف الموظف|ع|لكل موظف ملف مكتمل يتضمن العقد والمؤهلات والهوية وقرارات التعيين والتعديل.
ملفات الموظفين|4|ضوابط الوصول للملفات|ل|ملفات الموظفين محفوظة بما يقصر الاطلاع عليها على المخوَّلين.
الأوصاف الوظيفية|3|بطاقات الوصف الوظيفي|د|لكل وظيفة وصف معتمد يحدد المهام والمسؤوليات والمؤهلات وخط الارتباط.
الأوصاف الوظيفية|2|توقيع الموظف على الوصف|ع|اطّلع الموظف على وصفه الوظيفي ووقّع عليه، ويُحدّث الوصف عند تغيّر المهام.
الحضور والانصراف|3|سجل الحضور|ع|يُسجّل الحضور والانصراف بوسيلة موثوقة وتُعالج حالات الغياب والتأخير وفق اللائحة.
الحضور والانصراف|3|تكليفات العمل الإضافي|ع|العمل الإضافي مسبوق بتكليف معتمد ومطابق لساعات العمل الفعلية قبل صرف مقابله.
الإجازات|3|نماذج الإجازة المعتمدة|ع|كل إجازة مسبوقة بطلب معتمد وتُخصم من الرصيد الصحيح.
الإجازات|2|كشف أرصدة الإجازات|د|أرصدة الإجازات محدّثة ومطابقة للسجلات وتُعالج الأرصدة المتراكمة وفق اللائحة.
التوظيف|4|محضر لجنة المقابلات|ع|التعيين يتم بإعلان أو ترشيح موثق ومفاضلة بمعايير معلنة ومحضر لجنة.
التوظيف|4|ما يثبت التحقق من المؤهلات|ع|يُتحقق من صحة المؤهلات والخبرات قبل التعيين ويُحفظ ما يثبت ذلك.
التوظيف|3|الملاك الوظيفي المعتمد|د|لا يُعيَّن على وظيفة غير معتمدة أو غير ممولة.
تقييم الأداء|3|نماذج التقييم الموقعة|ع|يُقيَّم أداء الموظفين في الموعد المحدد بأهداف متفق عليها مسبقاً.
تقييم الأداء|3|سجل التظلمات|د|توجد آلية للتظلم من التقييم ويُبت فيها خلال مدة محددة.
التدريب|2|خطة التدريب|د|توجد خطة تدريب سنوية مبنية على احتياجات محددة ويُقاس أثرها.
التدريب|2|سجلات حضور الدورات|ع|تُوثَّق الدورات المنفذة وحضور المتدربين وتكلفتها.
المراسلات والأرشفة|3|سجل الوارد والصادر|ع|للمراسلات الواردة والصادرة أرقام وتواريخ قيد وتُتابع حتى إنجازها.
المراسلات والأرشفة|3|خطة التصنيف ومحاضر الإتلاف|د|الأرشيف مصنَّف وفق خطة معتمدة، ويُتلف ما انتهت مدة حفظه بمحضر.
المراسلات والأرشفة|3|ضوابط الأرشيف|ل|المستندات السرية محفوظة بما يحميها من الاطلاع أو التلف.
التفويض|4|قرارات التفويض|د|قرارات التفويض الإداري مكتوبة ومحددة النطاق والمدة ومعلنة لمن يعنيه الأمر.
التفويض|3|عيّنة قرارات صادرة بالتفويض|ع|القرارات الصادرة بالتفويض في حدوده ويُشار فيها إلى سند التفويض.
المحاضر والاجتماعات|3|محاضر موقعة|ع|لاجتماعات اللجان محاضر مؤرخة موقعة تتضمن الحضور والقرارات والمسؤوليات والمواعيد.
المحاضر والاجتماعات|3|سجل متابعة القرارات|د|تُتابع قرارات الاجتماعات حتى التنفيذ ويُعرض موقفها في الاجتماع التالي.
السياسات والإجراءات|4|قائمة السياسات المعتمدة|د|السياسات واللوائح معتمدة من الجهة المختصة ومؤرخة ومنشورة للمعنيين.
السياسات والإجراءات|3|سجل المراجعة الدورية|د|تُراجع السياسات في مواعيد محددة ويُسجل تاريخ آخر مراجعة ومن أجراها.
تعارض المصالح|4|إقرارات سنوية موقعة|ع|يقدّم الموظفون المعنيون إقرار تعارض مصالح سنوياً وعند تغيّر الظروف.
تعارض المصالح|4|سجل حالات التعارض|د|تُسجَّل حالات التعارض المفصح عنها وكيفية معالجتها.
السلوك الوظيفي|3|إقرارات الاطلاع على مدونة السلوك|ع|اطّلع الموظفون على مدونة السلوك ووقّعوا بما يفيد ذلك.
السلوك الوظيفي|4|سجل البلاغات|د|توجد قناة آمنة للإبلاغ عن المخالفات تحمي المبلِّغ وتُتابع البلاغات.
إنهاء الخدمة|4|نموذج إخلاء الطرف|ع|عند انتهاء الخدمة تُسترد العهد وتُسحب الصلاحيات وتُستكمل المخالصة.`],
    pdp: ['حماية البيانات الشخصية (مبادئ عامة)', `الأساس النظامي|5|سجل أنشطة المعالجة|د|لكل نشاط معالجة لبيانات شخصية غرض محدد وأساس نظامي موثق.
سجل المعالجة|4|سجل أنشطة المعالجة|د|يوجد سجل محدّث لأنشطة المعالجة يبيّن البيانات والأغراض والجهات المتلقية ومدد الاحتفاظ.
تقليل البيانات|4|نماذج جمع البيانات|د|لا تُجمع إلا البيانات اللازمة للغرض المعلن.
الشفافية|4|إشعار الخصوصية|د|يُبلَّغ أصحاب البيانات بإشعار واضح عن الغرض والجهة ومدة الحفظ وحقوقهم.
الموافقة|4|سجل الموافقات|ع|حين تكون الموافقة هي الأساس تُوثَّق ويمكن سحبها بسهولة.
الحقوق|4|سجل طلبات أصحاب البيانات|ع|تُستقبل طلبات الاطلاع والتصحيح والحذف وتُجاب خلال المدة المقررة.
الحقوق|3|إجراء الاعتراض والتقييد|د|توجد آلية لاعتراض صاحب البيانات على المعالجة أو طلب تقييدها حيث ينطبق ذلك.
الدقة|3|إجراء التحديث|د|توجد إجراءات لتصحيح البيانات غير الدقيقة وتحديثها.
الاحتفاظ والإتلاف|4|جدول الاحتفاظ ومحاضر الإتلاف|د|تُحذف البيانات أو تُزال هويتها بانتهاء الغرض أو مدة الاحتفاظ.
الأمن|5|ضوابط الوصول|ل|الوصول إلى البيانات الشخصية مقصور على من يحتاجه لعمله ويُسجَّل.
الأمن|5|إعدادات التشفير|د|البيانات الحساسة محمية بالتشفير أثناء النقل والتخزين.
الأمن|4|سجلات الوصول|ع|تُراجع سجلات الوصول إلى البيانات الشخصية دورياً لاكتشاف الاستخدام غير المصرح.
الحوادث|5|إجراء الاستجابة وسجل الحوادث|د|توجد إجراءات لاكتشاف تسرب البيانات وتقييمه وإبلاغ الجهات وأصحاب البيانات عند اللزوم في المهلة المقررة.
المعالِجون|4|عقود المعالجين|د|عقود الجهات التي تعالج البيانات نيابةً عن المنشأة تتضمن التزامات الحماية والسرية.
النقل خارج الحدود|5|تقييم النقل|د|نقل البيانات خارج البلد لا يتم إلا وفق الضوابط النظامية المعمول بها وبعد تقييم موثق.
تقييم الأثر|4|تقييم أثر الخصوصية|د|يُجرى تقييم أثر قبل المعالجات عالية المخاطر أو التقنيات الجديدة.
الحوكمة|4|قرار تعيين المسؤول|د|توجد جهة أو شخص مسؤول عن حماية البيانات بصلاحيات واضحة.
التوعية|3|سجلات التوعية|ع|تلقّى الموظفون الذين يتعاملون مع البيانات الشخصية توعية دورية.
البيانات الحساسة|5|ضوابط خاصة موثقة|د|البيانات الصحية والمالية وبيانات الأطفال وما في حكمها تخضع لضوابط أشد.
التسويق|3|سجل الاشتراك وإلغائه|ع|الرسائل التسويقية مبنية على موافقة ويمكن إلغاء الاشتراك فيها بسهولة.
المراقبة|3|لوحات الإشعار وسياسة الكاميرات|ل|استخدام كاميرات المراقبة معلن ومحدود بغرضه وتسجيلاته محفوظة لمدة محددة.
الخصوصية في التصميم|3|متطلبات المشاريع|د|تُراعى الخصوصية في تصميم الأنظمة الجديدة وإعداداتها الافتراضية.
المستندات|3|عيّنة مستندات متداولة|ع|المستندات المتداولة داخلياً وخارجياً لا تتضمن بيانات شخصية زائدة عن الحاجة.
بيئات الاختبار|4|إعدادات بيئات الاختبار|ل|لا تُستخدم بيانات شخصية حقيقية في بيئات التطوير والاختبار دون إخفاء.
المساءلة|3|ملف الامتثال|د|تحتفظ المنشأة بما يثبت التزامها بمبادئ الحماية.`],
    sec: ['أمن المعلومات (ممارسات عامة)', `الحوكمة|4|سياسة أمن المعلومات|د|توجد سياسة أمن معلومات معتمدة ومنشورة وتُراجع دورياً.
الحوكمة|3|سجل المخاطر|د|تُقيَّم مخاطر أمن المعلومات دورياً وتُسجَّل مع خطط معالجتها.
الأصول|3|سجل الأصول التقنية|د|يوجد جرد محدّث للأجهزة والأنظمة والبيانات مع مالك لكل أصل.
الأصول|3|دليل التصنيف|د|تُصنَّف المعلومات بحسب حساسيتها وتُعامل وفق تصنيفها.
الوصول|5|طلبات منح الصلاحيات|ع|تُمنح الصلاحيات بطلب معتمد وبأقل قدر لازم.
الوصول|5|تقرير مراجعة الصلاحيات|د|تُراجع صلاحيات المستخدمين دورياً وتُسحب فور انتهاء الخدمة أو تغيّر المهام.
الوصول|5|إعدادات المصادقة|ل|الحسابات المميزة والوصول عن بُعد محمية بمصادقة متعددة العوامل.
الوصول|4|سياسة كلمات المرور|د|كلمات المرور قوية ولا تُشارَك ولا تُحفظ نصاً صريحاً.
الحسابات|4|قائمة الحسابات المشتركة والخاملة|د|لا توجد حسابات مشتركة غير مبررة، وتُعطَّل الحسابات الخاملة.
التشغيل|4|سجل التحديثات|د|تُطبق التحديثات الأمنية في مهل محددة بحسب خطورتها.
التشغيل|4|تقارير الحماية من البرمجيات الضارة|ل|الأجهزة محمية من البرمجيات الضارة والحماية محدّثة.
التشغيل|5|سجل النسخ الاحتياطي واختبارات الاستعادة|د|تؤخذ نسخ احتياطية دورية محفوظة بمعزل وتُختبر استعادتها.
التشغيل|4|سجلات الأحداث|د|تُفعَّل سجلات الأحداث للأنظمة المهمة وتُحفظ وتُراجع.
الشبكات|4|مخطط الشبكة وقواعد الجدار الناري|د|الشبكة مقسّمة وقواعد الجدار الناري موثقة ومراجعة.
الشبكات|4|إعدادات الشبكة اللاسلكية|ل|الشبكة اللاسلكية للضيوف معزولة عن شبكة العمل.
التطوير والتغيير|4|نتائج الاختبار الأمني|د|تُختبر الأنظمة أمنياً قبل تشغيلها وبعد التغييرات الجوهرية.
التطوير والتغيير|3|سجل طلبات التغيير|ع|التغييرات على الأنظمة الإنتاجية تمر بطلب واعتماد واختبار.
الحوادث|5|خطة الاستجابة للحوادث|د|توجد خطة معتمدة للاستجابة للحوادث بأدوار واضحة وتُختبر.
الحوادث|4|سجل الحوادث|د|تُسجَّل الحوادث الأمنية وتُحلَّل أسبابها وتُتابع إجراءاتها.
الاستمرارية|4|خطة الاستمرارية ونتائج اختبارها|د|توجد خطة لاستمرارية الأعمال والتعافي من الكوارث تُختبر دورياً.
الموردون|4|بنود الأمن في العقود|د|عقود الموردين المتعاملين مع الأنظمة أو البيانات تتضمن متطلبات أمنية.
الأمن المادي|4|سجل الدخول لغرف الخوادم|ل|الدخول إلى غرف الخوادم والأجهزة الحساسة مقيد ومسجل.
الأمن المادي|3|جولة على المكاتب|ل|لا تُترك مستندات حساسة أو شاشات مفتوحة دون رقابة.
التوعية|3|سجلات التوعية ونتائج التصيد التجريبي|ع|يتلقى الموظفون توعية أمنية دورية وتُقاس فعاليتها.
الأجهزة المحمولة|4|سياسة الأجهزة المحمولة|د|الأجهزة المحمولة ووسائط التخزين مشفرة وتُدار مركزياً.
التشفير|4|إجراءات إدارة المفاتيح|د|مفاتيح التشفير والشهادات تُدار وتُجدد وتُحفظ بأمان.`],
    qa: ['جودة الإجراءات', `التوثيق|4|دليل الإجراءات|د|لكل إجراء رئيسي وثيقة معتمدة تحدد الغرض والنطاق والخطوات والمسؤوليات والمدخلات والمخرجات.
التوثيق|3|خرائط الإجراءات|د|للإجراءات الرئيسية مخططات تدفق تبين نقاط الاعتماد والرقابة.
التوثيق|3|مقارنة الوثيقة بالتطبيق|ل|الممارسة الفعلية مطابقة للإجراء الموثق.
ضبط الإصدارات|4|سجل الإصدارات|د|لكل وثيقة رقم إصدار وتاريخ وجهة اعتماد وسجل تعديلات.
ضبط الإصدارات|4|ملاحظة نقاط الاستخدام|ل|النسخة المتاحة في مواقع العمل هي النسخة السارية، والنسخ الملغاة مسحوبة أو معلَّمة.
ضبط الإصدارات|3|القائمة الرئيسية للوثائق|د|توجد قائمة رئيسية بالوثائق السارية وحالتها.
السجلات|3|عيّنة سجلات|ع|السجلات المطلوبة بالإجراءات مستوفاة ومؤرخة وموقعة ومحفوظة.
المسؤوليات|3|مصفوفة المسؤوليات|د|المسؤوليات في كل إجراء محددة بالوظيفة لا بالأشخاص ومعروفة للعاملين.
المسؤوليات|3|مقابلات العاملين|ق|يعرف العاملون الإجراءات التي تخصهم وأين يجدونها.
مؤشرات الأداء|4|بطاقات المؤشرات|د|للإجراءات الرئيسية مؤشرات أداء محددة التعريف والمعادلة والمستهدف ومصدر البيانات.
مؤشرات الأداء|3|تقارير المؤشرات|د|تُقاس المؤشرات في مواعيدها وتُرفع نتائجها لصاحب القرار.
مؤشرات الأداء|3|محاضر مراجعة الأداء|د|تُحلل الانحرافات عن المستهدف وتُتخذ إجراءات بشأنها.
مؤشرات الأداء|3|إعادة حساب عيّنة|ع|بيانات المؤشرات قابلة للتتبع إلى مصدرها ويمكن إعادة حسابها.
عدم المطابقة|4|سجل عدم المطابقة|د|تُسجَّل حالات عدم المطابقة والشكاوى ويُحدد أثرها.
الإجراءات التصحيحية|4|طلبات الإجراء التصحيحي|ع|لكل عدم مطابقة جوهرية تحليل سبب جذري وإجراء تصحيحي ومسؤول وموعد.
الإجراءات التصحيحية|4|ما يثبت التحقق من الفعالية|د|يُتحقق من فعالية الإجراءات التصحيحية بعد تنفيذها ولا تُغلق قبل ذلك.
الإجراءات التصحيحية|3|تقرير الإجراءات المتأخرة|د|تُتابع الإجراءات المتأخرة وتُصعَّد.
المراجعة الداخلية|4|خطة المراجعة الداخلية|د|توجد خطة مراجعة داخلية مبنية على المخاطر تغطي الإجراءات خلال دورة محددة.
المراجعة الداخلية|3|تقارير المراجعة|د|المراجعون مستقلون عن العمل الذي يراجعونه وتقاريرهم موثقة.
المخاطر|3|سجل مخاطر الإجراءات|د|حُددت مخاطر كل إجراء رئيسي وضوابط الحد منها.
المستفيدون|3|سجل الشكاوى|د|تُستقبل ملاحظات المستفيدين وشكاواهم وتُعالج في مهل محددة ويُرد عليهم.
المستفيدون|3|نتائج قياس الرضا|د|يُقاس رضا المستفيدين بمنهجية موثقة وتُستخدم النتائج في التحسين.
التحسين|3|سجل مبادرات التحسين|د|توجد مبادرات تحسين موثقة مبنية على تحليل البيانات.
الكفاءة|3|مصفوفة الكفاءات|د|حُددت الكفاءات اللازمة لكل دور وتُسد الفجوات بالتدريب.
المراجعة الإدارية|4|محضر المراجعة الإدارية|د|تراجع الإدارة العليا أداء منظومة الإجراءات دورياً وتتخذ قرارات موثقة.`] };
  function template(key){
    const t = TPL[key]; if (!t) return null;
    const items = t[1].split('\n').map(l => l.split('|')).filter(p => p.length === 5).map(([cat, sev, ev, m, req]) => newItem({ cat, sev: +sev, evidence: ev, method: MC[m] || m, req }));
    return { id: uid(), name: t[0], source: 'قالب عام', template: key, meta: { auditor: '', role: '', entity: '', period: '', sampling: '' }, items };
  }

  /* ================= UI state (closure) ================= */
  const ui = { lists: [], cur: -1, page: 0, fcat: '', fst: '', edit: null, draft: false, loaded: false, tpl: 'fin', impCache: null };
  const PER = 20, DKEY = 'mostabeen-audit-draft';
  const curList = () => ui.lists[ui.cur] || null;
  function saveDraft(){ if (!ui.draft) return; try { localStorage.setItem(DKEY, JSON.stringify({ lists: ui.lists, cur: ui.cur })); } catch (e) {} }
  function loadDraft(){ if (ui.loaded) return; ui.loaded = true; try { const s = localStorage.getItem(DKEY); if (s){ const o = JSON.parse(s); if (o && Array.isArray(o.lists) && o.lists.length && !ui.lists.length){ ui.lists = o.lists.filter(validList); ui.cur = Math.min(+o.cur || 0, ui.lists.length - 1); ui.draft = true; } } } catch (e) {} }
  function validList(l){ return l && typeof l === 'object' && Array.isArray(l.items); }
  function addList(l){ if (!l.meta) l.meta = { auditor: '', role: '', entity: '', period: '', sampling: '' }; l.items = l.items.map(newItem); ui.lists.push(l); ui.cur = ui.lists.length - 1; ui.page = 0; ui.fcat = ''; ui.fst = ''; ui.edit = null; saveDraft(); }
  const g = (id) => typeof document !== 'undefined' ? document.getElementById(id) : null;
  const pcx = x => x == null || !isFinite(x) ? '—' : (100 * x).toFixed(1) + '%';
  const sevL = v => `${v} ${SEV_L[v] || ''}`;
  const yieldUI = () => new Promise(r => setTimeout(r, 0));
  const doBusy = m => { try { busy(m); } catch (e) {} };

  /* ---- sources ---- */
  async function genFromDocs(docs, name){
    const items = [];
    for (let i = 0; i < docs.length; i++){
      doBusy(`جارٍ استخراج المتطلبات من المستند ${i + 1} من ${docs.length}…`); await yieldUI();
      try { extractRequirements(docs[i]).forEach(x => items.push(newItem(x))); } catch (e) { console.error(e); }
    }
    if (!items.length){ render(); toast('لم يُعثر على عبارات إلزامية (يجب، يلتزم، لا يجوز، shall…) في النص'); return; }
    addList({ id: uid(), name, source: 'مولّدة من مستندات', meta: null, items }); render(); toast(`استُخرج ${items.length} متطلباً: راجعها مقابل النص الرسمي`);
  }
  function corpusItems(){ try { const c = MB.api.corpus && MB.api.corpus.current && MB.api.corpus.current(); return (c && Array.isArray(c.items)) ? c.items : Array.isArray(c) ? c : []; } catch (e) { return []; } }
  async function corpusDocs(){
    const out = [];
    for (const it of corpusItems()){
      if (!it) continue; let d = it.keepDoc || it.doc || null;
      if (!d && it.file && it.type !== 'table' && it.type !== 'image'){ try { const r = await MB.parseFile(it.file); if (r.type === 'doc') d = r.doc; } catch (e) {} }
      if (!d && it.text && it.type !== 'table') d = { name: it.path || it.name, blocks: String(it.text).split(/\n+/).map(t => ({ t: 'p', text: t })) };
      if (d && d.blocks) out.push(Object.assign({}, d, { name: it.path || d.name }));
    }
    return out;
  }
  async function corpusTables(){
    const out = [];
    for (const it of corpusItems()){
      if (!it) continue;
      if (it.type === 'table'){ let rows = it.rows; if (!rows && it.file){ try { const r = await MB.parseFile(it.file); if (r.type === 'table') rows = r.rows; } catch (e) {} } if (rows) out.push({ name: it.path || it.name, rows }); }
      const d = it.keepDoc || it.doc; if (d && d.tables) d.tables.forEach((tb, k) => out.push({ name: (it.path || d.name) + ' · جدول ' + (k + 1), rows: tb.rows }));
    }
    return out;
  }
  function tableRows(){ if (!S || !S.cols || !S.cols.length) return null; const n = Math.min(S.n, 200000); const rows = [S.cols.map(c => c.name)]; for (let i = 0; i < n; i++) rows.push(S.cols.map(c => c.raw[i])); return rows; }
  function detectCurrentTable(){
    const key = S && S.cols ? S.name + '|' + S.n + '|' + S.cols.length : ''; if (ui.impCache && ui.impCache.key === key) return ui.impCache.map;
    let map = null; try { if (key){ const head = [S.cols.map(c => c.name)], body = []; for (let i = 0; i < Math.min(S.n, 500); i++) body.push(S.cols.map(c => c.raw[i])); map = detectImport(head.concat(body)); } } catch (e) {}
    ui.impCache = { key, map }; return map;
  }

  /* ---- exports ---- */
  const COLS = ['#', 'الفئة', 'البند', 'المرجع', 'الصفحة', 'الخطورة', 'الدليل المتوقع', 'طريقة الفحص', 'الحالة', 'ملاحظة الدليل', 'الملاحظة', 'المسؤول', 'تاريخ الاستحقاق'];
  function rowsFor(cl, filled){ return [COLS].concat(cl.items.map((it, i) => [i + 1, it.cat, it.req, it.ref, it.page || '', effSev(it), it.evidence, it.method].concat(filled ? [ST_L[it.status] || '', it.note, it.finding, it.owner, it.due] : ['', '', '', '', '']))); }
  async function exportXlsx(filled){
    const cl = curList(); if (!cl) return;
    if (!window.XLSX){ try { await MB.lib('xlsx'); } catch (e) {} } if (!window.XLSX){ toast('مكتبة Excel غير متاحة'); return; }
    const wb = XLSX.utils.book_new(), add = (n, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
    const m = cl.meta || {};
    add('البيانات', [['القائمة', cl.name], ['المصدر', cl.source || ''], ['المدقق', m.auditor], ['الصفة', m.role], ['الجهة', m.entity], ['الفترة', m.period], ['ملاحظات العيّنة', m.sampling], [], ['تنبيه', 'أداة مساعدة للمختص؛ ليست حكماً مهنياً ولا شهادة. راجع المتطلبات المولّدة مقابل النص الرسمي.']]);
    add('القائمة', rowsFor(cl, filled));
    if (filled){ const an = analyse(cl);
      add('التحليل', [['المؤشر', 'القيمة'], ['نسبة الامتثال', an.rate], ['نسبة الامتثال الموزونة', an.weightedRate], ['التغطية', an.coverage], ['الدرجة', an.grade || '—'], [], ['الفئة', 'البنود', 'المنطبقة', 'النسبة', 'الموزونة', 'غير مطابق', 'جسيمة']].concat(an.byCat.map(c => [c.cat, c.n, c.applicable, c.rate, c.weightedRate, c.nc, c.major])));
      add('عدم المطابقة', [['#', 'البند', 'المرجع', 'الفئة', 'الخطورة', 'الحالة', 'الأولوية', 'الملاحظة', 'المسؤول', 'الاستحقاق', 'أيام التأخر']].concat(an.findings.map(x => [x.i + 1, x.req, x.ref, x.cat, x.sev, ST_L[x.status], x.priority, x.finding, x.owner, x.due, x.overdue])));
      add('الإجراءات التصحيحية', [['البند', 'المرجع', 'الخطورة', 'السبب الجذري', 'الإجراء', 'المسؤول', 'الموعد', 'مهلة مقترحة (يوم)']].concat(an.capa.map(c => [c.req, c.ref, c.sev, c.rootCause, c.action, c.owner, c.due, c.suggestedDays]))); }
    wb.Workbook = { Views: [{ RTL: true }] };
    saveFile(`mostabeen-checklist-${filled ? 'filled' : 'blank'}.xlsx`, new Blob([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function exportHtml(){
    const cl = curList(); if (!cl) return; const an = analyse(cl), m = cl.meta || {};
    const st = (g('app-style') || {}).textContent || '';
    const body = `<div class="paper"><h1>${escH(cl.name)}</h1><p class="muted small">أداة مساعدة للمختص؛ ليست حكماً مهنياً ولا شهادة مطابقة. المتطلبات المولّدة آلياً تُراجع مقابل النص الرسمي.</p>
      <section><h2>بيانات الفحص</h2><p>المدقق: ${escH(m.auditor)} · الصفة: ${escH(m.role)} · الجهة: ${escH(m.entity)} · الفترة: ${escH(m.period)}</p><p>العيّنة: ${escH(m.sampling)}</p></section>
      ${summaryHTML(an)}
      <section><h2>البنود</h2><table><thead><tr>${COLS.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rowsFor(cl, true).slice(1).map(r => `<tr>${r.map(v => `<td>${escH(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></section>
      ${findingsHTML(an)}${capaHTML(an)}</div>`;
    saveFile('mostabeen-checklist.html', `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(cl.name)}</title><style>${st} table{border-collapse:collapse;width:100%} td,th{border:1px solid #bbb;padding:4px;font-size:.8rem;vertical-align:top}</style></head><body><div class="wrap">${body}</div></body></html>`, 'text/html');
  }

  /* ---- rendering ---- */
  function bars(pairs){ return `<div class="bars">${pairs.map(([k, v, s]) => `<div class="brow"><div class="blab">${escH(k)}</div><div class="btrack"><div class="bfill" style="width:${v == null ? 0 : Math.round(100 * v)}%"></div></div><div class="bval"><span class="num">${pcx(v)}</span>${s ? ' · ' + escH(s) : ''}</div></div>`).join('')}</div>`; }
  function summaryHTML(an){
    if (!an) return '';
    const gl = an.grade ? GRADES.find(x => x[0] === an.grade)[2] : 'لا يمكن الحساب';
    return `<section><h2>نتيجة الفحص</h2><div class="tiles">
      <div class="tile"><span class="k">نسبة الامتثال</span><span class="v">${pcx(an.rate)}</span><span class="s">${an.applicable} بنداً منطبقاً مفحوصاً</span></div>
      <div class="tile"><span class="k">النسبة الموزونة بالخطورة</span><span class="v">${pcx(an.weightedRate)}</span><span class="s">الوزن = درجة الخطورة 1-5</span></div>
      <div class="tile"><span class="k">الدرجة</span><span class="v">${an.grade || '—'}</span><span class="s">${gl}</span></div>
      <div class="tile"><span class="k">التغطية</span><span class="v">${pcx(an.coverage)}</span><span class="s">${an.items - an.counts.u} من ${an.items} بنداً فُحص</span></div></div>
      <p class="small muted">المعادلة: النسبة = (عدد المطابق + 0.5 × المطابق جزئياً) ÷ (المطابق + الجزئي + غير المطابق)؛ الموزونة = Σ(الخطورة × الدرجة) ÷ Σ الخطورة، حيث الدرجة 1 للمطابق و0.5 للجزئي و0 لغير المطابق. «لا ينطبق» و«لم يُفحص» مستبعدان. الدرجة من النسبة الموزونة: A ≥ 90% · B ≥ 80% · C ≥ 70% · D ≥ 60% · E أقل من 60%.${an.coverage != null && an.coverage < .8 ? ' <b>التغطية أقل من 80%: النتيجة لا تمثل القائمة كاملة.</b>' : ''}</p>
      <p class="small">مطابق <span class="stat">${an.counts.c}</span> · جزئي <span class="stat">${an.counts.p}</span> · غير مطابق <span class="stat">${an.counts.n}</span> · لا ينطبق <span class="stat">${an.counts.na}</span> · لم يُفحص <span class="stat">${an.counts.u}</span></p></section>`;
  }
  function findingsHTML(an, lim){
    if (!an) return ''; const fs = lim ? an.findings.slice(0, lim) : an.findings;
    return `<section><h2>سجل عدم المطابقة</h2><p class="small muted">مرتب بالأولوية = الخطورة × (2 لغير المطابق، 1 للجزئي)، ثم بأيام التأخر عن تاريخ الاستحقاق.</p>${fs.length ? `<div class="scroll"><table><thead><tr><th>#</th><th>البند</th><th>الفئة</th><th>الخطورة</th><th>الحالة</th><th class="n">الأولوية</th><th>الملاحظة</th><th>المسؤول</th><th>الاستحقاق</th><th class="n">التأخر (يوم)</th></tr></thead><tbody>${fs.map(x => `<tr><td class="num">${x.i + 1}</td><td>${escH(x.req)}${x.ref ? `<br><span class="small muted">${escH(x.ref)}</span>` : ''}</td><td>${escH(x.cat)}</td><td>${escH(sevL(x.sev))}</td><td>${ST_L[x.status]}</td><td class="num">${x.priority}</td><td>${escH(x.finding)}</td><td>${escH(x.owner)}</td><td>${escH(x.due)}</td><td class="num">${x.overdue || '—'}</td></tr>`).join('')}</tbody></table></div>${lim && an.findings.length > lim ? `<p class="small muted">يُعرض أول ${lim} من ${an.findings.length}؛ التصدير يتضمنها كلها.</p>` : ''}` : '<p class="muted">لا توجد بنود غير مطابقة أو جزئية حتى الآن.</p>'}</section>`;
  }
  function capaHTML(an, lim){
    if (!an || !an.capa.length) return ''; const cs = lim ? an.capa.slice(0, lim) : an.capa;
    return `<section><h2>خطة الإجراءات التصحيحية (مسودة)</h2><p class="small muted">مولّدة من الملاحظات؛ السبب الجذري متروك فارغاً لأن تحديده يحتاج تحليل المختص، والمسؤول والموعد فارغان ما لم يُدخلا. المهلة المقترحة بحسب الخطورة (حرج 15 يوماً … طفيف 120) اقتراح لا أكثر.</p><div class="scroll"><table><thead><tr><th>البند</th><th>السبب الجذري</th><th>الإجراء</th><th>المسؤول</th><th>الموعد</th><th class="n">مهلة مقترحة</th></tr></thead><tbody>${cs.map(c => `<tr><td>${escH(c.req)}</td><td>${escH(c.rootCause) || '—'}</td><td>${escH(c.action)}</td><td>${escH(c.owner) || '—'}</td><td>${escH(c.due) || '—'}</td><td class="num">${c.suggestedDays}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  function analysisHTML(){
    const cl = curList(); if (!cl) return ''; const an = analyse(cl); if (!an) return '';
    const catBars = an.byCat.filter(c => c.applicable).sort((a, b) => a.weightedRate - b.weightedRate).map(c => [c.cat, c.weightedRate, `${c.applicable} بند · ${c.nc} غير مطابق`]);
    return `${summaryHTML(an)}
      <section><h2>الامتثال حسب الفئة (موزون)</h2>${catBars.length ? bars(catBars) : '<p class="muted">لا بنود مفحوصة بعد.</p>'}</section>
      <section><h2>قضايا منهجية</h2><p class="small muted">فئة فيها بندان أو أكثر «غير مطابق» بخطورة 4 أو 5: يرجّح أن المشكلة في النظام لا في حالة منفردة.</p>${an.systemic.length ? `<ul>${an.systemic.map(s => `<li>${escH(s.cat)}: <span class="stat">${s.major}</span> ملاحظات جسيمة</li>`).join('')}</ul>` : '<p class="muted">لا توجد.</p>'}</section>
      ${findingsHTML(an, 100)}${capaHTML(an, 100)}
      <section><h2>فحوص اتساق البيانات المُعبّأة</h2>${an.checks.length ? `<ul>${an.checks.map(c => `<li><b>${escH(c.t)}</b> <span class="small muted">(${sevL(c.severity)})</span><br><span class="small muted">${escH(c.e)}</span></li>`).join('')}</ul>` : '<p class="muted">لم تظهر ملاحظات اتساق.</p>'}</section>
      ${compareHTML()}`;
  }
  function compareHTML(){
    if (ui.lists.length < 2) return '';
    const ans = ui.lists.map(l => ({ l, an: analyse(l) })), cats = [...new Set(ans.flatMap(x => x.an.byCat.map(c => c.cat)))].slice(0, 40);
    return `<section><h2>مقارنة القوائم (${ui.lists.length})</h2><p class="small muted">تصح المقارنة حين تتطابق القوائم في البنود؛ القوائم المختلفة تُقارن بحذر.</p><div class="scroll"><table><thead><tr><th>القائمة</th><th>الجهة</th><th>الفترة</th><th class="n">النسبة</th><th class="n">الموزونة</th><th>الدرجة</th><th class="n">التغطية</th><th class="n">غير مطابق</th></tr></thead><tbody>${ans.map(({ l, an }) => `<tr><td>${escH(l.name)}</td><td>${escH(l.meta && l.meta.entity)}</td><td>${escH(l.meta && l.meta.period)}</td><td class="num">${pcx(an.rate)}</td><td class="num">${pcx(an.weightedRate)}</td><td>${an.grade || '—'}</td><td class="num">${pcx(an.coverage)}</td><td class="num">${an.counts.n}</td></tr>`).join('')}</tbody></table></div>
      <div class="scroll"><table><thead><tr><th>الفئة</th>${ans.map(x => `<th class="n">${escH(x.l.name)}</th>`).join('')}</tr></thead><tbody>${cats.map(c => `<tr><td>${escH(c)}</td>${ans.map(x => { const r = x.an.byCat.find(b => b.cat === c); return `<td class="num">${r ? pcx(r.weightedRate) : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  }
  function itemHTML(it, i){
    const sel = (f, opts, v) => `<select id="audit-${f}-${i}" data-audit-i="${i}" data-audit-f="${f}">${opts.map(([k, l]) => `<option value="${k}"${String(v) === String(k) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    const inp = (f, v, ph, type) => `<label class="small">${ph}<input id="audit-${f}-${i}" data-audit-i="${i}" data-audit-f="${f}" type="${type || 'text'}" value="${escH(v)}"></label>`;
    if (ui.edit === i) return `<div class="audit-item" id="audit-item-${i}"><b>تعديل البند ${i + 1}</b>
      <label class="small">نص البند<textarea id="audit-e-req" rows="3">${escH(it.req)}</textarea></label>
      <div class="audit-g">${['ref:المرجع', 'cat:الفئة', 'evidence:الدليل المتوقع'].map(x => { const [k, l] = x.split(':'); return `<label class="small">${l}<input id="audit-e-${k}" value="${escH(it[k])}"></label>`; }).join('')}
      <label class="small">الخطورة<select id="audit-e-sev">${[1, 2, 3, 4, 5].map(v => `<option value="${v}"${+it.sev === v ? ' selected' : ''}>${sevL(v)}</option>`).join('')}</select></label>
      <label class="small">الطريقة<select id="audit-e-method">${METHODS.map(m => `<option${m === it.method ? ' selected' : ''}>${m}</option>`).join('')}</select></label></div>
      <div class="row"><button type="button" class="primary" id="audit-esave">احفظ التعديل</button><button type="button" id="audit-ecancel">إلغاء</button></div></div>`;
    return `<div class="audit-item audit-s-${it.status}" id="audit-item-${i}">
      <div><span class="num">${i + 1}.</span> ${escH(it.req)}</div>
      <div class="small muted">${it.ref ? escH(it.ref) + ' · ' : ''}${escH(it.cat)}${it.page ? ' · ص ' + escH(it.page) : ''} · الخطورة المقترحة ${escH(sevL(it.sev))} · الدليل المتوقع: ${escH(it.evidence || '—')} · ${escH(it.method)}</div>
      <div class="audit-g">
        <label class="small">الحالة${sel('status', ['u', 'c', 'p', 'n', 'na'].map(k => [k, ST_L[k]]), it.status)}</label>
        <label class="small">تعديل الخطورة${sel('risk', [['', 'كما اقتُرح']].concat([1, 2, 3, 4, 5].map(v => [v, sevL(v)])), it.risk || '')}</label>
        ${inp('note', it.note, 'ملاحظة الدليل')}${inp('finding', it.finding, 'الملاحظة')}${inp('owner', it.owner, 'المسؤول')}${inp('due', it.due, 'تاريخ الاستحقاق', 'date')}
      </div>
      <div class="row"><button type="button" id="audit-edit-${i}" data-audit-edit="${i}">عدّل البند</button><button type="button" id="audit-delitem-${i}" data-audit-del="${i}">احذف</button></div></div>`;
  }
  function progressHTML(cl){ const r = rates(cl.items), done = cl.items.length - r.cnt.u; return `<div class="meter" aria-hidden="true"><div style="width:${cl.items.length ? 100 * done / cl.items.length : 0}%"></div></div><span class="small">فُحص <span class="stat">${done}</span> من <span class="stat">${cl.items.length}</span> بنداً</span>`; }
  function filtered(cl){ return cl.items.map((it, i) => [it, i]).filter(([it]) => (!ui.fcat || it.cat === ui.fcat) && (!ui.fst || it.status === ui.fst)); }

  function view(mode){
    loadDraft();
    const cl = curList(), tplOpts = Object.keys(TPL).map(k => `<option value="${k}"${k === ui.tpl ? ' selected' : ''}>${TPL[k][0]}</option>`).join('');
    let src = '';
    if (mode === 'doc'){
      const n = (D && D.blocks) ? extractRequirements(D).length : 0;
      const tbs = ((D && D.tables) || []).map((tb, k) => [k, detectImport(tb.rows)]).filter(x => x[1]);
      src = `<button type="button" class="primary" id="audit-gen">ولّد قائمة فحص من هذا المستند</button><span class="small muted">عُثر على <span class="stat">${n}</span> عبارة إلزامية.</span>${tbs.map(([k]) => `<button type="button" id="audit-dtab-${k}" data-audit-dtab="${k}">استورد الجدول ${k + 1} كقائمة مُعبّأة</button>`).join('')}`;
    } else if (mode === 'table'){
      const map = detectCurrentTable();
      src = map ? `<button type="button" class="primary" id="audit-imp">استورد هذا الجدول كقائمة فحص مُعبّأة</button><span class="small muted">البند: «${escH(map.headers[map.text])}» · الحالة: «${escH(map.headers[map.status])}»${map.sev >= 0 ? ` · الخطورة: «${escH(map.headers[map.sev])}»` : ''}${map.cat >= 0 ? ` · القسم: «${escH(map.headers[map.cat])}»` : ''}</span>`
        : `<span class="small muted">لا يبدو الجدول الحالي قائمة فحص مُعبّأة (نحتاج عموداً لنص البند وعموداً للحالة: مطابق/غير مطابق/نعم/لا/✓/✗/0-1-2/%).</span>`;
    } else {
      src = `<button type="button" class="primary" id="audit-gencorp">ولّد قائمة من كل مستندات المجموعة</button><button type="button" id="audit-impcorp">استورد الجداول المُعبّأة في المجموعة</button>`;
    }
    const lists = ui.lists.length ? `<div class="row"><label class="small">القائمة الحالية <select id="audit-sel">${ui.lists.map((l, k) => `<option value="${k}"${k === ui.cur ? ' selected' : ''}>${escH(l.name)} (${l.items.length})</option>`).join('')}</select></label><button type="button" id="audit-dellist">احذف القائمة</button></div>` : '';
    let body = '';
    if (cl){
      const m = cl.meta || (cl.meta = {}), cats = [...new Set(cl.items.map(it => it.cat))], fl = filtered(cl), pages = Math.max(1, Math.ceil(fl.length / PER));
      if (ui.page >= pages) ui.page = pages - 1;
      const mi = (k, l) => `<label class="small">${l}<input id="audit-m-${k}" data-audit-m="${k}" value="${escH(k === 'name' ? cl.name : m[k])}"></label>`;
      body = `<div class="sheet"><h2>بيانات الفحص</h2><div class="audit-g">${mi('name', 'اسم القائمة')}${mi('auditor', 'اسم المدقق')}${mi('role', 'الصفة')}${mi('entity', 'الجهة المفحوصة')}${mi('period', 'الفترة')}</div>
        <label class="small">ملاحظات العيّنة (حجمها وطريقة اختيارها)<textarea id="audit-m-sampling" data-audit-m="sampling" rows="2">${escH(m.sampling)}</textarea></label>
        ${cl.source === 'قالب عام' ? '<p class="small muted">قالب عام كُتب كنقطة بداية؛ كيّفه مع أنظمة جهتك ولوائحها قبل الاعتماد عليه.</p>' : cl.source === 'مولّدة من مستندات' ? '<p class="small muted">بنود مستخرجة آلياً من العبارات الإلزامية؛ قد يفوتها متطلب أو تلتقط عبارة ليست متطلباً. راجعها مقابل النص الرسمي.</p>' : ''}</div>
        <div class="sheet"><h2>تعبئة القائمة</h2><div id="audit-prog">${progressHTML(cl)}</div>
        <div class="row"><label class="small">الفئة <select id="audit-fcat"><option value="">الكل</option>${cats.map(c => `<option value="${escH(c)}"${c === ui.fcat ? ' selected' : ''}>${escH(c)}</option>`).join('')}</select></label>
        <label class="small">الحالة <select id="audit-fst"><option value="">الكل</option>${['u', 'c', 'p', 'n', 'na'].map(k => `<option value="${k}"${k === ui.fst ? ' selected' : ''}>${ST_L[k]}</option>`).join('')}</select></label>
        <button type="button" id="audit-prev"${ui.page ? '' : ' disabled'}>السابق</button><span class="small">صفحة <span class="num">${ui.page + 1}</span> من <span class="num">${pages}</span> (${fl.length} بنداً)</span><button type="button" id="audit-next"${ui.page < pages - 1 ? '' : ' disabled'}>التالي</button></div>
        ${fl.slice(ui.page * PER, ui.page * PER + PER).map(([it, i]) => itemHTML(it, i)).join('') || '<p class="muted">لا بنود تطابق التصفية.</p>'}
        <details><summary>أضف بنداً مخصصاً</summary><div class="audit-g"><label class="small">نص البند<input id="audit-add-req"></label><label class="small">الفئة<input id="audit-add-cat"></label><label class="small">المرجع<input id="audit-add-ref"></label>
        <label class="small">الخطورة<select id="audit-add-sev">${[1, 2, 3, 4, 5].map(v => `<option value="${v}"${v === 3 ? ' selected' : ''}>${sevL(v)}</option>`).join('')}</select></label><label class="small">الدليل المتوقع<input id="audit-add-ev"></label>
        <label class="small">الطريقة<select id="audit-add-method">${METHODS.map(x => `<option>${x}</option>`).join('')}</select></label></div><button type="button" id="audit-add">أضف البند</button></details></div>
        <div class="sheet"><h2>الحفظ والتصدير</h2><div class="row"><button type="button" id="audit-json">احفظ القائمة (JSON)</button><button type="button" id="audit-xblank">Excel فارغة</button><button type="button" id="audit-xfill">Excel مُعبّأة مع التحليل</button><button type="button" id="audit-html">صفحة للطباعة (HTML)</button></div>
        <label class="small"><input type="checkbox" id="audit-draft"${ui.draft ? ' checked' : ''}> احفظ مسودة تلقائياً في هذا المتصفح (تبقى على هذا الجهاز فقط)</label></div>
        <div class="sheet" id="audit-an">${analysisHTML()}</div>`;
    }
    return `<style>.audit-item{border:1px solid var(--line);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:6px;border-inline-start:4px solid var(--line)}.audit-s-c{border-inline-start-color:var(--good)}.audit-s-p{border-inline-start-color:var(--warn)}.audit-s-n{border-inline-start-color:var(--crit)}.audit-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:8px}.audit-g label,.sheet>label.small{display:flex;flex-direction:column;gap:2px;min-width:0}.audit-g input,.audit-g select,.sheet textarea{max-width:100%;box-sizing:border-box}</style>
      <div class="sheet"><h2>قوائم الفحص والتدقيق</h2>
      <p class="small muted">أداة مساعدة لمختص مؤهل لتقييم سلامة الإجراءات مقابل الأنظمة واللوائح وأدلة الإجراءات. ليست حكماً مهنياً ولا شهادة مطابقة، والمتطلبات المولّدة آلياً يجب التحقق منها مقابل النص الرسمي. تعمل على هذا الجهاز دون إنترنت.</p>
      <div class="row">${src}</div>
      <div class="row"><label class="small">قالب عام <select id="audit-tpl">${tplOpts}</select></label><button type="button" id="audit-usetpl">ابدأ من القالب</button><button type="button" id="audit-new">قائمة فارغة</button><button type="button" id="audit-loadbtn">افتح قائمة محفوظة (JSON)</button><input type="file" id="audit-file" accept=".json,application/json" hidden></div>
      ${lists}</div>${body}`;
  }

  /* ---- events ---- */
  function refreshLive(){ const cl = curList(); if (!cl) return; const p = g('audit-prog'); if (p) p.innerHTML = progressHTML(cl); const a = g('audit-an'); if (a) a.innerHTML = analysisHTML(); saveDraft(); }
  async function click(t){
    const id = t.id || '';
    if (!id.startsWith('audit-')) return false;
    const cl = curList();
    if (id === 'audit-gen'){ await genFromDocs([D], 'قائمة فحص: ' + (D.name || 'مستند')); return true; }
    if (id === 'audit-gencorp'){ const docs = await corpusDocs(); if (!docs.length){ toast('لا توجد مستندات نصية في المجموعة'); return true; } await genFromDocs(docs, 'قائمة فحص من ' + docs.length + ' مستند'); return true; }
    if (id === 'audit-impcorp'){ const tbs = await corpusTables(); let k = 0; for (const tb of tbs){ const m = detectImport(tb.rows); if (m){ addList(importRows(tb.rows, m, tb.name)); k++; } await yieldUI(); } render(); toast(k ? `استُورد ${k} قائمة مُعبّأة` : 'لم يُعثر على جداول بشكل قائمة فحص'); return true; }
    if (id === 'audit-imp'){ doBusy('جارٍ استيراد الجدول…'); await yieldUI(); const rows = tableRows(), m = rows && detectImport(rows); if (m){ addList(importRows(rows, m, S.name || 'جدول')); toast('استُورد الجدول كقائمة مُعبّأة'); } render(); return true; }
    if (t.dataset.auditDtab != null){ const tb = D.tables[+t.dataset.auditDtab], m = tb && detectImport(tb.rows); if (m){ addList(importRows(tb.rows, m, (D.name || '') + ' · جدول ' + (+t.dataset.auditDtab + 1))); render(); } return true; }
    if (id === 'audit-usetpl'){ addList(template(ui.tpl)); render(); return true; }
    if (id === 'audit-new'){ addList({ id: uid(), name: 'قائمة جديدة', source: 'يدوية', items: [] }); render(); return true; }
    if (id === 'audit-loadbtn'){ const f = g('audit-file'); if (f) f.click(); return true; }
    if (id === 'audit-dellist'){ ui.lists.splice(ui.cur, 1); ui.cur = ui.lists.length - 1; ui.edit = null; saveDraft(); render(); return true; }
    if (!cl) return true;
    if (id === 'audit-prev'){ ui.page = Math.max(0, ui.page - 1); render(); return true; }
    if (id === 'audit-next'){ ui.page++; render(); return true; }
    if (t.dataset.auditEdit != null){ ui.edit = +t.dataset.auditEdit; render(); return true; }
    if (t.dataset.auditDel != null){ cl.items.splice(+t.dataset.auditDel, 1); ui.edit = null; saveDraft(); render(); return true; }
    if (id === 'audit-ecancel'){ ui.edit = null; render(); return true; }
    if (id === 'audit-esave'){ const it = cl.items[ui.edit]; if (it){ const v = k => (g('audit-e-' + k) || {}).value; const req = String(v('req') || '').trim(); if (!req){ toast('نص البند مطلوب'); return true; } Object.assign(it, { req, ref: v('ref') || '', cat: String(v('cat') || '').trim() || 'عام', evidence: v('evidence') || '', sev: +v('sev') || 3, method: v('method') || it.method }); } ui.edit = null; saveDraft(); render(); return true; }
    if (id === 'audit-add'){ const v = k => (g('audit-add-' + k) || {}).value || ''; const req = v('req').trim(); if (!req){ toast('اكتب نص البند أولاً'); return true; } cl.items.push(newItem({ req, cat: v('cat').trim() || 'بنود مخصصة', ref: v('ref'), sev: +v('sev') || 3, evidence: v('ev'), method: v('method') || 'مراجعة مستندات' })); saveDraft(); render(); toast('أُضيف البند'); return true; }
    if (id === 'audit-json'){ saveFile('mostabeen-checklist.json', JSON.stringify({ format: 'mostabeen-checklist', version: 1, checklist: cl }, null, 1), 'application/json'); return true; }
    if (id === 'audit-xblank'){ await exportXlsx(false); return true; }
    if (id === 'audit-xfill'){ await exportXlsx(true); return true; }
    if (id === 'audit-html'){ exportHtml(); return true; }
    return false;
  }
  function change(t){
    const id = t.id || ''; if (!id.startsWith('audit-')) return false;
    const cl = curList();
    if (id === 'audit-tpl'){ ui.tpl = t.value; return true; }
    if (id === 'audit-sel'){ ui.cur = +t.value; ui.page = 0; ui.fcat = ''; ui.fst = ''; ui.edit = null; saveDraft(); render(); return true; }
    if (id === 'audit-file'){ const f = t.files && t.files[0]; t.value = ''; if (!f) return true;
      f.text().then(txt => { let o; try { o = JSON.parse(txt); } catch (e) { toast('الملف ليس JSON صالحاً'); return; }
        const arr = Array.isArray(o) ? o : o && o.checklist ? [o.checklist] : o && Array.isArray(o.lists) ? o.lists : [o];
        const ok = arr.filter(validList); if (!ok.length){ toast('الملف لا يحتوي قائمة فحص'); return; }
        ok.forEach(l => addList({ id: uid(), name: String(l.name || 'قائمة محفوظة'), source: String(l.source || 'ملف محفوظ'), meta: l.meta && typeof l.meta === 'object' ? { auditor: String(l.meta.auditor || ''), role: String(l.meta.role || ''), entity: String(l.meta.entity || ''), period: String(l.meta.period || ''), sampling: String(l.meta.sampling || '') } : null,
          items: l.items.filter(x => x && typeof x === 'object').map(x => ({ req: String(x.req || ''), ref: String(x.ref || ''), cat: String(x.cat || 'عام'), sev: Math.max(1, Math.min(5, +x.sev || 3)), evidence: String(x.evidence || ''), method: String(x.method || 'مراجعة مستندات'), page: x.page || null, status: ST_L[x.status] ? x.status : 'u', note: String(x.note || ''), finding: String(x.finding || ''), owner: String(x.owner || ''), due: String(x.due || ''), risk: x.risk ? Math.max(1, Math.min(5, +x.risk)) : null })) }));
        render(); toast('فُتحت القائمة'); });
      return true; }
    if (id === 'audit-draft'){ ui.draft = t.checked; if (ui.draft) saveDraft(); else { try { localStorage.removeItem(DKEY); } catch (e) {} } return true; }
    if (!cl) return true;
    if (id === 'audit-fcat'){ ui.fcat = t.value; ui.page = 0; render(); return true; }
    if (id === 'audit-fst'){ ui.fst = t.value; ui.page = 0; render(); return true; }
    if (t.dataset.auditM){ const k = t.dataset.auditM; if (k === 'name') cl.name = t.value.trim() || cl.name; else cl.meta[k] = t.value; refreshLive(); return true; }
    if (t.dataset.auditI != null && t.dataset.auditF){ const it = cl.items[+t.dataset.auditI]; if (!it) return true; const f = t.dataset.auditF;
      if (f === 'risk') it.risk = t.value ? +t.value : null; else if (f === 'status'){ it.status = t.value; const box = g('audit-item-' + t.dataset.auditI); if (box) box.className = 'audit-item audit-s-' + t.value; } else it[f] = t.value;
      refreshLive(); return true; }
    return id.startsWith('audit-e-') || id.startsWith('audit-add-');
  }
  function report(){ const cl = curList(); if (!cl) return ''; const an = analyse(cl);
    return `<section><h2>قائمة الفحص: ${escH(cl.name)}</h2><p class="small muted">أداة مساعدة للمختص؛ ليست حكماً مهنياً ولا شهادة مطابقة.</p>${summaryHTML(an).replace(/<\/?section>/g, '')}${an.systemic.length ? `<p>قضايا منهجية في: ${an.systemic.map(s => escH(s.cat)).join('، ')}</p>` : ''}${findingsHTML(an, 30).replace(/<\/?section>/g, '')}</section>`; }

  const common = { click, change, report };
  if (typeof addModule === 'function'){
    addModule(Object.assign({ id: 'audit', label: 'قائمة فحص', mode: 'doc', after: 'dins', render: () => view('doc') }, common));
    addModule(Object.assign({ id: 'audit-t', label: 'قوائم الفحص', mode: 'table', after: 'data', render: () => view('table') }, common, { report: undefined }));
    addModule(Object.assign({ id: 'audit-c', label: 'قوائم الفحص', mode: 'corpus', render: () => view('corpus') }, common, { report: undefined }));
  }
  // report() is attached to the doc entry only for doc mode; table-mode report via a separate light hook
  if (typeof addModule === 'function') addModule({ id: 'audit-rt', mode: 'table', report });
  if (typeof MB !== 'undefined' && MB.api){
    MB.api.audit = {
      current(){ const cl = curList(); if (!cl) return null; const an = analyse(cl); return { name: cl.name, items: cl.items, rate: an.rate, weightedRate: an.weightedRate, grade: an.grade, findings: an.findings }; },
      analyse, extractRequirements, parseStatus, detectImport, template
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { nrm, extractRequirements, isRequirement, severityOf, evidenceOf, methodOf, parseStatus, parseSeverity, parseDate, detectImport, importRows, rates, gradeOf, analyse, template, TPL };
})();
