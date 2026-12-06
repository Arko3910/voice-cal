/* Voice Cal — sentence parser and month maths.
   Turns lines like "cha 20", "budget 8000", "15000 invest",
   "budget extends from 8000 to 10000" into ledger entries.
   Works in the browser (window.TakaParser) and in Node (module.exports). */
(function (root) {
  'use strict';

  var BN_DIGITS = '০১২৩৪৫৬৭৮৯';

  // Bengali letters with nukta can arrive precomposed or decomposed; use one form.
  var C = String.fromCharCode;
  var PRE_RRA = new RegExp(C(0x09DC), 'g'), PRE_RHA = new RegExp(C(0x09DD), 'g'), PRE_YYA = new RegExp(C(0x09DF), 'g');
  function fixNukta(s) {
    return s.replace(PRE_RRA, C(0x09A1, 0x09BC))
            .replace(PRE_RHA, C(0x09A2, 0x09BC))
            .replace(PRE_YYA, C(0x09AF, 0x09BC));
  }
  function R(src, flags) { return new RegExp(fixNukta(src), flags || ''); }

  var MULTS = {
    k: 1e3, hajar: 1e3, hazar: 1e3, hajaar: 1e3, thousand: 1e3, 'হাজার': 1e3,
    lakh: 1e5, lakhs: 1e5, lac: 1e5, 'লাখ': 1e5, 'লক্ষ': 1e5,
    crore: 1e7, koti: 1e7, 'কোটি': 1e7
  };
  var NUM_RE = /(\d+(?:\.\d+)?)(?:\s*(k|hajar|hazar|hajaar|thousand|হাজার|lakhs|lakh|lac|লাখ|লক্ষ|crore|koti|কোটি)(?![a-z]))?/g;

  var RX = {
    undo: R('^(undo|undo last|cancel last|delete last|remove last|bhul|vul|ভুল|মুছে দাও)$'),
    budget: R('budget|বাজেট|bajet|bajed|\\blimit\\b'),
    invest: R('invest|ইনভেস্ট|biniyog|বিনিয়োগ|\\bstocks?\\b|\\bshares?\\b|mutual fund|sanchayapatra|sanchoypatro|sanchaypatra|সঞ্চয়পত্র'),
    withdraw: R('withdraw|tullam|tulsi|tuli|uthalam|তুললাম|তুলেছি|\\bsold\\b|\\bsell\\b|bikri|বিক্রি|bhanglam|ভাঙলাম|\\btook out\\b|\\btake out\\b'),
    // Loan = money you borrowed and still owe. Dues = money other people owe you.
    loan: R('\\bloans?\\b|\\blon\\b|\\bdhaa?r\\b|\\bdhare\\b|borrow|\\bkorj|ধার|লোন|ঋণ|কর্জ|\\bemi\\b|\\bki?sh?ti\\b|installment|instalment|কিস্তি|\\bi owe\\b'),
    due: R('\\bdues?\\b|\\bbaa?ki\\b|বাকি|pawna|paona|paowna|\\bpaa?bo\\b|পাওনা|পাবো|owes? me|\\blent\\b|\\blend\\b'),
    lent: R('\\b(dilam|dilaam|disi|diyechi|dichi|gave|give|lent|lend)\\b|দিলাম|দিয়েছি|দিচ্ছি'),
    took: R('\\b(nilam|nilaam|nisi|niyechi|nichi|took|take|borrowed|got|pelam|paisi)\\b|নিলাম|নিয়েছি|পেলাম'),
    repay: R('shodh|sodh|\\bshod\\b|repa(y|id)|paid back|pay back|pay off|paid off|\\bferot\\b|\\breturn(ed)?\\b|\\bki?sh?ti\\b|installment|instalment|\\bemi\\b|শোধ|ফেরত|কিস্তি'),
    gotBack: R('\\b(dilo|dise|diyeche|ferot pelam|ferot paisi|ferot peyechi|got back|got it back|paid me|paid me back)\\b|shodh (korlo|korse|koreche)|দিল(?![\u0980-\u09FF])|দিয়েছে|ফেরত পেলাম|শোধ করল(?![\u0980-\u09FF])|শোধ করেছে'),
    theyRepaid: R('ferot (dilo|dise|diyeche|dilen)|paid me back|got (it )?back|shodh (korlo|korse|koreche)|ফেরত দিল(?![\u0980-\u09FF])|ফেরত দিয়েছে|শোধ করল(?![\u0980-\u09FF])|শোধ করেছে'),
    myRepay: R('ferot (dilam|disi|diyechi|dichi)|shodh (korlam|korsi|korechi|dilam)|\\brepaid\\b|paid back|paid off|ফেরত দিলাম|ফেরত দিয়েছি|শোধ করলাম|শোধ করেছি'),
    save: R('\\bsav(e|ed|es|ing|ings)\\b|সঞ্চয়(?!পত্র)|sanchay(?!a?patra)|sonchoy(?!patro)|songchoy|shonchoy|\\bdps\\b|\\bfdr\\b|\\bjo?a?ma\\b|জমা|সেভ|piggy|\\bdeposit(ed)?\\b'),
    income: R('\\b(add|added|income|salary|bonus|got|received|earned|pelam|paisi|peyechi|pailam|refund|ferot)\\b|পেলাম|পেয়েছি|বেতন|আয়|বোনাস|যোগ'),
    up: R('extend|increase|\\bbarao\\b|baralam|barailam|barabo|bariye|barlo|\\bbarse\\b|raise|\\bmore\\b|\\bextra\\b|\\bplus\\b|\\+|বাড়া|বাড়ি|বাড়ল|আরও|আরো'),
    down: R('reduce|decrease|\\bcut\\b|komao|komalam|kombe|komlo|\\bless\\b|কমা|কমিয়ে|কমল'),
    setTo: R('\\b(to|porjonto|kore|koro)\\b|পর্যন্ত|করো|করে'),
    by: /\bby\b/
  };

  var FILLER = new Set(fixNukta(
    'taka tk tkr bdt dilam dilaam disi diyechi dichi khoroch khorcha khoros korlam korsi ' +
    'holo hoise hoyeche lagse laglo lagche spent spend paid pay for on e te er the a an my is was of ' +
    'in at to from cost costs amar amr ajke aj today x by money monthly month theke ' +
    'টাকা টাকার দিলাম খরচ এ তে জন্য হলো হয়েছে আজ আজকে লাগলো লাগছে থেকে ' +
    'and ar aar um uh umm okay ok please so ke kache kach কে কাছে কাছ'
  ).split(' '));

  // Spoken numbers ("fifteen thousand", "twenty five", "দুই হাজার") become digits.
  function fixKeys(o) { var r = {}; Object.keys(o).forEach(function (k) { r[fixNukta(k)] = o[k]; }); return r; }
  var WORD_UNITS = fixKeys({
    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
    eighty: 80, ninety: 90,
    'এক': 1, 'দুই': 2, 'তিন': 3, 'চার': 4, 'পাঁচ': 5, 'ছয়': 6, 'সাত': 7, 'আট': 8, 'দশ': 10,
    'বিশ': 20, 'কুড়ি': 20, 'ত্রিশ': 30, 'চল্লিশ': 40, 'পঞ্চাশ': 50, 'ষাট': 60, 'সত্তর': 70,
    'আশি': 80, 'নব্বই': 90, 'একশ': 100, 'একশো': 100
  });
  var WORD_SCALES = fixKeys({
    hundred: 100, 'শ': 100, 'শো': 100, 'শত': 100, thousand: 1e3, 'হাজার': 1e3,
    lakh: 1e5, lac: 1e5, 'লাখ': 1e5, 'লক্ষ': 1e5, million: 1e6, crore: 1e7, 'কোটি': 1e7
  });
  function isUnitWord(t) {
    if (Object.prototype.hasOwnProperty.call(WORD_UNITS, t)) return true;
    var parts = t.split('-');
    return parts.length > 1 && parts.every(function (p) { return Object.prototype.hasOwnProperty.call(WORD_UNITS, p); });
  }
  function unitValue(t) {
    return t.split('-').reduce(function (n, p) { return n + WORD_UNITS[p]; }, 0);
  }
  function isScale(t) { return Object.prototype.hasOwnProperty.call(WORD_SCALES, t); }
  function wordsToNumbers(s) {
    var toks = s.split(' '), out = [], i = 0;
    var bare = function (t) { return (t || '').replace(/[.,!?।]+$/, ''); };
    while (i < toks.length) {
      var j = i, total = 0, cur = 0, used = false;
      while (j < toks.length) {
        var t = bare(toks[j]);
        if (isUnitWord(t)) { cur += unitValue(t); used = true; j++; continue; }
        if ((t === 'a' || t === 'an') && isScale(bare(toks[j + 1]))) { cur += 1; used = true; j++; continue; }
        if (used && isScale(t)) {
          var sc = WORD_SCALES[t];
          if (sc === 100) cur = (cur || 1) * 100; else { total += (cur || 1) * sc; cur = 0; }
          j++; continue;
        }
        if (used && t === 'and' && isUnitWord(bare(toks[j + 1]))) { j++; continue; }
        break;
      }
      if (used) { out.push(String(total + cur) + (/[.,!?।]$/.test(toks[j - 1]) ? ',' : '')); i = j; }
      else { out.push(toks[i]); i++; }
    }
    return out.join(' ');
  }

  function normalize(s) {
    s = fixNukta(String(s == null ? '' : s));
    s = s.replace(/[০-৯]/g, function (d) { return String(BN_DIGITS.indexOf(d)); });
    s = s.replace(/[৳$]/g, ' taka ').toLowerCase();
    s = s.replace(/(\d),(?=\d{2})/g, '$1');            // 15,000 and 1,50,000
    s = s.replace(/[ \t]+/g, ' ').trim();
    s = wordsToNumbers(s);
    s = s.replace(/(\d)\s*[x×*]\s*(\d)/g, '$1 x $2');   // 10x3
    s = s.replace(/(\D)[.!?।]+(?=\s|$)/g, '$1,');      // dictation adds full stops: treat as breaks
    s = s.replace(/[.!?।]+$/, '');
    return s.replace(/[ \t]+/g, ' ').trim();
  }

  // A number followed by a counting word ("2 cups", "3 ta singara") is a quantity, not an amount.
  var QTY_AFTER = R('^\\s*(cups?|kap|ta|ti|khana|pcs|pieces?|plates?|packets?|pack|bottles?|glass(es)?|kgs?|kilo|grams?|liters?|litres?|dozen|hali|jon|people|persons?|টা|টি|কাপ|কেজি|পিস|প্লেট|প্যাকেট|বোতল|গ্লাস|লিটার|ডজন|হালি|জন)(?![a-z\u0980-\u09FF])');
  var TAKA_AFTER = R('^\\s*(taka|tk|bdt|টাকা)');
  function findNumbers(c) {
    var out = [], m;
    NUM_RE.lastIndex = 0;
    while ((m = NUM_RE.exec(c))) {
      var v = parseFloat(m[1]) * (m[2] ? MULTS[m[2]] : 1);
      var end = m.index + m[0].length;
      var rest = c.slice(end);
      if (!m[2] && !TAKA_AFTER.test(rest) && QTY_AFTER.test(rest)) continue;   // quantity
      out.push({ v: Math.round(v * 100) / 100, start: m.index, end: end });
    }
    return out;
  }

  function splitClauses(s) {
    var parts = s.split(R('\\s*(?:[;\\n,]|\\s(?:and|ar|aar|ebong|আর|এবং)(?=\\s|$))\\s*'));
    var out = [], carry = '';
    parts.forEach(function (p) {
      p = (p || '').trim();
      if (!p) return;
      if (!/\d/.test(p) && !RX.undo.test(p)) { carry += (carry ? ' ' : '') + p; return; }
      out.push((carry ? carry + ' ' : '') + p);
      carry = '';
    });
    if (carry) {
      if (out.length) out[out.length - 1] += ' ' + carry; else out.push(carry);
    }
    return out;
  }

  function cleanLabel(seg, dropRe) {
    var t = seg.replace(NUM_RE, function (m, a, b, off) {
      var rest = seg.slice(off + m.length);
      return (!b && !TAKA_AFTER.test(rest) && QTY_AFTER.test(rest)) ? m : ' ';   // keep "2 cups"
    });
    var words = t.split(/[\s:.\-\/()!?'"]+/).filter(function (w) {
      if (!w || FILLER.has(w) || MULTS[w]) return false;
      if (dropRe && dropRe.some(function (r) { return r.test(w); })) return false;
      return true;
    });
    var label = words.join(' ').trim();
    return label ? label.charAt(0).toUpperCase() + label.slice(1) : '';
  }

  function item(kind, amount, label, text) {
    return { kind: kind, amount: amount, label: label, text: text };
  }

  // Two numbers that belong together: "from 8000 to 10000", "10 x 3".
  var JOIN_GAP = R('^\\s*(taka|tk|টাকা)?\\s*(to|theke|থেকে|porjonto|পর্যন্ত|→|->|-|x)\\s*$');
  // Words said right after an amount that finish that item ("... 30000 pelam", "... 50 taka dilam").
  var END_WORDS = new Set(fixNukta(
    'taka tk bdt pelam paisi peyechi pailam dilam disi diyechi korlam korsi holo hoise lagse laglo ' +
    'khoroch khorcha only matro nilam nisi niyechi pabo paabo baki ferot shodh dilo dise diyeche rakhlam ' +
    'টাকা পেলাম দিলাম করলাম হলো লাগলো খরচ মাত্র নিলাম পাবো বাকি ফেরত শোধ দিল রাখলাম'
  ).split(' '));

  function groupNumbers(c, nums) {
    var groups = [];
    nums.forEach(function (n) {
      var g = groups[groups.length - 1];
      if (g && JOIN_GAP.test(c.slice(g.end, n.start))) { g.end = n.end; g.n.push(n); }
      else groups.push({ start: n.start, end: n.end, n: [n] });
    });
    return groups;
  }

  // Cut "invest 1000 bhara 30" into "invest 1000" | "bhara 30" (or "1000 invest 30 bhara").
  function segments(c, groups) {
    var numberFirst = c.slice(0, groups[0].start).trim() === '';
    var cuts = [];
    for (var i = 1; i < groups.length; i++) {
      var gapStart = groups[i - 1].end, gapEnd = groups[i].start;
      if (numberFirst) { cuts.push(gapEnd); continue; }
      var pos = gapStart, re = /\s*(\S+)/y, m;
      re.lastIndex = gapStart;
      while ((m = re.exec(c)) && re.lastIndex <= gapEnd && END_WORDS.has(m[1].replace(/[.,!?]+$/, ''))) pos = re.lastIndex;
      cuts.push(pos);
    }
    var segs = [], prev = 0;
    cuts.forEach(function (p) { segs.push(c.slice(prev, p)); prev = p; });
    segs.push(c.slice(prev));
    return segs.map(function (s) { return s.trim(); }).filter(Boolean);
  }

  // One item: decide its type from its own words only.
  function parseItem(c, nums) {
    var first = nums[0].v, last = nums[nums.length - 1].v;
    var has = function (k) { return RX[k].test(c); };

    if (has('budget')) {
      if (nums.length >= 2) return item('budget_set', last, 'Monthly budget', c);
      if (has('down')) return item('budget_add', -first, 'Budget reduced', c);
      if (has('up') || has('income')) {
        if (has('setTo') && !has('by')) return item('budget_set', first, 'Monthly budget', c);
        return item('budget_add', first, 'Budget increased', c);
      }
      return item('budget_set', first, 'Monthly budget', c);
    }

    // Loan (you owe) and dues (owed to you). Before income: "ferot" and "pelam" are income words too.
    var isLoan = has('loan'), isDue = has('due');
    if (isLoan || isDue || has('myRepay') || has('theyRepaid')) {
      var name = cleanLabel(c, [RX.loan, RX.due, RX.lent, RX.took, RX.repay, RX.gotBack, RX.myRepay, RX.theyRepaid,
        R('^(back|paid|it|me|i|you|he|she|they|from|korlam|korsi|korechi|korlo|korse|koreche|holo|amar|ami|tar|or|owe|owes|dibe|dibo|debe|debo|nibo|rakhlam|er|r|কে|করলাম|করল|আমার)$')]);
      name = name.split(' ').map(function (w) { return /[ঀ-৿]{2,}ের$/.test(w) ? w.slice(0, -2) : w; }).join(' ');
      // Shop credit you left unpaid ("dokane 500 baki", "baki rakhlam") is money you owe;
      // "baki shodh korlam" = you paid off what you owed.
      if (isDue && (has('myRepay') || R('dokan|\bshop|\bstore\b|দোকান|baa?ki (rakhlam|rakhsi|korlam|korsi|rekhechi)|বাকি রাখলাম').test(c)))
        return item('loan', (has('myRepay') || has('repay')) ? -first : first, name || 'Loan', c);
      if (isDue && !isLoan) return item('due', (has('gotBack') || has('repay')) ? -first : first, name || 'Due', c);
      if (has('gotBack') || has('theyRepaid')) return item('due', -first, name || 'Due', c);           // "Rahim loan ferot dilo"
      if (has('repay') || has('myRepay')) return item('loan', -first, name || 'Loan', c);   // "kisti 3000", "loan shodh korlam"
      if (isDue || (has('lent') && !has('took'))) return item('due', first, name || 'Due', c);   // "Rahim ke 500 dhar dilam"
      return item('loan', first, name || 'Loan', c);                               // "Rahim theke 5000 loan nilam"
    }

    if (has('invest')) {
      var extra = cleanLabel(c, [RX.invest, RX.withdraw, /^is$/]);
      if (has('withdraw')) return item('invest', -first, extra ? 'Withdrawn · ' + extra : 'Withdrawn from investment', c);
      return item('invest', first, extra ? 'Investment · ' + extra : 'Investment', c);
    }

    if (has('save')) {
      var why = cleanLabel(c, [RX.save, RX.withdraw, R('^(e|te|korlam|korsi|rakhlam|rakhsi|rakhi|put|into|away|aside|took|take|out|from)$')]);
      return item('save', has('withdraw') ? -first : first, why || 'Savings', c);
    }

    if (has('income')) {
      var src = cleanLabel(c, [R('^(add|added|got|received|earned|pelam|paisi|peyechi|pailam|পেলাম|পেয়েছি|যোগ)$')]);
      return item('budget_add', first, src ? src : 'Money added', c);
    }

    // Expense. "cha 10 x 3" multiplies.
    if (nums.length === 2 && /^\s*x\s*$/.test(c.slice(nums[0].end, nums[1].start))) {
      return item('expense', Math.round(first * last * 100) / 100, cleanLabel(c) || 'Expense', c);
    }
    return item('expense', last, cleanLabel(c) || 'Expense', c);
  }

  function parseClause(c) {
    if (RX.undo.test(c)) return [{ kind: 'undo', text: c }];
    var nums = findNumbers(c);
    if (!nums.length) return [{ error: 'No amount found. Add a number, like "cha 20".', text: c }];
    var groups = groupNumbers(c, nums);
    if (groups.length === 1) return [parseItem(c, nums)];
    return segments(c, groups).map(function (s) {
      var n = findNumbers(s);
      return n.length ? parseItem(s, n) : { error: 'No amount found. Add a number, like "cha 20".', text: s };
    });
  }

  function parse(text) {
    var s = normalize(text);
    if (!s) return [];
    var out = [];
    splitClauses(s).forEach(function (c) { out = out.concat(parseClause(c)); });
    return out;
  }

  /* Month maths. entries: [{kind, amount, month: "YYYY-MM", ts}]
     - Budget carries forward: the latest "budget_set" before the month,
       then that month's adds and sets in order.
     - Loans taken this month add to this month's budget (paying back takes it out);
       money lent this month (dues) comes out of it (being paid back puts it in).
       That only counts for the month it happened in.
     - Expenses come out of the budget.
     - What is left of a month's budget moves to Savings in the next month.
     - Investments, loans, dues and savings are also running balances of their own. */
  function nextMonth(k) {
    var y = +k.slice(0, 4), m = +k.slice(5, 7) + 1;
    if (m > 12) { m = 1; y++; }
    return y + '-' + (m < 10 ? '0' : '') + m;
  }
  var r2 = function (n) { return Math.round(n * 100) / 100; };

  function summarize(entries, monthKey) {
    // Month first, then time: a later fix to an old month never outranks a newer month's budget.
    var list = entries.slice().sort(function (a, b) {
      return a.month < b.month ? -1 : a.month > b.month ? 1 : a.ts - b.ts;
    });

    // One month's budget, from the budget carried in and that month's own entries.
    function monthCore(m) {
      var budget = 0, has = false;
      list.forEach(function (e) { if (e.kind === 'budget_set' && e.month < m) { budget = e.amount; has = true; } });
      var added = 0, spent = 0, loanIn = 0, dueOut = 0, investMonth = 0;
      list.forEach(function (e) {
        if (e.month !== m) return;
        if (e.kind === 'budget_set') { budget = e.amount; has = true; added = 0; }
        else if (e.kind === 'budget_add') { budget += e.amount; added += e.amount; has = true; }
        else if (e.kind === 'expense') spent += e.amount;
        else if (e.kind === 'invest') investMonth += e.amount;
        // A balance fixed by hand is a correction, not money in or out this month.
        else if (e.kind === 'loan' && e.label !== 'Adjusted by hand') loanIn += e.amount;
        else if (e.kind === 'due' && e.label !== 'Adjusted by hand') dueOut += e.amount;
      });
      var total = budget + loanIn - dueOut;
      return { base: budget, hasBudget: has || loanIn !== 0 || dueOut !== 0, added: added, spent: spent,
               loanIn: loanIn, dueOut: dueOut, investMonth: investMonth, budget: total, remaining: total - spent };
    }

    // Leftovers of the months before this one, each moved into the month after it.
    var leftovers = [], seen = {};
    list.forEach(function (e) {
      if (e.month >= monthKey || seen[e.month]) return;
      seen[e.month] = true;
      var c = monthCore(e.month), to = nextMonth(e.month);
      if (c.hasBudget && r2(c.remaining) > 0 && to <= monthKey) leftovers.push({ from: e.month, to: to, amount: r2(c.remaining) });
    });

    var cur = monthCore(monthKey);
    var investTotal = 0, pots = { loan: [0, 0], due: [0, 0], save: [0, 0] };   // [all time up to this month, this month]
    list.forEach(function (e) {
      if (e.month > monthKey) return;
      if (e.kind === 'invest') investTotal += e.amount;
      if (pots[e.kind]) {
        pots[e.kind][0] += e.amount;
        if (e.month === monthKey) pots[e.kind][1] += e.amount;
      }
    });
    var carryIn = null;
    leftovers.forEach(function (l) {
      pots.save[0] += l.amount;
      if (l.to === monthKey) { pots.save[1] += l.amount; carryIn = l; }
    });
    return {
      hasBudget: cur.hasBudget, budget: r2(cur.budget), baseBudget: r2(cur.base), added: r2(cur.added),
      loanIn: r2(cur.loanIn), dueOut: r2(cur.dueOut), spent: r2(cur.spent), remaining: r2(cur.remaining),
      investMonth: r2(cur.investMonth), investTotal: r2(investTotal),
      loanTotal: r2(pots.loan[0]), loanMonth: r2(pots.loan[1]),
      dueTotal: r2(pots.due[0]), dueMonth: r2(pots.due[1]),
      saveTotal: r2(pots.save[0]), saveMonth: r2(pots.save[1]),
      carryIn: carryIn, leftovers: leftovers
    };
  }

  // First amount in a free-text box ("1,500", "৳২০০", "8k", "eight thousand"); null if none.
  function amount(text) {
    var n = findNumbers(normalize(text));
    return n.length ? n[0].v : null;
  }

  var api = { parse: parse, summarize: summarize, normalize: normalize, amount: amount, nextMonth: nextMonth };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TakaParser = api;
})(this);
