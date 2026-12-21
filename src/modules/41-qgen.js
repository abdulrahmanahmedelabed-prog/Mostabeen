// توليد استبانة: turns the current document, or every document of a corpus, into one or several draft questionnaires.
// Entirely rule-based and offline: it finds headings, obligation / prohibition / right / goal / responsibility statements,
// service mentions and key sentences, rewrites them into single-idea items with fixed templates, weights them, lints them,
// and hands the result to the questionnaire builder (MB.api.collect) or downloads it. The wording is a draft for expert review.
(function(){
  /* ================= pure engine (exported for tests) ================= */
  const DIA = '[\\u064B-\\u0652\\u0640]*';
  const ar = w => w.split('').map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(DIA);      // diacritic-tolerant word
  const alt = ws => '(?:' + ws.map(ar).join('|') + ')';
  const NORM = s => String(s == null ? '' : s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const TOK = s => NORM(s).match(/[\p{L}\p{N}]+/gu) || [];
  const STOP = new Set(('في من على الى إلى عن مع او أو ثم ان أن إن هذه هذا ذلك تلك التي الذي الذين كل جميع بعد قبل عند حتى لا ما لم لن قد كما بين اي أي هو هي هم كان كانت يكون تكون ضمن خلال حول دون له لها لهم به بها فيه فيها منه منها عليه عليها وفي ومن وعلى ولا وان بان بأن لكل '
    + 'the a an of to in on for and or is are be by with as at from that this these those it its was were will shall must should may can not no all any each').split(' ').map(NORM));
  const stem = w => { const n = NORM(w); return /[؀-ۿ]/.test(n) ? n.replace(/^(وال|بال|كال|فال|لل|ال)(?=.{3,})/, '').replace(/(ات|ون|ين|ها|هم|ه)$/, m => n.length > 5 ? '' : m) : n.replace(/(ing|ed|es|s)$/, m => n.length > 4 ? '' : m); };
  const isStop = w => { const n = NORM(w); return n.length < 3 || STOP.has(n) || STOP.has(n.replace(/^[وف]/, '')); };
  const keyTokens = s => TOK(s).filter(w => !isStop(w)).map(stem);
  const jaccard = (a, b) => { const A = new Set(keyTokens(a)), B = new Set(keyTokens(b)); if (!A.size && !B.size) return 1; let i = 0; A.forEach(x => { if (B.has(x)) i++; }); return i / (A.size + B.size - i); };
  const words = s => (String(s).match(/\S+/g) || []).length;
  const isArabic = s => { const t = String(s); const a = (t.match(/[؀-ۿ]/g) || []).length, l = (t.match(/[A-Za-z]/g) || []).length; return a >= l; };
  const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/^[\s\-–•*·▪◦\d().:]+(?=\S)/, m => /^\s*\d+[.)\-–]\s|^[\s\-–•*·▪◦]+/.test(m) ? '' : m).trim();
  const trimEnd = s => String(s).replace(/\s*\([^)]*\)\s*/g, ' ').replace(/[\s.،,؛;:!؟?]+$/, '').replace(/\s+/g, ' ').trim();

  const RISK = new RegExp('(?:' + ['أمن', 'امن', 'الأمن', 'الامن', 'أمني', 'سلامة', 'السلامة', 'مالي', 'مالية', 'المالية', 'غرامة', 'غرامات', 'عقوبة', 'عقوبات', 'سري', 'سرية', 'السرية', 'جزاء', 'مخالفة'].map(ar).join('|') + ')|\\b(?:security|safety|financial|fine|fines|penalty|penalties|confidential|legal|sanction)\\b', 'i');
  const SUBJ_EMP = /^(?:ال)?(?:موظف|موظفة|موظفون|موظفين|موظفو|عامل|عاملون|منسوب|منسوبو|منسوبي)/;
  const SUBJ_CUS = /^(?:ال)?(?:عميل|عملاء|مستفيد|مستفيدون|مستفيدين|مراجع|مراجعون|متعامل|متعاملون)/;

  // Arabic rules: each returns {kind, np, subj} for the clause after the trigger.
  const AR_RULES = [
    { kind: 'prohibit', rx: new RegExp('(?:^|\\s)(?:' + alt(['يمنع', 'يحظر']) + '|' + ar('لا') + '\\s+' + alt(['يجوز', 'يحق', 'يسمح']) + ')\\s+(.+)') },
    { kind: 'oblige', rx: new RegExp('(?:^|\\s)' + alt(['يلتزم', 'تلتزم', 'نلتزم', 'يتعهد', 'تتعهد']) + '\\s+(.+)'), via: 'b' },
    { kind: 'oblige', rx: new RegExp('(?:^|\\s)' + alt(['يجب', 'ينبغي', 'يتعين', 'يلزم']) + '\\s+(.+)') },
    { kind: 'oblige', rx: new RegExp('(?:^|\\s)(' + ar('على') + '\\s+(?:\\S+\\s+){1,3}?)' + ar('أن') + '\\s+(.+)'), on: true },
    { kind: 'right', rx: new RegExp('(?:^|\\s)' + alt(['يحق', 'يجوز', 'يمكن', 'يُمكن', 'يحقّ']) + '\\s+(.+)') },
    { kind: 'goal', rx: new RegExp('(?:^|\\s)(' + alt(['تهدف', 'يهدف', 'تسعى', 'يسعى']) + ')\\s+(.*?)\\s*' + ar('إلى') + '\\s+(.+)'), goal: true },
    { kind: 'resp', rx: new RegExp('(?:^|\\s)(?:' + alt(['مسؤول', 'مسؤولة', 'مسئول', 'مسئولة', 'المسؤول', 'المسؤولة']) + ')\\s+' + ar('عن') + '\\s+(.+)') }
  ];
  const EN_RULES = [
    { kind: 'prohibit', rx: /\b(?:must not|shall not|may not|should not|is prohibited from|are prohibited from|is not permitted to|are not permitted to)\s+(.+)/i },
    { kind: 'resp', rx: /\b(?:is|are) responsible for\s+(.+)/i },
    { kind: 'oblige', rx: /\b(?:must|shall|should|is required to|are required to)\s+(.+)/i },
    { kind: 'right', rx: /\b(?:is entitled to|are entitled to|has the right to|have the right to|may request)\s+(.+)/i },
    { kind: 'goal', rx: /\b(?:aims to|is intended to|seeks to|aim to)\s+(.+)/i }
  ];

  // Normalises a noun phrase: drops a parenthesis and trailing punctuation, keeps it under ~22 words at a clause boundary.
  function shortNP(np){
    np = trimEnd(np);
    if (words(np) <= 22) return np;
    const cut = np.split(/[،,؛;]\s*/); let out = '';
    for (const c of cut) { const nx = out ? out + '، ' + c : c; if (words(nx) > 22 && out) break; out = nx; if (words(out) >= 8) break; }
    return words(out) <= 22 ? out : out.split(/\s+/).slice(0, 20).join(' ');
  }
  // "أن يتصل الموظف بـ" -> "أن أتصل بـ" (first person), only for an employee subject.
  function firstPerson(np){
    return np.replace(new RegExp('^(' + ar('أن') + '|' + ar('ألا') + '|' + ar('ألّا') + ')\\s+[يت](\\S+)\\s+(?:ال)?(?:موظف|موظفة|موظفون|موظفين|منسوب)\\S*\\s*'), (m, a, v) => a + ' أ' + v + ' ')
      .replace(/^([يت])(\S+)\s+(?:ال)?(?:موظف|موظفة)\s+/, (m, a, v) => 'أ' + v + ' ').trim();
  }

  // One sentence -> construct or null.
  function classify(text){
    const t = clean(text); if (words(t) < 4) return null;
    const AR = isArabic(t);
    for (const r of (AR ? AR_RULES : EN_RULES)) {
      const m = t.match(r.rx); if (!m) continue;
      let np, subj = '';
      if (r.goal) { subj = trimEnd(m[2] || ''); np = m[3]; }
      else if (r.on) { subj = m[1].replace(new RegExp('^' + ar('على') + '\\s+'), '').trim(); np = 'أن ' + m[2]; }
      else if (r.via === 'b') {
        const ws = m[1].split(/\s+/), i = ws.findIndex((w, k) => k < 5 && /^ب\S{3,}/.test(w));
        if (i < 0) { np = m[1]; } else { subj = ws.slice(0, i).join(' '); np = ws[i].slice(1) + ' ' + ws.slice(i + 1).join(' '); }
      } else {
        np = m[1];
        if (AR) { const s = np.match(new RegExp('^(?:(?:' + ar('على') + '|ل)\\s*(\\S+)\\s+)')); if (s && /^(?:على|ل)/.test(NORM(np))) { subj = s[1]; np = np.slice(s[0].length); }
          const s2 = np.match(/^ل(ل?\S+)\s+/); if (s2) { subj = s2[1]; np = np.slice(s2[0].length); } }
      }
      np = shortNP(np); if (words(np) < 2) continue;
      if (!AR) np = np.replace(/^(?:to\s+)/i, '');
      const out = { kind: r.kind, np, subj: trimEnd(subj), lang: AR ? 'ar' : 'en', text: t };
      if (AR && r.kind === 'right') out.raw = shortNP(m[0].trim());
      return out;
    }
    return null;
  }
  const SERVICE_AR = new RegExp('(' + alt(['خدمة', 'خدمات', 'منصة', 'بوابة', 'تطبيق', 'الخدمة', 'المنصة', 'البوابة', 'التطبيق']) + ')\\s+((?:[^\\s،.؛:]+\\s*){1,3})');
  const SERVICE_EN = /\b((?:[A-Za-z-]+\s+){0,2}(?:service|portal|app|platform|helpdesk|hotline|system))\b/i;
  const SVC_CUT = /^(?:و|او|عبر|في|من|الي|على|علي|عن|مع|لدي|خلال|ضمن|بواسطه|حيث|التي|الذي)$/;
  function services(text){
    const out = [], t = String(text), AR = isArabic(t);
    if (AR) { const rx = new RegExp(SERVICE_AR.source, 'g'); let m; while ((m = rx.exec(t))) {
      // Stop at a preposition or a word joined by «و»; skip «خدمة متميزة» (head noun + indefinite feminine adjective), which names no service.
      const ws = []; for (const w of m[2].split(/\s+/).filter(Boolean)) { if (SVC_CUT.test(NORM(w)) || (ws.length && /^و/.test(w) && !/^و[اي]/.test(NORM(w).slice(0, 2)) && w.length > 3)) break; if (!isStop(w) || /^ال/.test(w)) ws.push(w); if (ws.length === 3) break; }
      const name = trimEnd(m[1] + ' ' + ws.join(' '));
      rx.lastIndex = m.index + m[0].indexOf(m[1]) + m[1].length;      // a later service named inside the consumed words is still found
      if (words(name) >= 2 && !(ws.length && !/^ال/.test(ws[0]) && /[ةه]$/.test(NORM(ws[0])) && !/^ال/.test(m[1]))) out.push(name); } }
    else { const rx = new RegExp(SERVICE_EN.source, 'gi'); let m; while ((m = rx.exec(t))) { const name = m[1].replace(/^(?:the|a|an|our|this|of|to|and)\s+/i, '').trim(); if (words(name) >= 2) out.push(name); } }
    return out;
  }

  // Document object -> {name, lang, sections:[{title,level,words,share,kw,cent,sents:[]}], constructs:[...], keywords}
  function extract(doc){
    const name = (doc && doc.name) || 'مستند', blocks = (doc && Array.isArray(doc.blocks)) ? doc.blocks : [];
    const secs = []; let cur = { title: '', level: 0, sents: [], words: 0, where: '' };
    let all = '';
    blocks.forEach((b, i) => {
      const text = String(b && b.text || '').trim(); if (!text) return;
      if (b.t === 'h') { if (cur.sents.length || cur.title) secs.push(cur); cur = { title: clean(text), level: b.level || 1, sents: [], words: 0, where: b.page ? 'ص ' + b.page : 'فقرة ' + (i + 1) }; return; }
      text.split(/(?<=[.!?؟…؛;])\s+|\n+/).forEach(s => { s = clean(s); if (words(s) >= 3) { cur.sents.push({ text: s, where: b.page ? 'ص ' + b.page : 'فقرة ' + (i + 1) }); cur.words += words(s); all += ' ' + s; } });
    });
    if (cur.sents.length || cur.title) secs.push(cur);
    const lang = isArabic(all || blocks.map(b => b && b.text).join(' ')) ? 'ar' : 'en';
    const freq = new Map(); TOK(all).forEach(w => { if (isStop(w)) return; const k = stem(w); freq.set(k, (freq.get(k) || 0) + 1); });
    const top = [...freq].sort((a, b) => b[1] - a[1]).slice(0, 30), topW = new Map(top), topSum = top.reduce((a, x) => a + x[1], 0) || 1;
    const total = secs.reduce((a, s) => a + s.words, 0) || 1;
    secs.forEach((s, i) => {
      s.i = i; if (!s.title) s.title = lang === 'ar' ? (i === 0 ? 'مقدمة المستند' : 'قسم ' + (i + 1)) : (i === 0 ? 'Introduction' : 'Section ' + (i + 1));
      const f = new Map(); s.sents.forEach(x => keyTokens(x.text).forEach(k => f.set(k, (f.get(k) || 0) + 1)));
      s.kw = [...f].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0]);
      s.share = s.words / total;
      s.kwShare = [...f].reduce((a, [k, n]) => a + (topW.has(k) ? n : 0), 0) / topSum;
      s.cent = 0.6 * s.share + 0.4 * Math.min(1, s.kwShare);
    });
    const maxC = Math.max(1e-9, ...secs.map(s => s.cent));
    secs.forEach(s => { s.imp = Math.max(1, Math.min(5, 1 + Math.round(4 * s.cent / maxC))); });
    const constructs = [];
    secs.forEach(s => {
      s.sents.forEach(x => {
        const c = classify(x.text);
        const sc = keyTokens(x.text).reduce((a, k) => a + (topW.get(k) || 0), 0) / Math.sqrt(words(x.text));
        if (c) constructs.push(Object.assign(c, { sec: s.i, section: s.title, excerpt: x.text, where: x.where, file: name, score: sc }));
        else if (words(x.text) >= 6 && words(x.text) <= 22) constructs.push({ kind: 'key', np: trimEnd(x.text), lang, sec: s.i, section: s.title, excerpt: x.text, where: x.where, file: name, score: sc });
        services(x.text).forEach(n => constructs.push({ kind: 'service', np: n, lang, sec: s.i, section: s.title, excerpt: x.text, where: x.where, file: name, score: sc }));
      });
      if (s.sents.length) constructs.push({ kind: 'section', np: s.title, lang, sec: s.i, section: s.title, excerpt: s.sents[0].text, where: s.where || (s.sents[0] && s.sents[0].where), file: name, score: 1e3 * s.cent });
    });
    return { name, lang, sections: secs, constructs, keywords: top.map(x => x[0]) };
  }

  // Weight rules: importance follows section centrality (+1 for binding statements); severity follows the statement type and risk words.
  function weights(c, sec){
    let imp = sec ? sec.imp : 3; if (c.kind === 'oblige' || c.kind === 'prohibit') imp = Math.min(5, imp + 1);
    const base = { prohibit: 4, oblige: 3, resp: 3, right: 2, goal: 2, service: 2, section: 2, key: 1 }[c.kind] || 2;
    const sev = Math.min(5, base + (RISK.test(c.excerpt || c.np) ? 1 : 0) + (c.kind === 'prohibit' && RISK.test(c.excerpt || c.np) ? 0 : 0));
    return { importance: imp, severity: sev };
  }

  const AUD = {
    emp: { ar: 'الموظفون', gen: 'الموظفين', en: 'Employees' },
    exp: { ar: 'المختصون والمراجعون', gen: 'المختصين والمراجعين', en: 'Specialists and reviewers' },
    cus: { ar: 'العملاء والمستفيدون', gen: 'العملاء والمستفيدين', en: 'Customers and beneficiaries' }
  };
  const bJoin = np => /^(?:أن|ان|ألا|الا)\s/.test(np) ? 'ب' + np : 'ب' + np;            // "ألتزم ب" + "استخدام…" / "بأن…"
  // Feminine subject: هذه…, or a head noun ending in taa marbuta (NORM folds ة to ه): السياسة، الإدارة، الجهة …
  const fem = w => { const h = NORM(w).split(' ')[0] || ''; return /^(?:ت|هذه)/.test(h) || /^(?:ال)?\S{2,}ه$/.test(h); };

  // Construct + audience -> {text, family} or null when the construct does not fit that audience.
  function phrase(c, aud){
    const np = c.np;
    if (c.lang === 'en') {
      const vp = np.replace(/^(?:to\s+)/i, '');
      switch (c.kind) {
        case 'oblige': return aud === 'cus' ? null : aud === 'emp' ? { text: 'I ' + vp + '.', family: 'freq' } : { text: 'Staff in the unit ' + vp + ' in practice.', family: 'freq' };
        case 'prohibit': return aud === 'cus' ? null : { text: (aud === 'emp' ? 'I follow the restriction that staff do not ' : 'The unit enforces the restriction that staff do not ') + vp + '.', family: aud === 'emp' ? 'freq' : 'agree' };
        case 'right': return { text: (aud === 'emp' ? 'I am able to ' : aud === 'exp' ? 'Staff in the unit are able to ' : 'I was able to ') + vp + '.', family: 'agree' };
        case 'goal': return { text: 'The document helps to ' + vp + '.', family: 'agree' };
        case 'resp': return aud === 'cus' ? null : { text: 'Responsibility for ' + vp + ' is clearly assigned.', family: 'agree' };
        case 'service': return { text: aud === 'cus' ? 'I received the ' + np + ' clearly.' : aud === 'emp' ? 'The ' + np + ' supports my work.' : 'The ' + np + ' is delivered as the document describes.', family: aud === 'cus' ? 'satisfy' : 'agree' };
        case 'section': return { text: aud === 'emp' ? 'The requirements of "' + np + '" are clear to me.' : aud === 'exp' ? 'The requirements of "' + np + '" are applied in the unit.' : 'I received information about "' + np + '" clearly.', family: 'agree' };
        case 'key': return aud === 'cus' ? null : { text: (aud === 'emp' ? 'I am aware that: ' : 'The unit applies the following: ') + np + '.', family: 'agree' };
      }
      return null;
    }
    const ns = NORM(c.subj || '').replace(/^لل/, 'ال').replace(/^ل(?=[^ل])/, ''), empSubj = !ns || SUBJ_EMP.test(ns), cusSubj = !!ns && SUBJ_CUS.test(ns);
    switch (c.kind) {
      case 'oblige': {
        if (aud === 'cus') return cusSubj ? { text: 'أعرف ما عليّ ' + bJoin(np).replace(/^ب/, 'من ') + '.', family: 'agree' } : null;
        const an = /^(?:أن|ان)\s/.test(np);
        if (aud === 'emp') return empSubj ? { text: an ? 'أحرص على ' + firstPerson(np) + '.' : 'ألتزم ' + bJoin(np) + '.', family: 'freq' } : { text: 'تحرص ' + (c.subj || 'الجهة') + ' على ' + (an ? np : np) + '.', family: 'agree' };
        return { text: an ? 'يحرص العاملون في الإدارة على ' + np + '.' : 'يُطبَّق في الإدارة الالتزام ' + bJoin(np) + '.', family: 'freq' };
      }
      case 'prohibit':
        if (aud === 'cus') return null;
        return aud === 'emp' ? { text: 'أتجنّب ' + firstPerson(np) + '.', family: 'freq' } : { text: 'يُتجنَّب في الإدارة ' + np + '.', family: 'freq' };
      case 'right':
        if (aud === 'cus') return cusSubj ? { text: 'تمكّنت من ' + np + '.', family: 'agree' } : null;
        // A right of someone other than the employee (صاحب البيانات، المستفيد) is not rephrased in the first person.
        if (!empSubj && c.raw) return aud === 'emp' ? { text: 'أعرف أنه ' + c.raw + '.', family: 'agree' } : { text: 'يُراعى في الإدارة أنه ' + c.raw + '.', family: 'agree' };
        return aud === 'emp' ? { text: 'أتمكّن من ' + firstPerson(np) + '.', family: 'agree' } : { text: 'يُمكَّن العاملون في الإدارة من ' + np + '.', family: 'agree' };
      case 'goal': { const s = c.subj || 'هذه الوثيقة'; return { text: (fem(s) ? 'تسهم ' : 'يسهم ') + s + ' في ' + np + '.', family: 'agree' }; }
      case 'resp': return aud === 'cus' ? null : { text: 'المسؤولية عن ' + np + ' محددة بوضوح.', family: 'agree' };
      case 'service': return { text: aud === 'cus' ? 'حصلت على ' + np + ' بوضوح.' : aud === 'emp' ? 'تيسّر ' + np + ' أداء عملي.' : 'تُقدَّم ' + np + ' في الإدارة على النحو الموصوف في المستند.', family: 'agree' };
      case 'section': return { text: aud === 'emp' ? 'متطلبات «' + np + '» واضحة لي.' : aud === 'exp' ? 'تُطبَّق متطلبات «' + np + '» في الإدارة.' : 'حصلت على المعلومات المتعلقة بـ«' + np + '» بوضوح.', family: 'agree' };
      case 'key': return aud === 'cus' ? null : { text: (aud === 'emp' ? 'أنا على علم بما يلي: ' : 'يُطبَّق في الإدارة ما يلي: ') + np + '.', family: 'agree' };
    }
    return null;
  }

  /* ---- lints ---- */
  const NEG_AR = new RegExp('(?:^|\\s)(?:' + alt(['لا', 'لم', 'لن', 'ليس', 'غير', 'عدم', 'ألا', 'ألّا', 'دون']) + ')(?=\\s|$)', 'g');
  const NEG_EN = /\b(?:not|no|never|don't|doesn't|without|nor)\b/gi;
  const LEAD = /(?:بالتأكيد|بلا شك|ألا توافق|أليس|الممتاز|الرائع|obviously|clearly the best|don't you|wouldn't you)/i;
  function lintItem(q){
    const out = [], t = String(q.text || ''), AR = isArabic(t);
    if (words(t) > 25) out.push({ id: 'long', t: 'البند أطول من 25 كلمة', fix: true });
    const neg = (t.match(AR ? NEG_AR : NEG_EN) || []).length;
    if (neg >= 2) out.push({ id: 'neg2', t: 'نفي مزدوج: يصعب على المجيب أن يعبّر عن موافقته', fix: false });
    else if (neg === 1) out.push({ id: 'neg', t: 'صيغة منفية: يُفضَّل صياغة إثبات', fix: false });
    const body = t.replace(/^(?:أنا على علم بما يلي|يُطبَّق في الإدارة ما يلي|I am aware that|The unit applies the following):\s*/, '');
    if (AR ? /\s(?:و|أو)(?:ي|ت|أ|ن)?[ء-ي]{3,}\s[ء-ي]/.test(' ' + body) && /(?:\s|^)(?:و|أو)\s?(?:ال|ي|ت)/.test(body) && /\sو(?:ال|ي|ت)\S{2,}|\sأو\s/.test(body) : /\b(?:and|or)\b/i.test(body)) out.push({ id: 'double', t: 'قد يجمع فكرتين (واو أو «أو»): قسّمه إن كان كذلك', fix: false });
    if (LEAD.test(t)) out.push({ id: 'lead', t: 'صياغة موجِّهة', fix: false });
    return out;
  }
  function fixLong(t){
    if (words(t) <= 25) return t;
    const end = /[.؟?]$/.test(t) ? t.slice(-1) : '.';
    const parts = t.replace(/[.؟?]$/, '').split(/[،,؛;]\s*/); let out = parts[0];
    for (let i = 1; i < parts.length && words(out + '، ' + parts[i]) <= 25; i++) out += '، ' + parts[i];
    if (words(out) > 25) out = out.split(/\s+/).slice(0, 25).join(' ');
    return trimEnd(out) + end;
  }
  // Lints a whole questionnaire; with fix=true applies the safe fixes (shorten long items, drop near-duplicates).
  function lint(def, fix){
    const items = def.questions.filter(q => q.type === 'likert'), list = [], fixed = [];
    if (fix) items.forEach(q => { if (words(q.text) > 25) { const n = fixLong(q.text); if (n !== q.text) { fixed.push({ id: q.id, t: 'قُصّر البند عند حدّ جملة', before: q.text }); q.text = n; } } });
    const drop = new Set();
    for (let i = 0; i < items.length; i++) for (let j = 0; j < i; j++) if (!drop.has(items[j].id) && jaccard(items[i].text, items[j].text) >= 0.6) {
      if (fix) { drop.add(items[i].id); fixed.push({ id: items[i].id, t: 'حُذف لأنه شبه مطابق لبند سابق', before: items[i].text }); }
      else list.push({ id: items[i].id, t: 'شبه مطابق لبند سابق', fix: true });
      break;
    }
    if (drop.size) def.questions = def.questions.filter(q => !drop.has(q.id));
    def.questions.forEach(q => { if (q.type === 'likert' || q.type === 'nps') lintItem(q).forEach(l => list.push(Object.assign({ id: q.id }, l, { code: l.id }))); });
    return { list: list.map(l => ({ id: l.id, code: l.code || 'dup', t: l.t, fix: l.fix })), fixed };
  }

  /* ---- questionnaire assembly ---- */
  const LEN = { short: 10, standard: 20, comprehensive: 40 };
  function dedupe(items, th){ const out = []; items.forEach(it => { if (!out.some(o => jaccard(o.text, it.text) >= th)) out.push(it); }); return out; }
  // ex: one or more extract() results; opts: {audience, length, title}
  function build(exs, opts){
    exs = [].concat(exs).filter(Boolean); opts = opts || {};
    const aud = opts.audience || 'emp', target = LEN[opts.length] || +opts.length || 20;
    const lang = exs.length && exs.every(e => e.lang === 'en') ? 'en' : 'ar';
    let cands = [];
    exs.forEach((e, ei) => e.constructs.forEach(c => {
      const p = phrase(c, aud); if (!p) return;
      const w = weights(c, e.sections[c.sec]);
      const prio = { oblige: 5, prohibit: 5, resp: 4, right: 4, goal: 3, service: 3, section: 2, key: 1 }[c.kind] || 1;
      cands.push({ text: p.text, family: p.family, kind: c.kind, ei, sec: c.sec, section: (exs.length > 1 ? e.name + ' — ' : '') + c.section, order: ei * 1e4 + c.sec,
        rank: prio * 10 + w.importance * 2 + w.severity + Math.min(2, c.score || 0) / 10, importance: w.importance, severity: w.severity,
        source: { file: c.file, excerpt: String(c.excerpt).slice(0, 300) + (String(c.excerpt).length > 300 ? '…' : ''), where: c.where } });
    }));
    cands.sort((a, b) => b.rank - a.rank);
    cands = dedupe(cands, 0.6);
    // Balanced selection: round-robin over sections ordered by centrality, best candidate first in each.
    const bySec = new Map(); cands.forEach(c => { const k = c.order; if (!bySec.has(k)) bySec.set(k, []); bySec.get(k).push(c); });
    const keys = [...bySec.keys()].sort((a, b) => bySec.get(b)[0].rank - bySec.get(a)[0].rank), chosen = [];
    for (let round = 0; chosen.length < target && keys.some(k => bySec.get(k).length > round); round++) keys.forEach(k => { const c = bySec.get(k)[round]; if (c && chosen.length < target) chosen.push(c); });
    chosen.sort((a, b) => a.order - b.order || b.rank - a.rank);
    let n = 0; const id = () => 'qg' + (++n);
    const AR = lang === 'ar', docT = exs.map(e => e.name).join('، ');
    const qs = [{ id: id(), type: 'consent', text: AR ? 'أوافق على المشاركة في هذه الاستبانة، وأعلم أن المشاركة طوعية وأن الإجابات تُحلَّل مجمّعة.' : 'I agree to take part. Participation is voluntary and answers are analysed in aggregate.', required: true, section: AR ? 'الموافقة' : 'Consent' }];
    const demo = AR ? (aud === 'cus'
      ? [['عدد مرات تعاملك مع الجهة خلال آخر 12 شهراً', ['مرة واحدة', '2–5 مرات', 'أكثر من 5 مرات']], ['قناة التعامل الأكثر استخداماً', ['الحضور الشخصي', 'الموقع أو التطبيق', 'الهاتف', 'أخرى']]]
      : [['الدور الوظيفي', ['موظف', 'مشرف', 'مدير', 'أخرى']], ['الإدارة أو القسم', ['الإدارة 1', 'الإدارة 2', 'الإدارة 3', 'أخرى']], ['مدة الخدمة', ['أقل من سنة', '1–3 سنوات', '4–7 سنوات', 'أكثر من 7 سنوات']]])
      : (aud === 'cus' ? [['How often did you deal with us in the last 12 months?', ['Once', '2–5 times', 'More than 5 times']], ['Main channel', ['In person', 'Website or app', 'Phone', 'Other']]]
        : [['Role', ['Employee', 'Supervisor', 'Manager', 'Other']], ['Department', ['Department 1', 'Department 2', 'Department 3', 'Other']], ['Tenure', ['Under 1 year', '1–3 years', '4–7 years', 'Over 7 years']]]);
    const demoSec = AR ? 'بيانات عامة' : 'About you';
    demo.forEach(([t, o]) => qs.push({ id: id(), type: 'single', text: t, options: o, required: false, section: demoSec }));
    chosen.forEach(c => qs.push({ id: id(), type: 'likert', text: c.text, family: c.family, required: true, section: c.section, importance: c.importance, severity: c.severity, source: c.source, kind: c.kind }));
    const genSec = AR ? 'تقييم عام' : 'Overall';
    if (aud === 'cus') qs.push({ id: id(), type: 'nps', text: AR ? 'ما مدى احتمال أن توصي بالتعامل مع الجهة لغيرك؟' : 'How likely are you to recommend us to others?', required: true, section: genSec });
    else qs.push({ id: id(), type: 'likert', family: 'satisfy', text: AR ? 'رضاي العام عن تطبيق ما ورد في ' + (exs.length > 1 ? 'هذه المستندات' : 'المستند') : 'My overall satisfaction with how the document is applied', required: true, section: genSec });
    qs.push({ id: id(), type: 'long', text: AR ? 'ما أبرز نقاط القوة في تطبيق ما ورد في المستند؟' : 'What are the main strengths in how this is applied?', required: false, section: genSec });
    qs.push({ id: id(), type: 'long', text: AR ? 'ما مقترحاتك للتحسين؟' : 'What would you suggest improving?', required: false, section: genSec });
    const audL = AUD[aud][AR ? 'gen' : 'en'];      // Arabic: genitive after «استبانة»
    const def = { title: opts.title || (AR ? 'استبانة ' + audL + ' حول ' + docT : audL + ' questionnaire: ' + docT),
      intro: AR ? 'تهدف هذه الاستبانة إلى معرفة آرائكم في تطبيق ما ورد في «' + docT + '». تستغرق نحو ' + Math.max(3, Math.round(chosen.length / 3)) + ' دقائق، والإجابات تُحلَّل مجمّعة.'
        : 'This questionnaire asks about how "' + docT + '" is applied. It takes about ' + Math.max(3, Math.round(chosen.length / 3)) + ' minutes; answers are analysed in aggregate.', questions: qs };
    const res = lint(def, true);
    return { def, audience: aud, lang, target, got: def.questions.filter(q => q.type === 'likert' && q.kind).length, fixed: res.fixed, lints: res.list };
  }
  // Several questionnaires. split: 'one' | 'audience' | 'doc' | 'section'
  function generate(docs, opts){
    opts = opts || {}; const exs = [].concat(docs).filter(d => d && Array.isArray(d.blocks)).map(extract);
    const auds = (opts.audiences && opts.audiences.length ? opts.audiences : ['emp']).filter(a => AUD[a]);
    const split = opts.split || 'one', out = [];
    const groups = split === 'doc' && exs.length > 1 ? exs.map(e => [e]) : split === 'section' ? clusters(exs) : [exs];
    groups.forEach(g => (split === 'one' ? auds.slice(0, 1) : auds).forEach(a => out.push(build(g, Object.assign({}, opts, { audience: a, title: g.title })))));
    return out;
  }
  // Section clusters: consecutive sections under each top-level heading of each document (falls back to the whole set).
  function clusters(exs){
    const out = [];
    exs.forEach(e => {
      const lv = Math.min(...e.sections.filter(s => s.level).map(s => s.level), 99); let g = null;
      e.sections.forEach(s => { if (!g || s.level === lv) { g = { e, secs: new Set(), title: s.title }; out.push(g); } g.secs.add(s.i); });
    });
    const real = out.filter(g => e2(g).constructs.length);
    function e2(g){ return Object.assign({}, g.e, { name: g.e.name + ' — ' + g.title, constructs: g.e.constructs.filter(c => g.secs.has(c.sec)) }); }
    if (real.length < 2) return [exs];
    return real.map(g => { const x = [e2(g)]; x.title = undefined; return x; });
  }
  // Contract-clean SurveyDef (drops internal fields).
  function toSurveyDef(def){
    return { title: def.title, intro: def.intro, questions: def.questions.map(q => { const o = { id: q.id, type: q.type, text: q.text, required: !!q.required };
      ['family', 'options', 'section', 'importance', 'severity'].forEach(k => { if (q[k] != null) o[k] = Array.isArray(q[k]) ? q[k].slice() : q[k]; });
      if (q.source) o.source = { file: q.source.file, excerpt: q.source.excerpt }; return o; }) };
  }
  function validDef(def){
    const T = ['consent', 'likert', 'single', 'multi', 'nps', 'number', 'short', 'long'], F = ['agree', 'satisfy', 'freq', 'quality'], errs = [];
    if (!def || typeof def.title !== 'string' || !Array.isArray(def.questions)) return ['بنية غير صحيحة'];
    const ids = new Set();
    def.questions.forEach((q, i) => {
      if (!q.id || ids.has(q.id)) errs.push(i + ': id'); ids.add(q.id);
      if (!T.includes(q.type)) errs.push(i + ': type'); if (typeof q.text !== 'string' || !q.text.trim()) errs.push(i + ': text');
      if (typeof q.required !== 'boolean') errs.push(i + ': required');
      if (q.type === 'likert' && !F.includes(q.family)) errs.push(i + ': family');
      if ((q.type === 'single' || q.type === 'multi') && !(Array.isArray(q.options) && q.options.length >= 2)) errs.push(i + ': options');
      ['importance', 'severity'].forEach(k => { if (q[k] != null && !(Number.isInteger(q[k]) && q[k] >= 1 && q[k] <= 5)) errs.push(i + ': ' + k); });
    });
    return errs;
  }
  const FAM_L = { agree: ['غير موافق بشدة', 'غير موافق', 'محايد', 'موافق', 'موافق بشدة'], satisfy: ['غير راضٍ إطلاقاً', 'غير راضٍ', 'محايد', 'راضٍ', 'راضٍ جداً'], freq: ['أبداً', 'نادراً', 'أحياناً', 'غالباً', 'دائماً'], quality: ['ضعيف', 'مقبول', 'جيد', 'جيد جداً', 'ممتاز'] };
  const FAM_EN = { agree: ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'], satisfy: ['Very dissatisfied', 'Dissatisfied', 'Neutral', 'Satisfied', 'Very satisfied'], freq: ['Never', 'Rarely', 'Sometimes', 'Often', 'Always'], quality: ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'] };
  const optsOf = (q, AR) => q.type === 'likert' ? (AR ? FAM_L : FAM_EN)[q.family || 'agree'] : q.type === 'nps' ? '0 1 2 3 4 5 6 7 8 9 10'.split(' ') : q.type === 'consent' ? [AR ? 'أوافق' : 'I agree'] : (q.options || []);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function printHTML(def){
    const AR = isArabic(def.title + ' ' + def.questions.map(q => q.text).join(' ')); let sec = null, n = 0, body = '';
    def.questions.forEach(q => {
      if (q.section && q.section !== sec) { sec = q.section; body += '<h2>' + escH(sec) + '</h2>'; }
      n++; body += '<div class="q"><div class="t">' + n + '. ' + escH(q.text) + (q.required ? ' *' : '') + '</div>';
      if (q.type === 'long' || q.type === 'short' || q.type === 'number') body += '<div class="line"></div>' + (q.type === 'long' ? '<div class="line"></div><div class="line"></div>' : '');
      else body += '<div class="o">' + optsOf(q, AR).map(o => '<span>☐ ' + escH(o) + '</span>').join('') + '</div>';
      body += '</div>';
    });
    return '<!doctype html><html lang="' + (AR ? 'ar' : 'en') + '" dir="' + (AR ? 'rtl' : 'ltr') + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escH(def.title) + '</title><style>body{font-family:Tahoma,Arial,sans-serif;max-width:800px;margin:24px auto;padding:0 16px;color:#111;background:#fff;line-height:1.6}h1{font-size:1.4em}h2{font-size:1.1em;border-bottom:1px solid #999;margin-top:1.4em}.q{margin:.8em 0;break-inside:avoid}.t{font-weight:bold}.o{display:flex;flex-wrap:wrap;gap:.4em 1.2em;margin-top:.3em}.line{border-bottom:1px dotted #555;height:1.6em}.intro{color:#333}@media print{body{margin:0}}</style></head><body><h1>' + escH(def.title) + '</h1><p class="intro">' + escH(def.intro || '') + '</p>' + body + '<p style="font-size:.8em;color:#555">' + (AR ? 'مسودة وُلّدت آلياً من نص المستند بقواعد ثابتة، وتحتاج مراجعة مختص قبل الاستخدام.' : 'Draft generated by fixed rules from the document text; needs expert review before use.') + '</p></body></html>';
  }
  function scrub(s){ return String(s).replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[بريد]').replace(/(?:\+?\d[\d\s-]{6,}\d)/g, '[رقم]').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[عنوان]'); }

  /* ================= UI ================= */
  const st = { qs: [], cur: 0, aud: { emp: true, exp: false, cus: false }, len: 'standard', split: 'one', open: {}, ai: null, aiBusy: false, props: null, srcKey: '', note: '' };
  let aiProbe = null;
  function corpusDocs(){
    let items = null; try { const c = MB.api.corpus && (MB.api.corpus.current ? MB.api.corpus.current() : null); items = Array.isArray(c) ? c : c && c.items; } catch (e) { items = null; }
    return (items || []).map(it => it && (it.doc || (Array.isArray(it.blocks) ? it : null))).filter(d => d && Array.isArray(d.blocks));
  }
  const docsNow = mode => mode === 'corpus' ? corpusDocs() : (typeof D !== 'undefined' && D ? [D] : []);
  function audList(){ return Object.keys(st.aud).filter(k => st.aud[k]); }
  function run(mode){
    const docs = docsNow(mode); if (!docs.length) { toast('لا توجد مستندات نصية لتوليد استبانة منها'); return; }
    const big = docs.reduce((a, d) => a + d.blocks.length, 0) > 3000;
    if (big) busy('جارٍ توليد الاستبانة من ' + docs.length + ' مستند…');
    setTimeout(() => {
      try {
        const auds = audList(); if (!auds.length) st.aud.emp = true;
        st.qs = generate(docs, { audiences: audList(), length: st.len, split: st.split === 'one' && audList().length > 1 ? 'audience' : st.split });
        st.cur = 0; st.props = null; st.open = {};
        st.note = st.qs.length > 1 ? 'وُلّدت ' + st.qs.length + ' استبانات.' : '';
      } catch (e) { console.error(e); toast('تعذّر توليد الاستبانة من هذا النص'); }
      if (big) { const b = document.getElementById('banner'); if (b) b.hidden = true; }
      render();
    }, big ? 30 : 0);
  }
  const Q = () => st.qs[st.cur];
  const sel = (id, v, opts) => '<select id="' + id + '">' + opts.map(([k, l]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>';
  const LV = ['', '1 طفيف', '2 منخفض', '3 متوسط', '4 مرتفع', '5 حرج'], IM = ['', '1 ضعيف جداً', '2 ضعيف', '3 متوسط', '4 قوي', '5 قوي جداً'];
  const KIND = { oblige: 'التزام', prohibit: 'منع', right: 'حق', goal: 'هدف', resp: 'مسؤولية', service: 'خدمة', section: 'قسم', key: 'جملة رئيسية' };
  function view(mode){
    if (!aiProbe && typeof window !== 'undefined' && window.claude && window.claude.use) { aiProbe = Promise.resolve().then(() => window.claude.use('sample')).then(s => { st.ai = s || null; if (s) render(); }).catch(() => { st.ai = null; }); }
    const docs = docsNow(mode), P = 'qgen' + (mode === 'corpus' ? 'c' : '');
    let h = '<div class="sheet"><h2>توليد استبانة من ' + (mode === 'corpus' ? 'المستندات' : 'المستند') + '</h2>'
      + '<p class="muted small">يستخرج العناوين وعبارات الالتزام والمنع والحقوق والأهداف والخدمات، ويحوّلها إلى بنود بقوالب ثابتة دون إنترنت. الصياغة آلية وتحتاج مراجعة مختص، والبنود لا تعكس إلا ما ورد في النص.</p>';
    if (!docs.length) return h + '<p class="muted">' + (mode === 'corpus' ? 'لا توجد في المجموعة مستندات نصية (Word أو PDF أو نص).' : 'لا يوجد مستند مفتوح.') + '</p></div>';
    h += '<div class="row" style="flex-wrap:wrap;gap:.6em;align-items:center">'
      + '<span>الفئة:</span>' + Object.keys(AUD).map(k => '<label class="check"><input type="checkbox" id="' + P + '-aud-' + k + '" data-qgen-aud="' + k + '"' + (st.aud[k] ? ' checked' : '') + '> ' + AUD[k].ar + '</label>').join('')
      + '<label>الطول ' + sel(P + '-len', st.len, [['short', 'قصيرة (10)'], ['standard', 'قياسية (20)'], ['comprehensive', 'شاملة (40)']]) + '</label>'
      + '<label>التقسيم ' + sel(P + '-split', st.split, [['one', 'استبانة لكل فئة'], ['section', 'استبانة لكل مجموعة أقسام'], ...(mode === 'corpus' ? [['doc', 'استبانة لكل مستند']] : [])]) + '</label>'
      + '<button id="' + P + '-run" data-qgen-run="' + mode + '">ولّد</button></div>'
      + '<p class="muted small">' + esc(String(docs.length)) + ' مستند. البنود مجمّعة حسب القسم الذي جاءت منه، ويُحذف ما تشابه بنسبة 60% فأكثر في الكلمات.</p>';
    if (!st.qs.length) return h + '</div>';
    if (st.note) h += '<p class="small">' + esc(st.note) + '</p>';
    if (st.qs.length > 1) h += '<div class="row" style="flex-wrap:wrap;gap:.4em">' + st.qs.map((q, i) => '<button id="' + P + '-pick-' + i + '" data-qgen-pick="' + i + '"' + (i === st.cur ? ' class="pill" aria-pressed="true"' : '') + '>' + esc(q.def.title.slice(0, 60)) + '</button>').join('') + '</div>';
    const g = Q(), def = g.def, lints = lint(def, false).list;
    if (g.got < g.target) h += '<p class="small"><span class="pill warn">تنبيه</span> وُلّد <span class="stat">' + g.got + '</span> بنداً من أصل <span class="stat">' + g.target + '</span> مطلوبة، لأن النص لا يحتوي عبارات كافية مختلفة.</p>';
    h += '<p><label>العنوان <input id="' + P + '-title" data-qgen-title="1" value="' + esc(def.title) + '" style="width:100%"></label></p>'
      + '<p><label>المقدمة <textarea id="' + P + '-intro" data-qgen-intro="1" rows="2" style="width:100%">' + esc(def.intro) + '</textarea></label></p>';
    h += '<div class="row" style="flex-wrap:wrap;gap:.4em"><button id="' + P + '-open" data-qgen-act="open">افتح في منشئ الاستبانة</button><button id="' + P + '-json" data-qgen-act="json">تنزيل JSON</button><button id="' + P + '-html" data-qgen-act="html">تنزيل HTML للطباعة</button><button id="' + P + '-docx" data-qgen-act="docx">تنزيل Word</button>'
      + (st.ai ? '<button id="' + P + '-ai" data-qgen-act="ai"' + (st.aiBusy ? ' disabled' : '') + '>' + (st.aiBusy ? 'جارٍ الطلب…' : 'اقتراح تحسينات بالذكاء الاصطناعي (اختياري)') + '</button>' : '') + '</div>';
    if (st.ai) h += '<p class="muted small">الذكاء الاصطناعي اختياري: يُرسل نص البنود فقط بعد حذف البريد والأرقام، ولا يُطبَّق أي تغيير إلا بقبولك.</p>';
    if (st.props) h += '<div class="paper"><b>اقتراحات</b>' + (st.props.length ? st.props.map((p, i) => '<div class="brow" style="display:block;margin:.4em 0"><div class="small muted">' + esc(p.before) + '</div><div>' + esc(p.text) + '</div>' + (p.reason ? '<div class="small muted">' + esc(p.reason) + '</div>' : '') + '<button id="' + P + '-acc-' + i + '" data-qgen-acc="' + i + '">قبول</button> <button id="' + P + '-rej-' + i + '" data-qgen-rej="' + i + '">رفض</button></div>').join('') : '<p class="muted">لا اقتراحات.</p>') + '</div>';
    if (g.fixed.length) h += '<details><summary>إصلاحات تلقائية آمنة (' + g.fixed.length + ')</summary><ul>' + g.fixed.map(x => '<li>' + esc(x.t) + ': <span class="muted">' + esc(x.before) + '</span></li>').join('') + '</ul></details>';
    h += '<p class="small">فحص الجودة: ' + (lints.length ? '<span class="stat">' + lints.length + '</span> ' + (lints.length === 1 ? 'ملاحظة تحتاج' : lints.length === 2 ? 'ملاحظتان تحتاجان' : lints.length <= 10 ? 'ملاحظات تحتاج' : 'ملاحظة تحتاج') + ' قرارك' : 'لا ملاحظات') + '. البنود الأطول من 25 كلمة تُقصّر والمتشابهة تُحذف تلقائياً عند التوليد.</p>';
    const byId = {}; lints.forEach(l => (byId[l.id] = byId[l.id] || []).push(l));
    let sec = null, n = 0;
    def.questions.forEach((q, i) => {
      if (q.section !== sec) { if (sec !== null) h += '</div>'; sec = q.section; h += '<h3>' + esc(sec || '') + '</h3><div>'; }
      n++;
      h += '<div class="paper" style="margin:.4em 0;padding:.5em"><div class="row" style="gap:.4em;align-items:flex-start;flex-wrap:wrap"><span class="num">' + n + '</span>'
        + '<textarea id="' + P + '-t-' + q.id + '" data-qgen-text="' + esc(q.id) + '" rows="2" style="flex:1 1 220px;min-width:0" aria-label="نص البند ' + n + '">' + esc(q.text) + '</textarea>'
        + '<button id="' + P + '-up-' + q.id + '" data-qgen-up="' + esc(q.id) + '" title="أعلى" aria-label="أعلى"' + (i === 0 ? ' disabled' : '') + '>▲</button>'
        + '<button id="' + P + '-dn-' + q.id + '" data-qgen-dn="' + esc(q.id) + '" title="أسفل" aria-label="أسفل"' + (i === def.questions.length - 1 ? ' disabled' : '') + '>▼</button>'
        + '<button id="' + P + '-del-' + q.id + '" data-qgen-del="' + esc(q.id) + '" title="حذف" aria-label="حذف">حذف</button></div>';
      h += '<div class="small muted">' + ({ consent: 'موافقة', likert: 'ليكرت: ' + (FAM_L[q.family] || FAM_L.agree).join(' / '), single: 'اختيار واحد', nps: 'توصية 0–10', long: 'سؤال مفتوح' }[q.type] || q.type) + (q.kind ? ' · ' + KIND[q.kind] : '') + '</div>';
      if (q.type === 'likert') h += '<div class="row small" style="gap:.6em;flex-wrap:wrap">' + sel(P + '-fam-' + q.id, q.family, [['agree', 'الموافقة'], ['freq', 'التكرار'], ['satisfy', 'الرضا'], ['quality', 'الجودة']]).replace('<select', '<select data-qgen-fam="' + esc(q.id) + '" aria-label="المقياس"')
        + (q.importance ? '<label>الأهمية ' + sel(P + '-imp-' + q.id, String(q.importance), [1, 2, 3, 4, 5].map(k => [String(k), IM[k]])).replace('<select', '<select data-qgen-imp="' + esc(q.id) + '"') + '</label><label>الخطورة ' + sel(P + '-sev-' + q.id, String(q.severity), [1, 2, 3, 4, 5].map(k => [String(k), LV[k]])).replace('<select', '<select data-qgen-sev="' + esc(q.id) + '"') + '</label>' : '') + '</div>';
      if (q.type === 'single') h += '<label class="small">الخيارات (افصل بـ ؛) <input id="' + P + '-o-' + q.id + '" data-qgen-opts="' + esc(q.id) + '" value="' + esc((q.options || []).join('؛ ')) + '" style="width:100%"></label>';
      (byId[q.id] || []).forEach(l => { h += '<div class="small"><span class="pill warn">فحص</span> ' + esc(l.t) + '</div>'; });
      if (q.source) h += '<details' + (st.open[q.id] ? ' open' : '') + '><summary class="small">المصدر</summary><div class="small"><b>' + esc(q.source.file) + '</b>' + (q.source.where ? ' · ' + esc(q.source.where) : '') + '<br>«' + esc(q.source.excerpt) + '»</div></details>';
      h += '</div>';
    });
    if (sec !== null) h += '</div>';
    return h + '<p class="muted small">الأهمية مقترحة من مركزية القسم (حصته من النص ووزن كلماته المفتاحية)، والخطورة أعلى لعبارات المنع وكلمات الأمن والسلامة والمال والعقوبات والسرية. كلاهما قابل للتعديل.</p></div>';
  }
  function find(id){ const d = Q() && Q().def; return d ? d.questions.findIndex(q => q.id === id) : -1; }
  async function act(a){
    const g = Q(); if (!g) return;
    const def = toSurveyDef(g.def), safe = (def.title || 'استبانة').replace(/[\\/:*?"<>|]+/g, '').slice(0, 60);
    if (a === 'open') {
      if (!(MB.api.collect && MB.api.collect.setSurvey && MB.api.collect.open)) { toast('منشئ الاستبانة غير متاح في هذه النسخة. نزّل ملف JSON وافتحه فيه لاحقاً.'); return; }
      try { MB.api.collect.setSurvey(def); MB.api.collect.open(); } catch (e) { console.error(e); toast('تعذّر فتح منشئ الاستبانة'); }
    } else if (a === 'json') saveFile(safe + '.json', JSON.stringify(Object.assign({ format: 'mostabeen-questionnaire' }, def), null, 2), 'application/json');
    else if (a === 'html') saveFile(safe + '.html', printHTML(def), 'text/html');
    else if (a === 'docx') {
      try {
        await MB.lib('docx'); const X = window.docx, AR = g.lang === 'ar', P = (t, o) => new X.Paragraph(Object.assign({ bidirectional: AR, children: [new X.TextRun({ text: t, rightToLeft: AR, bold: o && o.bold, size: o && o.size })] }, o && o.heading ? { heading: o.heading } : {}));
        const ch = [P(def.title, { bold: true, size: 32 }), P(def.intro || '')]; let sec = null, n = 0;
        def.questions.forEach(q => { if (q.section !== sec) { sec = q.section; ch.push(P(sec || '', { bold: true, size: 26 })); } n++; ch.push(P(n + '. ' + q.text + (q.required ? ' *' : ''), { bold: true }));
          if (q.type === 'long') ch.push(P('…………………………………………………………')); else ch.push(P(optsOf(q, AR).map(o => '☐ ' + o).join('    '))); });
        ch.push(P(AR ? 'مسودة وُلّدت آلياً وتحتاج مراجعة مختص.' : 'Automatically generated draft; needs expert review.'));
        const blob = await X.Packer.toBlob(new X.Document({ sections: [{ children: ch }] }));
        saveFile(safe + '.docx', blob, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      } catch (e) { console.error(e); toast('تعذّر إنشاء ملف Word'); }
    } else if (a === 'ai' && st.ai && !st.aiBusy) {
      const items = g.def.questions.filter(q => q.type === 'likert').map(q => ({ id: q.id, text: scrub(q.text) }));
      st.aiBusy = true; render();
      try {
        const prompt = 'You review Arabic questionnaire items written by rules from a policy document. For each item that is unclear, double-barrelled, negative, leading or ungrammatical, propose one improved item in Modern Standard Arabic that keeps exactly the same single idea and adds no new facts. Return JSON only: {"changes":[{"id":"…","text":"…","reason":"short Arabic reason"}]}. Items:\n' + JSON.stringify(items);
        const r = await st.ai.json(prompt), ch = (r && Array.isArray(r.changes) ? r.changes : []).filter(c => c && typeof c.text === 'string' && find(String(c.id)) >= 0).slice(0, 60);
        st.props = ch.map(c => ({ id: String(c.id), text: c.text.slice(0, 300), reason: String(c.reason || '').slice(0, 200), before: g.def.questions[find(String(c.id))].text }));
      } catch (e) { toast('تعذّر الحصول على اقتراحات'); }
      st.aiBusy = false; render();
    }
  }
  function click(t){
    const d = t.dataset; if (!Object.keys(d).some(k => k.startsWith('qgen'))) return false;
    if (d.qgenRun) { run(d.qgenRun); return true; }
    if (d.qgenPick) { st.cur = +d.qgenPick; st.props = null; render(); return true; }
    if (d.qgenAct) { act(d.qgenAct); return true; }
    const g = Q(); if (!g) return true; const qs = g.def.questions;
    if (d.qgenDel) { const i = find(d.qgenDel); if (i >= 0) qs.splice(i, 1); render(); return true; }
    if (d.qgenUp || d.qgenDn) { const i = find(d.qgenUp || d.qgenDn), j = d.qgenUp ? i - 1 : i + 1; if (i >= 0 && j >= 0 && j < qs.length) { const x = qs[i]; qs[i] = qs[j]; qs[j] = x; if (qs[i].section !== qs[j].section && d.qgenUp) x.section = qs[i].section; else if (qs[i].section !== qs[j].section) x.section = qs[j].section; } render(); return true; }
    if (d.qgenAcc || d.qgenRej) { const i = +(d.qgenAcc || d.qgenRej), p = st.props && st.props[i]; if (p && d.qgenAcc) { const k = find(p.id); if (k >= 0) qs[k].text = p.text; } if (st.props) st.props.splice(i, 1); render(); return true; }
    return true;
  }
  function change(t){
    const d = t.dataset || {}, id = t.id || '';
    if (/^qgenc?-len$/.test(id)) { st.len = t.value; return true; }
    if (/^qgenc?-split$/.test(id)) { st.split = t.value; return true; }
    if (d.qgenAud) { st.aud[d.qgenAud] = t.checked; return true; }
    const g = Q(); if (!g || !Object.keys(d).some(k => k.startsWith('qgen'))) return false;
    if (d.qgenTitle) { g.def.title = t.value.slice(0, 200); return true; }
    if (d.qgenIntro) { g.def.intro = t.value.slice(0, 2000); return true; }
    const i = find(d.qgenText || d.qgenFam || d.qgenImp || d.qgenSev || d.qgenOpts); if (i < 0) return true; const q = g.def.questions[i];
    if (d.qgenText) { const v = t.value.replace(/\s+/g, ' ').trim(); if (v) q.text = v.slice(0, 500); render(); }
    else if (d.qgenFam) q.family = t.value;
    else if (d.qgenImp) q.importance = +t.value;
    else if (d.qgenSev) q.severity = +t.value;
    else if (d.qgenOpts) { const o = t.value.split(/[؛;]/).map(s => s.trim()).filter(Boolean).slice(0, 50); if (o.length >= 2) q.options = o; else toast('أدخل خيارين على الأقل'); render(); }
    return true;
  }
  if (typeof addModule === 'function') {
    addModule({ id: 'qgen', label: 'توليد استبانة', mode: 'doc', after: 'dins', render: () => view('doc'), click, change,
      onAnalyzeDoc(){ st.qs = []; st.props = null; st.note = ''; } });
    addModule({ id: 'qgenc', label: 'توليد استبانة', mode: 'corpus', render: () => view('corpus'), click, change });
  }
  if (typeof MB !== 'undefined') MB.api.qgen = { extract, generate, build, lint, toSurveyDef, printHTML };
  if (typeof module !== 'undefined' && module.exports) module.exports = { extract, classify, phrase, weights, build, generate, lint, lintItem, jaccard, dedupe, toSurveyDef, validDef, printHTML, fixLong, firstPerson, services };
})();
