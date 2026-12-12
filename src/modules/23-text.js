// النصوص / المواضيع والنبرة: rule-based theme coding with an editable codebook, and lexicon sentiment with negation.
// No model and no network: every decision is a keyword or lexicon hit that the UI can show.
// The pure part (normalisation, matching, scoring, tabulation) is exported for tests/text.test.js.
(function(){
  /* ---------- normalisation and tokens ---------- */
  // Same idea as the core AR_NORM: no diacritics or tatweel, one alef, ى→ي, ة→ه, lower case; a letter stretched three or more times counts once.
  const norm = s => String(s == null ? '' : s).replace(/[ً-ْٰـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase().replace(/([\p{L}])\1{2,}/gu, '$1');   // «حلوووو» → «حلو», «soooo» → «so»
  const tokens = s => norm(s).replace(/n['’]t\b/g, ' not').match(/[\p{L}\p{M}]+/gu) || [];
  const isAr = t => /[؀-ۿ]/.test(t);
  const AR_ART = /^(وال|فال|بال|كال|لل|ال)(?=.{2,})/;
  // Forms a token may stand for once the article and one-letter proclitics (و ف ب ل ك) are removed. The token itself comes first.
  function cands(t){
    if (!isAr(t)) return [t];
    const out = [t], add = x => { if (x.length >= 2 && !out.includes(x)) out.push(x); };
    add(t.replace(AR_ART, ''));
    if (/^[وف]/.test(t) && t.length >= 4) { const u = t.slice(1); add(u); add(u.replace(AR_ART, '')); if (/^[بلك]/.test(u) && u.length >= 4) add(u.slice(1)); }
    if (/^[بلك]/.test(t) && t.length >= 4) add(t.slice(1));
    return out;
  }
  const AR_SUF = ['ها', 'هم', 'هن', 'كم', 'نا', 'ات', 'ين', 'ون', 'ان', 'وا', 'يه', 'ه', 'ي', 'ا', 'ك', 'ت'], EN_SUF = ['s', 'es', 'd', 'ed', 'ly', 'ing'];

  /* ---------- theme codebook ---------- */
  // Keywords are stems: a token matches when it equals the keyword or starts with it and adds at most four letters
  // (راتب ← راتبي، train ← training). "=word" forces a whole-word match; several words form a phrase.
  const DEFAULT_CODEBOOK = [
    { name: 'الرواتب والمزايا', kw: 'راتب، رواتب، أجر، أجور، مكافأة، مكافآت، حوافز، حافز، بدل، بدلات، علاوة، تعويض، مزايا، تأمين، معاش، فلوس، مرتب، مرتبات، قبض، مستحقات، تأمين طبي، زيادة سنوية، salary, salaries, =pay, paid, payment, wage, wages, bonus, compensation, benefits, allowance, pension, insurance' },
    { name: 'القيادة والإدارة', kw: 'مدير، مدراء، إدارة، قيادة، قائد، رئيس، مشرف، إشراف، قرار، قرارات، مسؤول، مسئول، مسؤولين، المسؤولين، الإدارة العليا، أولويات، manager, management, leadership, leader, boss, supervisor, director, executive, decision, priorities' },
    { name: 'التواصل', kw: 'تواصل، تغذية راجعة، إبلاغ، شفافية، وضوح، توضيح، اجتماع، اجتماعات، استماع، تعميم، تعاميم، إيميل، بريد، رسائل، ردود، مكالمة، تجاهل، communication, communicate, feedback, transparency, meeting, inform, listen, update' },
    { name: 'ضغط العمل', kw: 'ضغط، عبء، أعباء، إرهاق، إجهاد، ساعات العمل، دوام، عمل إضافي، توازن، إجازة، إجازات، مناوبة، مناوبات، شفت، ضغط شغل، شغل كثير، شغل كتير، workload, overtime, overworked, burnout, stress, pressure, deadline, working hours, balance, vacation' },
    { name: 'التدريب والتطوير', kw: 'تدريب، دورة، دورات، تطوير، تطور، تعلم، تأهيل، ترقية، ترقيات، مسار، مهارات، كورس، كورسات، ورشة، ورش، تعليم، خبرة، training, course, courses, development, career, promotion, learning, skills, mentoring, growth' },
    { name: 'بيئة العمل', kw: 'بيئة، زملاء، زميل، فريق، تعاون، متعاون، ثقافة، مكتب، مكاتب، مرافق، =جو، أجواء، مرونة، عن بعد، شلة، تكييف، مكيف، مواقف، كافتيريا، استراحة، environment, culture, colleague, coworker, team, office, workplace, atmosphere, remote, hybrid' },
    { name: 'الأدوات والتقنية', kw: 'أدوات، أداة، تقنية، نظام، أنظمة، برنامج، برامج، تطبيق، موقع، حاسوب، كمبيوتر، جهاز، أجهزة، شبكة، إنترنت، تحديث، سيستم، أبلكيشن، ابليكيشن، لابتوب، لاب توب، يهنج، يعلق، =نت، واي فاي، tool, software, system, =app, apps, application, website, computer, laptop, equipment, network, internet, technology, =tech, =bug, bugs, crash' },
    { name: 'خدمة العملاء', kw: 'خدمة، عملاء، عميل، زبون، زبائن، دعم، استقبال، استجابة، شكوى، شكاوى، مساعدة، تعامل، كول سنتر، مركز الاتصال، الكاشير، ممثل، service, support, customer, agent, staff, representative, helpdesk, response, complaint' },
    { name: 'السعر', kw: 'سعر، أسعار، تكلفة، تكاليف، رسوم، غالي، رخيص، قيمة، خصم، عروض، فاتورة، فواتير، غلاء، غلا، مكلف، ببلاش، price, pricing, cost, =fee, fees, expensive, cheap, affordable, discount, value, billing, invoice' },
    { name: 'الجودة', kw: 'جودة، نوعية، إتقان، دقة، أخطاء، خطأ، عيب، عيوب، معيار، معايير، مضروب، مغشوش، تقليد، أصلي، خربان، تالف، quality, accurate, accuracy, defect, reliable, reliability, standard, durable' },
    { name: 'السرعة', kw: 'سرعة، سريع، بطيء، بطئ، تأخير، تأخر، متأخر، انتظار، موعد، مواعيد، توصيل، طابور، يطول، طولوا، استنيت، speed, fast, slow, quick, delay, =late, wait, waiting, delivery' },
    { name: 'سهولة الاستخدام', kw: 'سهولة، سهل، صعب، صعوبة، معقد، تعقيد، بسيط، واجهة، استخدام، تصميم، خطوات، ملخبط، لخبطة، مفهوم، واضحة، easy, ease, simple, intuitive, usability, interface, navigation, confusing, complicated, design, usable' }
  ].map(t => ({ name: t.name, kw: t.kw.split(/[،,]/).map(s => s.trim()).filter(Boolean) }));
  const cloneCb = cb => cb.map(t => ({ name: t.name, kw: t.kw.slice() }));
  const splitKw = s => [...new Set(String(s).split(/[،,\n]/).map(x => x.trim().slice(0, 60)).filter(Boolean))].slice(0, 300);

  function kwWord(w, exact){
    const ar = isAr(w), tm = ar && w.length >= 4 && w.endsWith('ه');
    return { w, base: tm ? w.slice(0, -1) : w, tm, exact: exact || w.length < (ar ? 3 : 4) };
  }
  // A keyword ending in ة also matches its construct and plural forms (خدمة ← خدمتهم، خدمات) but not other words sharing its first letters.
  const wordMatch = (c, k) => c === k.w || (!k.exact && c.length - k.w.length <= 4 && (c.startsWith(k.w) || (k.tm && (c.startsWith(k.base + 'ت') || c.startsWith(k.base + 'ات')))));
  // Index of keywords by the first two letters of their first word, so a long document is not scanned keyword by keyword.
  function compile(cb){
    const idx = new Map();
    cb.forEach((t, ti) => t.kw.forEach(raw => {
      const exact = /^=/.test(raw.trim()), ws = tokens(raw).map(w => w.replace(/^ال(?=.{2,})/, '')).map(w => kwWord(w, exact));
      if (!ws.length) return;
      const k = ws[0].base.slice(0, 2); if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push({ theme: ti, words: ws, raw: raw.replace(/^=/, '').trim() });
    }));
    return { idx, n: cb.length };
  }
  // Themes of one text: [{theme, kw}] with one entry per theme (the first keyword that matched).
  function codeText(text, comp){
    const C = tokens(text).map(cands), hit = new Map();
    for (let i = 0; i < C.length; i++) for (const c of C[i]) {
      const list = comp.idx.get(c.slice(0, 2)); if (!list) continue;
      for (const k of list) {
        if (hit.has(k.theme) || !wordMatch(c, k.words[0]) || i + k.words.length > C.length) continue;
        let ok = true;
        for (let j = 1; j < k.words.length && ok; j++) ok = C[i + j].some(x => wordMatch(x, k.words[j]));
        if (ok) hit.set(k.theme, k.raw);
      }
    }
    return [...hit].sort((a, b) => a[0] - b[0]).map(([theme, kw]) => ({ theme, kw }));
  }
  // Accepts {themes:[{name, keywords|kw:[…]|"a, b"}]} or a bare array. Returns {themes} or {error}.
  function parseCodebook(str){
    let j; try { j = JSON.parse(str); } catch (e) { return { error: 'النص ليس JSON صالحاً.' }; }
    const arr = Array.isArray(j) ? j : j && Array.isArray(j.themes) ? j.themes : null;
    if (!arr) return { error: 'لم نجد قائمة مواضيع: المتوقع {"themes":[{"name":"…","keywords":["…"]}]}.' };
    const themes = [];
    for (const t of arr.slice(0, 60)) {
      if (!t || typeof t.name !== 'string' || !t.name.trim()) continue;
      const k = t.keywords != null ? t.keywords : t.kw, kw = splitKw(Array.isArray(k) ? k.filter(x => typeof x === 'string').join('\n') : typeof k === 'string' ? k : '');
      themes.push({ name: t.name.trim().slice(0, 80), kw });
    }
    return themes.length ? { themes } : { error: 'لا يوجد موضوع له اسم في هذا الملف.' };
  }
  const codebookJSON = cb => JSON.stringify({ format: 'mostabeen-codebook', version: 1, themes: cb.map(t => ({ name: t.name, keywords: t.kw })) }, null, 2);

  /* ---------- sentiment lexicons ---------- */
  // Weights: strong ±2, plain ±1, soft ±0.5 (quality nouns such as "وضوح" that are praise only when nothing contradicts them).
  // A text is "mixed" when both sides weigh at least 1 and the weaker side is at least half the stronger.
  const AR_LEX = {
    2: 'ممتاز رائع مذهل خرافي أروع أفضل أحسن أجمل أحلى مبهر متميز مميز استثنائي عظيم يجنن بيجنن تحفة فخم أسطوري روعة إبداع مبدع احترافي هايل مثالي رهيب جبار يهبل بيهبل يخبل خيالي قمه جنان عظمه باهر مدهش ساحر فاخر مبدعين اسطوره فنان',
    1: 'جيد جميل حلو زين كويس منيح مليح طيب تمام مناسب سريع سهل مريح نظيف مفيد واضح مرن متعاون محترم لطيف ودود مهذب راضي راض رضا سعيد سعادة مبسوط مرتاح شكرا أشكر نشكر شكر مشكور عافية أحب نحب حبيت عجبني أعجبني يعجبني إعجاب أنصح ننصح أوصي موثوق أمان دقيق منظم ناجح أقدر نقدر داعم متطور حديث سلس سلاسة بسيط مبسط عادل منصف كريم سخي إيجابي فعال كفء مهتم ملتزم أمين صادق شفاف مبتكر محفز مشجع ممتع متعة لذيذ طازج رخيص معقول يستاهل يستحق متوفر متاح إنجاز موفق فخور فخر استفدت نافع قيم ثري تواكب متجاوب مرحب بشوش خلوق ذوق راقي أنيق هادئ ممتن امتنان محظوظ كفو تسلم يسلمو جامد عسل أحدث أسرع أسهل ارتحت استمتعت متفهم صبور منيحه ظريف حباب حبوب مزبوط مضبوط مظبوط نضيف مرتب مريحه مشكورين متشكر مرسي ميرسي يسلموا تسلموا تسلمون يعطيكم محترمين شاطر شطار نشيط ذكي مضمون مستاهل بيستاهل تستاهلون فرحان مبسوطين مستمتع رايق روقان حبيته بحب بحبه عاجبني عجبتني عجبنا يعجبنا ممتازين موفقين مرضي متعاونين خدوم سريعين حلوين زينين كويسين اوكي برافو واو',
    0.5: 'وضوح مرونة تعاون احترام تقدير دعم اهتمام تنظيم ثقة نجاح شفافية تحفيز تشجيع تجاوب دقة كفاءة التزام تحسن تحسين سهولة راحة نظافة مصداقية ابتكار إنصاف ترحيب مقبول معقوله لابأس',
    '-2': 'سيئ سيء سئ أسوأ أسوء فظيع كارثة كارثي مزري زفت فاشل فشل مقرف مقزز بشع رديء ردئ رديئ ردي مهين إهانة ظلم ظالم احتيال نصب نصاب سرقة حرامي غش كذب كذاب مرعب مخيف خطير قذر وسخ أكره كرهت ندمت ندم زبالة خايس عنصري تحرش فساد فاسد كابوس وحش تعيس مهزله مسخره مستفز قرف يقرف قرفان متخلف تخلف حقير معفن عفن فضيحه مأساه مأساوي منحط حراميه نصابين لصوص جشع مغشوش',
    '-1': 'ضعيف ضعف بطيء بطئ بطي بطيئ تأخير تأخر متأخر مشكلة مشاكل مشكل خلل عطل عطلان معطل خطأ أخطاء صعب صعوبة معقد تعقيد مزعج إزعاج ضغط مرهق إرهاق متعب تعب ممل ملل غالي غلاء قليل قلة نقص ناقص ينقص سوء إهمال مهمل تجاهل يتجاهل تقصير مقصر فوضى عشوائي ازدحام زحمة مزدحم انتظار طابور شكوى شكاوى أشتكي أشكو محبط إحباط خيبة مخيب مستاء استياء غاضب غضب زعلان منزعج قلق توتر متوتر حزين مؤسف أسف وقح وقاحة فظ عدواني متعجرف متكبر قديم متهالك مكسور تالف ضيق ضجيج ضوضاء محسوبية واسطة تمييز تفرقة مرفوض رفض يرفض خسارة خسرت ضياع مضيعة تهديد مبالغ مكلف غلط سلبي محدود متدني تدني كئيب خانق بيروقراطية روتين خربان خراب بايظ ماصخ سخيف تافه عيب عيوب قصور مصدوم صراخ متسلط تعسف تعسفي إجهاد استغلال تهميش إجحاف مجحف مماطلة يماطل تسويف خداع مضلل تضليل يعلق يهنج معاناة أعاني نعاني مستحيل للأسف بايخ هابط تعبان تعبانه مطول طولوا مضايق متضايق مخنوق طفشان طفش طفشت زهقان زهقت مليت ملينا مقهور قهر معصب عصبي نرفزه مبهدل بهدله لخبطه ملخبط لغبطه فوضوي مكركب دربكه مستغل مضروب ناقصه خربانه عطلانه يهنج يفصل يقطع زعل مخيب كذابين مزعجين غلا متأخرين اسوا ماينفع ينقصه ينقصها يفتقر تفتقر'
  };
  const EN_LEX = {
    2: 'excellent amazing awesome outstanding fantastic wonderful perfect superb brilliant exceptional incredible love loved best phenomenal terrific flawless delightful',
    1: 'good great nice happy pleased satisfied helpful friendly kind polite professional easy fast quick smooth clear clean comfortable reliable useful valuable supportive responsive efficient effective convenient affordable fair reasonable enjoy enjoyed liked recommend recommended thanks thank grateful appreciate impressed impressive improved better intuitive simple flexible respectful trusted safe secure positive pleasant welcoming caring courteous knowledgeable competent organized organised timely prompt accurate worth worthwhile fun motivated motivating rewarding proud glad cool solid stable seamless modern innovative generous transparent successful strong favorite favourite enjoyable beautiful lovely neat handy resolved solved solve patient attentive',
    0.5: 'support improvement improve flexibility respect recognition trust clarity success',
    '-2': 'terrible awful horrible worst hate hated disgusting useless pathetic unacceptable disaster nightmare scam fraud rude toxic abusive appalling dreadful atrocious garbage trash rubbish',
    '-1': 'bad poor slow difficult hard confusing confused complicated broken bug buggy crash error issue problem delay late expensive overpriced costly unhappy disappointed disappointing disappointment frustrated frustrating annoying annoyed angry upset stress stressful stressed overworked burnout tired exhausting exhausted boring bored unclear unfair unfriendly unhelpful unprofessional unreliable unresponsive unstable unsafe uncomfortable unable waste wasted lack lacking missing fail failed failure wrong worse mess messy dirty noisy crowded complaint complain ignored ignore neglect poorly badly sadly unfortunately sad worry worried concern micromanagement micromanaging favoritism discrimination harassment underpaid understaffed overloaded overwhelming outdated clunky laggy lag glitch glitchy freeze painful pain cumbersome tedious inconsistent inadequate insufficient limited mediocre awkward hassle refused rejected misleading impossible'
  };
  const PHRASES = { 'ما شاء': 1, 'لا باس': 0.5, 'no problem': 0.5, 'لا غبار': 1, 'على الفاضي': -1, 'حرام عليكم': -1, 'ضحك علينا': -1, 'يفتح النفس': 1, 'الله يعطيكم': 1, 'ما قصرتوا': 1, 'ما قصرت': 1, 'لا يطاق': -2, 'دون المستوى': -1, 'دون المستوي': -1, 'فوق الممتاز': 2 };
  const LEX = new Map();
  [AR_LEX, EN_LEX].forEach(L => Object.keys(L).forEach(w => L[w].split(' ').forEach(x => { const k = norm(x).replace(/^ال(?=.{2,})/, ''); if (!LEX.has(k)) LEX.set(k, +w); })));
  const set = s => new Set(norm(s).split(' '));
  const NEG = set('لا لم لن ليس ليست ليسوا لست غير ما مش مو موب مب ماهو ماهي مافي ماكو ميش مهو مهب ماني مانيش مفيش مافيش ماكانش ماعندي ماعندهم ماعنده بلا عدم انعدام غياب بدون دون not no never none without cannot nor neither hardly barely nothing nobody');
  const NEG_ALONE = set('عدم انعدام غياب بدون مفيش مافيش ماكو');          // a deficit even when no lexicon word follows
  const NEED = set('يحتاج تحتاج نحتاج أحتاج بحاجة محتاج محتاجين محتاجه عايز عاوز عايزين بدنا بدها بده يبيله يبغاله تبيله need needs');
  const WISH = set('أتمنى نتمنى ياريت ياليت ليت ريت بتمنى حبذا أقترح نقترح أرجو نرجو نأمل يجب ينبغي لازم المفروض يفترض wish hope hopefully should could suggest please');
  const INT = set('جدا كثيرا كتير وايد مره للغايه بشده تماما حيل بالحيل قوي أوي خالص فعلا حقا بزاف مرا موت بجد عالاخر very really extremely so too absolutely totally incredibly highly super');
  const DIM = set('نوعا شوي شويه شويتين حبه قليلا somewhat slightly');
  const BREAK = set('لكن ولكن لاكن بس رغم بالرغم بينما الا but however although though');
  const FILL = set('كان كانت يكون هو هي في فيه فيها إلى على من هناك يوجد توجد أي is are was were be been being to the a an of it at all any do does did');
  const EMO_POS = /[\u{1F44D}\u{2764}\u{1F60D}\u{1F60A}\u{1F64F}\u{1F44F}\u{1F31F}\u{1F970}]/gu, EMO_NEG = /[\u{1F44E}\u{1F621}\u{1F620}\u{1F61E}\u{1F494}\u{1F92E}\u{1F624}]/gu;

  function lexVal(t){
    if (!isAr(t)) { if (LEX.has(t)) return LEX.get(t);
      for (const x of EN_SUF) { const s = t.slice(0, -x.length); if (t.endsWith(x) && s.length >= 3 && LEX.has(s)) return LEX.get(s); }
      return 0; }
    const cs = cands(t);
    for (const c of cs) if (LEX.has(c)) return LEX.get(c);
    // Every suffix that fits is tried, not only the first alternative: «غاليه» must reach «غالي» through «ه», not stop at «يه».
    for (const c of cs) for (const x of AR_SUF) { if (!c.endsWith(x)) continue; const s = c.slice(0, -x.length); if (s.length >= 3 && LEX.has(s)) return LEX.get(s); }
    return 0;
  }
  const bare = t => (isAr(t) && /^[وف]/.test(t) && t.length >= 3 ? t.slice(1) : t);
  const LABELS = { pos: 'إيجابي', neg: 'سلبي', neu: 'محايد', mix: 'مختلط' }, CLASSES = ['pos', 'neg', 'neu', 'mix'];

  // Score of one text. Negators flip the first lexicon word within three content tokens of the same clause;
  // "needs …" turns a following positive into a complaint; wish words cancel a following positive.
  function sentiment(text){
    const raw = String(text == null ? '' : text); let P = 0, N = 0; const hits = [];
    const put = (w, v) => { if (!v) return; v > 0 ? P += v : N -= v; hits.push({ w, v }); };
    for (const cl of norm(raw).replace(/n['’]t\b/g, ' not').split(/[.,،؛;:!?؟\n()«»"]+/)) {
      const T = cl.match(/[\p{L}\p{M}]+/gu) || []; let pend = [], k = 0;
      const flush = () => { pend.forEach(p => { if (!p.used && p.alone) put(p.w, -0.5); }); pend = []; };
      for (let i = 0; i < T.length; i++) {
        const t = T[i], b = bare(t), ph = i + 1 < T.length ? PHRASES[b + ' ' + T[i + 1]] : 0;
        if (ph) { put(b + ' ' + T[i + 1], ph); i++; k++; continue; }
        if (BREAK.has(t)) { flush(); continue; }
        if (NEG.has(t) || NEG.has(b)) {
          const nx = T[i + 1] || '';
          if (b === 'ما' && /^ا.{3}$/.test(nx) && lexVal(nx)) continue;                       // «ما أجمل…» is an exclamation, not a negation
          pend.push({ type: 'neg', k, win: b === 'ما' ? 1 : 3, w: b, alone: NEG_ALONE.has(b) }); continue;
        }
        if (NEED.has(b)) { pend.push({ type: 'need', k, win: 3, w: b, alone: true }); continue; }
        if (WISH.has(b)) { pend.push({ type: 'wish', k, win: 3, w: b }); continue; }
        if (FILL.has(t) || INT.has(t) || DIM.has(t)) continue;
        k++;
        let v = lexVal(t); if (!v) continue;
        const near = [T[i - 1], T[i + 1]];
        if (near.some(x => x && INT.has(x))) v *= 1.5; else if (near.some(x => x && DIM.has(x))) v *= 0.5;
        let label = t;
        for (let j = pend.length - 1; j >= 0; j--) { const p = pend[j]; if (p.used || k - p.k > p.win) continue;
          if (p.type === 'neg') { v = v > 0 ? -v : 0.5 * -v; p.used = true; }
          else if (p.type === 'need') { if (v > 0) v = -Math.max(0.5, 0.75 * v); p.used = true; }
          else if (v > 0) v = 0;
          label = p.w + ' ' + t; break; }
        put(label, v);
      }
      flush();
    }
    const ep = (raw.match(EMO_POS) || []).length, en = (raw.match(EMO_NEG) || []).length;
    if (ep) put('رمز تعبيري', ep); if (en) put('رمز تعبيري', -en);
    const lo = Math.min(P, N), hi = Math.max(P, N), d = P - N;
    const label = !hi ? 'neu' : lo >= 1 && lo / hi >= 0.5 ? 'mix' : d >= 0.5 ? 'pos' : d <= -0.5 ? 'neg' : 'neu';
    return { label, score: d / (P + N + 1), pos: P, neg: N, hits };
  }

  /* ---------- tabulation ---------- */
  // texts: strings (empty = no response). Returns counts over the non-empty ones.
  function analyzeTexts(texts, cb){
    const comp = compile(cb), T = cb.length, units = [], count = new Array(T).fill(0), co = Array.from({ length: T }, () => new Array(T).fill(0));
    const dist = { pos: 0, neg: 0, neu: 0, mix: 0 }, by = Array.from({ length: T }, () => ({ pos: 0, neg: 0, neu: 0, mix: 0, sum: 0 }));
    let uncoded = 0, sum = 0; const seen = new Map();
    texts.forEach((x, i) => {
      const text = String(x == null ? '' : x).trim(); if (!text) return;
      // the same answer repeats in large surveys: code and score each distinct text once (fresh copies per unit)
      let memo = seen.get(text); if (!memo){ memo = { th: codeText(text, comp), s: sentiment(text) }; if (seen.size < 100000) seen.set(text, memo); }
      const cp = o => { const c = { ...o }; for (const k in c) if (Array.isArray(c[k])) c[k] = c[k].slice(); return c; }, th = memo.th.map(cp), s = cp(memo.s);
      units.push({ i, text, themes: th, sent: s });
      dist[s.label]++; sum += s.score; if (!th.length) uncoded++;
      th.forEach(a => { count[a.theme]++; by[a.theme][s.label]++; by[a.theme].sum += s.score; th.forEach(b => { co[a.theme][b.theme]++; }); });
    });
    return { n: units.length, units, count, co, uncoded, dist, by, mean: units.length ? sum / units.length : 0 };
  }
  // Group × sentiment table for the chi-square test: empty groups and unused classes are dropped.
  function sentimentTable(units, groups){
    const m = new Map();
    units.forEach(u => { const g = groups[u.i]; if (g == null || g === '') return; if (!m.has(g)) m.set(g, { pos: 0, neg: 0, neu: 0, mix: 0 }); m.get(g)[u.sent.label]++; });
    const rows = [...m.keys()], cols = CLASSES.filter(c => rows.some(r => m.get(r)[c] > 0));
    return { rows, cols, tab: rows.map(r => cols.map(c => m.get(r)[c])) };
  }

  // Share of exact label matches on the held-out half of the labelled set in tests/text.test.js (40 Arabic + 20 English
  // sentences written for the test, never used to adjust the lexicons). The test fails if this drifts from the measurement.
  const EVAL = { n: 60, acc: 49 / 60, devN: 60, devAcc: 53 / 60, dialN: 60, dialAcc: 50 / 60, revN: 100, revAcc: 70 / 100, revThemeRecall: 83 / 91 };
  // rev*: a third set of 100 realistic Arabic feedback sentences (MSA and Gulf, Levantine, Egyptian, Maghrebi) written by an independent
  // reviewer in tests/text-review.tsv. Blind score before any change: 68/100; 70/100 after one generic suffix-stripping fix it exposed.

  /* ---------- UI ---------- */
  let cb = cloneCb(DEFAULT_CODEBOOK), cbVer = 0, cache = {};
  const ui = { text: { col: null, by: null, theme: 0, edit: false }, dtext: { unit: 'sent', theme: 0, edit: false } };

  function source(id){
    if (id === 'dtext') {
      const sent = ui.dtext.unit !== 'para';
      const list = sent ? DA.sents.map(s => ({ text: s.text, loc: DA.where(s.b) })) : DA.paras.map(b => ({ text: b.text, loc: DA.where(b) }));
      return { key: 'd|' + D.name + '|' + ui.dtext.unit + '|' + list.length, texts: list.map(u => u.text), loc: list.map(u => u.loc), unit: sent ? 'جملة' : 'فقرة', units: sent ? 'الجمل' : 'الفقرات' };
    }
    const cols = textCols(); let c = cols.find(x => x.name === ui.text.col); if (!c) { c = cols[0]; ui.text.col = c ? c.name : null; }
    return c ? { key: 't|' + c.name + '|' + S.n, texts: c.raw, col: c, unit: 'إجابة', units: 'الإجابات' } : null;
  }
  const textCols = () => S.cols.filter(c => c.type === 'text').concat(S.cols.filter(c => c.type === 'categorical'));
  function result(id, src){
    const key = src.key + '|' + cbVer; if (!cache[id] || cache[id].key !== key) cache[id] = { key, r: analyzeTexts(src.texts, cb) };
    return cache[id].r;
  }
  const cut = (s, n = 220) => { s = scrub(String(s)); return s.length > n ? s.slice(0, n) + '…' : s; };
  const lab = l => `<span class="pill ${l === 'pos' ? 'ok' : l === 'neg' ? 'bad' : l === 'mix' ? 'warn' : ''}">${LABELS[l]}</span>`;
  const SEG = { pos: ['var(--pos3)', 'w'], neg: ['var(--neg3)', 'w'], neu: ['var(--mid)', 'm'], mix: ['var(--warn)', ''] };
  const stack = (d, n) => `<div class="lstack" role="img" aria-label="${CLASSES.map(c => LABELS[c] + ' ' + pc(d[c] / n, 0)).join('، ')}">${CLASSES.filter(c => d[c]).map(c =>
    `<div class="seg ${SEG[c][1]}" style="flex:${d[c]} 1 0;background:${SEG[c][0]}" data-tip="${LABELS[c]}: ${d[c]} (${pc(d[c] / n)})">${d[c] / n >= .09 ? pc(d[c] / n, 0) : ''}</div>`).join('')}</div>`;
  const legend = (d, n) => `<div class="legend">${CLASSES.map(c => `<span><i style="background:${SEG[c][0]}"></i>${LABELS[c]} <span class="num">${d[c]} (${pc(d[c] / n)})</span></span>`).join('')}</div>`;
  const hitsStr = h => h.length ? h.map(x => `${x.w} ${x.v > 0 ? '+' : '−'}${f(Math.abs(x.v), 1)}`).join(' · ') : '—';
  const accNote = () => `<p class="muted small">النبرة تقدير تقريبي بقاموس كلمات وقواعد نفي بسيطة: لا تفهم السخرية ولا السياق، وتفوتها صيغ كثيرة من اللهجات، وتعدّ الطلب المهذّب محايداً. على مجموعة اختبار مستقلة من <span class="num">${EVAL.n}</span> جملة عربية وإنجليزية كتبناها نحن طابق التصنيف الآلي التصنيف البشري في <span class="num">${pc(EVAL.acc, 0)}</span> منها، وعلى <span class="num">${EVAL.dialN}</span> جملة خليجية وشامية ومصرية كُتبت بعد آخر تعديل للقاموس في <span class="num">${pc(EVAL.dialAcc, 0)}</span>، وعلى <span class="num">${EVAL.revN}</span> ملاحظة عربية واقعية كتبها مراجع مستقل في <span class="num">${pc(EVAL.revAcc, 0)}</span> فقط (والمواضيع: التُقط الموضوع الصحيح في <span class="num">${pc(EVAL.revThemeRecall, 0)}</span>)، والدقة على بياناتك قد تكون أقل. راجع عيّنة بنفسك قبل الاعتماد على الأرقام.</p>`;

  function themeSheet(id, r, src){
    const order = cb.map((t, i) => [t.name, r.count[i], i]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
    if (!order.length) return `<div class="sheet"><h2>المواضيع</h2><p class="muted">لم تطابق أي كلمة مفتاحية من القاموس هذه ${src.units}. أضف مواضيع أو كلمات تناسب نصوصك من «تعديل قاموس المواضيع».</p></div>`;
    const top = order.slice(0, 6), mx = Math.max(...top.flatMap(a => top.map(b => a === b ? 0 : r.co[a[2]][b[2]])), 1);
    const coT = top.length >= 2 ? `<div class="scroll"><table class="heat"><thead><tr><th></th>${top.map(a => `<th>${esc(a[0])}</th>`).join('')}</tr></thead><tbody>${top.map(a => `<tr><th>${esc(a[0])}</th>${top.map(b => {
      const v = r.co[a[2]][b[2]]; return a === b ? `<td class="n muted">${v}</td>` : `<td class="n" style="background:color-mix(in srgb,var(--accent) ${Math.round(45 * v / mx)}%,transparent)">${v}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="muted small">عدد ${src.units} التي ورد فيها الموضوعان معاً لأكثر ${top.length} مواضيع تكراراً. القطر هو عدد ${src.units} في الموضوع نفسه.</p>` : '';
    return `<div class="sheet"><header><h2>المواضيع</h2><span class="muted small num">n = ${r.n}</span></header>${barList(order.map(x => [x[0], x[1]]), r.n)}
      <p class="muted small">النسبة من ${src.units} غير الفارغة، و${src.unit === 'إجابة' ? 'الإجابة' : 'ال' + src.unit} الواحدة قد تحمل أكثر من موضوع. المطابقة بالكلمات المفتاحية فقط: ما لم يرد في القاموس لا يُرصد، والكلمة متعددة المعاني قد تُحسب خطأ.</p></div>
      ${coT ? `<div class="sheet"><h2>تلازم المواضيع</h2>${coT}</div>` : ''}`;
  }
  function sentSheet(id, r, src){
    const rows = cb.map((t, i) => [t.name, r.count[i], r.by[i]]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
    return `<div class="sheet"><header><h2>النبرة</h2><span class="muted small num">n = ${r.n}</span></header>${stack(r.dist, r.n)}${legend(r.dist, r.n)}
      <p><span class="stat">متوسط الدرجة = ${f(r.mean)}</span> <span class="muted small">الدرجة من −1 (سلبي) إلى +1 (إيجابي)، و«مختلط» يعني ورود كلمات إيجابية وسلبية بوزن متقارب.</span></p>${accNote()}</div>
      ${rows.length ? `<div class="sheet"><h2>النبرة بحسب الموضوع</h2><div class="scroll"><table><thead><tr><th>الموضوع</th><th class="n">n</th>${CLASSES.map(c => `<th class="n">${LABELS[c]}</th>`).join('')}<th class="n">متوسط الدرجة</th></tr></thead><tbody>${rows.map(([nm, n, b]) =>
        `<tr><td>${esc(nm)}</td><td class="n">${n}</td>${CLASSES.map(c => `<td class="n">${pc(b[c] / n, 0)}</td>`).join('')}<td class="n">${f(b.sum / n)}</td></tr>`).join('')}</tbody></table></div>
        <p class="muted small">النبرة هنا نبرة ${src.unit === 'إجابة' ? 'الإجابة' : 'ال' + src.unit} كلها وليست نبرة الحديث عن الموضوع تحديداً. المواضيع التي عددها صغير لا تُقارن.</p></div>` : ''}`;
  }
  function groupSheet(id, r, src){
    const cats = S.cols.filter(c => c.type === 'categorical' && c !== src.col); if (!cats.length || r.n < 2) return '';
    const tests = cats.map(c => { const t = sentimentTable(r.units, c.raw); return t.rows.length >= 2 && t.cols.length >= 2 ? { c, t, x: ST.chi2(t.tab) } : null; }).filter(Boolean);
    if (!tests.length) return `<div class="sheet"><h2>النبرة بحسب المجموعات</h2><p class="muted">لا يمكن المقارنة: نحتاج مجموعتين على الأقل وصنفين من النبرة على الأقل بين من كتبوا نصاً.</p></div>`;
    const adj = ST.bh(tests.map(x => x.x.p)); tests.forEach((x, i) => x.padj = adj[i]);
    let cur = tests.find(x => x.c.name === ui.text.by); if (!cur) { cur = tests[0]; ui.text.by = cur.c.name; }
    const { rows, cols, tab } = cur.t, x = cur.x;
    return `<div class="sheet"><header><h2>النبرة بحسب المجموعات</h2><div class="row"><label for="${id}-by">قسّم بحسب</label><select id="${id}-by">${tests.map(t => `<option value="${S.cols.indexOf(t.c)}"${t === cur ? ' selected' : ''}>${esc(t.c.name)}</option>`).join('')}</select></div></header>
      <div class="scroll"><table><thead><tr><th>نسب الصف</th>${cols.map(c => `<th class="n">${LABELS[c]}</th>`).join('')}<th class="n">n</th></tr></thead><tbody>${rows.map((g, i) => { const s = tab[i].reduce((a, b) => a + b, 0);
        return `<tr><td>${esc(g)}</td>${tab[i].map(v => `<td class="n">${pc(v / s, 0)}</td>`).join('')}<td class="n">${s}</td></tr>`; }).join('')}</tbody></table></div>
      <p>مربع كاي للاستقلال: <span class="stat">χ²(${x.df}) = ${f(x.x)}, ${pstr(x.p)}, V = ${f(x.v)}, n = ${x.N}</span></p>
      ${x.lowShare > .2 ? `<p class="small"><span class="pill warn">تنبيه</span> ${pc(x.lowShare, 0)} من الخلايا تكرارها المتوقع أقل من 5، فقيمة p تقريبية ولا يُبنى عليها وحدها.</p>` : ''}
      ${tests.length > 1 ? `<div class="scroll"><table><thead><tr><th>المتغير</th><th class="n">χ²</th><th class="n">df</th><th class="n">p</th><th class="n">p المعدّلة</th><th class="n">V</th></tr></thead><tbody>${tests.map(t =>
        `<tr><td>${esc(t.c.name)}</td><td class="n">${f(t.x.x)}</td><td class="n">${t.x.df}</td><td class="n">${pf(t.x.p)}</td><td class="n">${pf(t.padj)}</td><td class="n">${f(t.x.v)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      <p class="muted small">الاختبار يشمل من كتبوا نصاً فقط، وهم قد يختلفون عمّن لم يكتبوا. p المعدّلة بطريقة بنجاميني–هوكبرغ لتعدد المقارنات. خطأ القاموس في تصنيف النبرة يُضعف أي فرق حقيقي ولا يظهر في قيمة p.</p></div>`;
  }
  function exampleSheet(id, r, src){
    const st = ui[id], opts = cb.map((t, i) => [i, t.name, r.count[i]]).filter(x => x[2]).sort((a, b) => b[2] - a[2]).concat(r.uncoded ? [[-1, 'بلا موضوع', r.uncoded]] : []);
    if (!opts.length) return '';
    if (!opts.some(o => o[0] === st.theme)) st.theme = opts[0][0];
    const seen = new Set(), ex = r.units.filter(u => (st.theme < 0 ? !u.themes.length : u.themes.some(a => a.theme === st.theme)) && !seen.has(u.text) && seen.add(u.text)).slice(0, 8);
    return `<div class="sheet"><header><h2>أمثلة للتدقيق</h2><div class="row"><label for="${id}-theme">الموضوع</label><select id="${id}-theme">${opts.map(o => `<option value="${o[0]}"${o[0] === st.theme ? ' selected' : ''}>${esc(o[1])} (${o[2]})</option>`).join('')}</select></div></header>
      <div class="scroll"><table><thead><tr><th>${src.loc ? 'الموضع' : 'الصف'}</th><th>النص</th><th>النبرة</th><th class="n">الدرجة</th><th>ما طابق</th></tr></thead><tbody>${ex.map(u =>
        `<tr><td class="small">${src.loc ? esc(src.loc[u.i]) : `<span class="num">${u.i + 1}</span>`}</td><td>${esc(cut(u.text))}</td><td>${lab(u.sent.label)}</td><td class="n">${f(u.sent.score)}</td><td class="small muted">${esc([u.themes.filter(a => a.theme === st.theme).map(a => 'موضوع: ' + a.kw).join(''), u.sent.hits.length ? 'نبرة: ' + hitsStr(u.sent.hits) : ''].filter(Boolean).join(' | ') || '—')}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">حتى 8 نصوص مختلفة، والبيانات الشخصية المرصودة فيها محذوفة. عمود «ما طابق» يبيّن الكلمة التي أدخلت النص في الموضوع وكلمات القاموس التي حدّدت نبرته، لتحكم أنت على صحة التصنيف. «بلا موضوع» يفيدك في معرفة ما ينقص القاموس.</p>
      <div class="row"><button id="${id}-csv">تنزيل كل ${src.units} مصنّفة (CSV)</button></div></div>`;
  }
  function editorSheet(id){
    const st = ui[id];
    if (!st.edit) return `<div class="sheet"><header><h2>قاموس المواضيع</h2><button id="${id}-edit">تعديل قاموس المواضيع</button></header><p class="muted small"><span class="num">${cb.length}</span> موضوعاً و<span class="num">${cb.reduce((a, t) => a + t.kw.length, 0)}</span> كلمة مفتاحية بالعربية والإنجليزية. القاموس الابتدائي موجّه لملاحظات الموظفين والعملاء، وعدّله ليناسب مجالك.</p></div>`;
    return `<div class="sheet"><header><h2>قاموس المواضيع</h2><button id="${id}-edit">إخفاء المحرّر</button></header>
      <p class="muted small">افصل الكلمات بفاصلة. الكلمة جذع: «راتب» تطابق «راتبي» و«الراتب» و«وبراتب» (تُحذف «ال» والسوابق و، ف، ب، ل، ك ويُسمح بأربعة أحرف لاحقة على الأكثر). اكتب «=كلمة» للمطابقة التامة فقط، واكتب كلمتين متتاليتين لمطابقة عبارة. الكلمات الأقصر من ثلاثة أحرف عربية أو أربعة لاتينية تُطابق تامةً دائماً.</p>
      ${cb.map((t, i) => `<div class="check" style="grid-template-columns:1fr auto"><input type="text" id="${id}-cbn-${i}" value="${esc(t.name)}" aria-label="اسم الموضوع ${i + 1}" style="min-width:0;width:100%"><button id="${id}-cbd-${i}" aria-label="حذف الموضوع ${esc(t.name)}">حذف</button>
        <textarea id="${id}-cbk-${i}" rows="2" aria-label="كلمات الموضوع ${esc(t.name)}" style="grid-column:1/-1;width:100%;box-sizing:border-box">${esc(t.kw.join('، '))}</textarea></div>`).join('')}
      <div class="row"><button id="${id}-cbadd" class="primary">إضافة موضوع</button><button id="${id}-cbexp">تصدير القاموس (JSON)</button><button id="${id}-cbreset">استعادة القاموس الابتدائي</button></div>
      <label for="${id}-cbpaste" class="small">استيراد: الصق هنا قاموساً سبق تصديره</label>
      <textarea id="${id}-cbpaste" rows="3" dir="ltr" placeholder='{"themes":[{"name":"…","keywords":["…","…"]}]}' style="width:100%;box-sizing:border-box"></textarea>
      <div class="row"><button id="${id}-cbimp">استيراد القاموس الملصوق</button><span class="muted small">الاستيراد يستبدل القاموس الحالي كله. القاموس يبقى في هذه الجلسة فقط، فصدّره إن أردت حفظه.</span></div></div>`;
  }
  function html(id){
    const doc = id === 'dtext';
    if (doc && (!DA || !DA.paras.length)) return `<div class="sheet"><h2>المواضيع والنبرة</h2><p class="muted">لا يوجد نص مقروء في هذا المستند.</p></div>`;
    const src = source(id);
    if (!src) return `<div class="sheet"><h2>تحليل النصوص</h2><p class="muted">لا يوجد عمود نص مفتوح في هذا الجدول. إن كان لديك عمود نصي صُنّف خطأً، غيّر نوعه إلى «نص مفتوح» من تبويب البيانات.</p></div>`;
    const r = result(id, src), cols = doc ? [] : textCols();
    const pick = doc
      ? `<label for="${id}-unit">وحدة التحليل</label><select id="${id}-unit"><option value="sent"${ui.dtext.unit !== 'para' ? ' selected' : ''}>الجملة</option><option value="para"${ui.dtext.unit === 'para' ? ' selected' : ''}>الفقرة</option></select>`
      : `<label for="${id}-col">العمود</label><select id="${id}-col">${cols.map(c => `<option value="${S.cols.indexOf(c)}"${c === src.col ? ' selected' : ''}>${esc(c.name)}${c.type === 'text' ? '' : ' (فئوي)'}</option>`).join('')}</select>`;
    const head = `<div class="sheet"><header><h2>${doc ? 'المواضيع والنبرة في المستند' : 'تحليل النصوص المفتوحة'}</h2><div class="row">${pick}</div></header>
      <p class="muted small">ترميز بالقواعد لا بنموذج لغوي: كل موضوع قائمة كلمات مفتاحية تراها وتعدّلها، والنبرة من قاموس كلمات إيجابية وسلبية. لا يغادر أي نص متصفحك.${doc ? ' المستندات الرسمية محايدة النبرة غالباً، فتوقّع نسبة «محايد» عالية.' : ''}</p></div>`;
    if (!r.n) return head + `<div class="sheet"><p class="muted">لا توجد ${src.units === 'الإجابات' ? 'إجابات نصية' : 'نصوص'} في هذا الاختيار.</p></div>` + editorSheet(id);
    const coded = r.n - r.uncoded, used = r.count.filter(Boolean).length;
    const tiles = `<div class="tiles">
      <div class="tile"><span class="k">${src.units} غير الفارغة</span><span class="v">${r.n}</span><span class="s">${doc ? 'في المستند' : 'من ' + S.n + ' صفاً'}</span></div>
      <div class="tile"><span class="k">مرمَّزة بموضوع</span><span class="v">${pc(coded / r.n, 0)}</span><span class="s">${coded} ${src.unit}</span></div>
      <div class="tile"><span class="k">بلا موضوع</span><span class="v">${pc(r.uncoded / r.n, 0)}</span><span class="s">${r.uncoded} ${src.unit} لم تطابق القاموس</span></div>
      <div class="tile"><span class="k">مواضيع ظهرت</span><span class="v">${used}</span><span class="s">من ${cb.length} في القاموس</span></div>
      <div class="tile"><span class="k">نبرة سلبية</span><span class="v">${pc(r.dist.neg / r.n, 0)}</span><span class="s">إيجابية ${pc(r.dist.pos / r.n, 0)} · تقدير تقريبي</span></div></div>`;
    return head + tiles + `<div class="grid2">${themeSheet(id, r, src)}</div>` + sentSheet(id, r, src) + (doc ? '' : groupSheet(id, r, src)) + exampleSheet(id, r, src) + editorSheet(id);
  }
  function refresh(id){
    const p = document.getElementById('p-' + id); if (!p) return;
    const act = document.activeElement && document.activeElement.id; p.innerHTML = html(id);
    if (act) { const e = document.getElementById(act); if (e) e.focus({ preventScroll: true }); }
  }
  function csv(id){
    const src = source(id); if (!src) return; const r = result(id, src), q = v => '"' + String(v).replace(/"/g, '""') + '"';
    const rows = [[src.loc ? 'الموضع' : 'الصف', 'النص', 'المواضيع', 'النبرة', 'الدرجة', 'كلمات النبرة']].concat(r.units.map(u =>
      [src.loc ? src.loc[u.i] : u.i + 1, scrub(u.text), u.themes.map(a => cb[a.theme].name).join(' | '), LABELS[u.sent.label], u.sent.score.toFixed(2), u.sent.hits.map(h => h.w + ' ' + (h.v > 0 ? '+' : '') + h.v).join(' | ')]));
    saveFile('mostabeen-text-coding.csv', '﻿' + rows.map(x => x.map(q).join(',')).join('\r\n'), 'text/csv');
  }
  function click(id, t){
    const pre = id + '-', tid = t.id || ''; if (!tid.startsWith(pre)) return false;
    const k = tid.slice(pre.length), st = ui[id], m = k.match(/^cbd-(\d+)$/), touch = () => { cbVer++; };
    if (k === 'edit') st.edit = !st.edit;
    else if (k === 'csv') { csv(id); return true; }
    else if (k === 'cbadd') { let n = 'موضوع جديد', j = 1; while (cb.some(x => x.name === n)) n = 'موضوع جديد ' + (++j); cb.push({ name: n, kw: [] }); touch(); }
    else if (m) { if (cb[+m[1]]) { cb.splice(+m[1], 1); ui.text.theme = ui.dtext.theme = 0; touch(); } }
    else if (k === 'cbexp') { saveFile('mostabeen-codebook.json', codebookJSON(cb), 'application/json'); return true; }
    else if (k === 'cbreset') { cb = cloneCb(DEFAULT_CODEBOOK); ui.text.theme = ui.dtext.theme = 0; touch(); toast('استُعيد القاموس الابتدائي'); }
    else if (k === 'cbimp') {
      const box = document.getElementById(pre + 'cbpaste'), v = box ? box.value.trim() : '';
      if (!v) { toast('الصق نص القاموس أولاً'); return true; }
      const res = parseCodebook(v); if (res.error) { toast(res.error); return true; }
      cb = res.themes; ui.text.theme = ui.dtext.theme = 0; touch(); toast('استُورد ' + cb.length + ' موضوعاً');
    }
    else return false;
    refresh(id); return true;
  }
  function change(id, t){
    const pre = id + '-', tid = t.id || ''; if (!tid.startsWith(pre)) return false;
    const k = tid.slice(pre.length), st = ui[id], m = k.match(/^cb([nk])-(\d+)$/);
    if (k === 'col') st.col = (S.cols[+t.value] || {}).name || null;
    else if (k === 'by') st.by = (S.cols[+t.value] || {}).name || null;
    else if (k === 'unit') st.unit = t.value === 'para' ? 'para' : 'sent';
    else if (k === 'theme') st.theme = +t.value;
    else if (m) { const th = cb[+m[2]]; if (!th) return true;
      if (m[1] === 'n') th.name = t.value.trim().slice(0, 80) || th.name; else th.kw = splitKw(t.value);
      cbVer++; }
    else if (k === 'cbpaste') return true;
    else return false;
    refresh(id); return true;
  }
  function report(id){
    if (id === 'dtext' ? !(typeof DA !== 'undefined' && DA && DA.paras.length) : !S.cols.some(c => c.type === 'text')) return '';
    const src = source(id); if (!src) return ''; const r = result(id, src); if (!r.n) return '';
    const top = cb.map((t, i) => [t.name, r.count[i]]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    return `<section><h2>${id === 'dtext' ? 'المواضيع والنبرة' : 'النصوص المفتوحة: ' + esc(src.col.name)}</h2>
      ${top.length ? barList(top, r.n) : '<p class="muted">لم يطابق القاموس أي موضوع.</p>'}
      <p>بلا موضوع: <span class="num">${pc(r.uncoded / r.n, 0)}</span> من <span class="num">${r.n}</span> ${src.unit}.</p>${stack(r.dist, r.n)}${legend(r.dist, r.n)}${accNote()}</section>`;
  }

  [['text', 'النصوص', 'table', 'res'], ['dtext', 'المواضيع والنبرة', 'doc', 'dwords']].forEach(([id, label, mode, after]) => addModule({
    id, label, mode, after,
    render: () => html(id),
    onAnalyze(){ cache = {}; },
    click: t => click(id, t),
    change: t => change(id, t),
    report: () => report(id)
  }));
  // Shared API for the corpus and scorecard modules: themes use the current (possibly edited) codebook.
  if (typeof MB !== 'undefined' && MB.api) MB.api.text = {
    themes(texts){
      const comp = compile(cb), acc = cb.map(t => ({ theme: t.name, count: 0, examples: [] }));
      for (const x of texts || []) { const t = String(x == null ? '' : x).trim(); if (!t) continue;
        for (const h of codeText(t, comp)) { const a = acc[h.theme]; a.count++; if (a.examples.length < 3) { const e = typeof scrub === 'function' ? scrub(t) : t; a.examples.push(e.length > 220 ? e.slice(0, 220) + '…' : e); } } }
      return acc.filter(a => a.count).sort((a, b) => b.count - a.count);
    },
    sentiment(text){ const r = sentiment(text); return { label: r.label, score: r.score }; }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = { norm, tokens, cands, compile, codeText, parseCodebook, codebookJSON, splitKw, lexVal, sentiment, analyzeTexts, sentimentTable, DEFAULT_CODEBOOK, LEX, EVAL, LABELS };
})();
