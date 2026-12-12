// Identity engine: finds names and companies that freelancers mention in
// their feedback ABOUT the client. Rule-based, no AI, no network.
//
// Input:  history.items from content.js
// Output: { people, companies, stats, verdict }
//
// Rules that matter:
// - Only item.feedbackToClient.text is used (freelancer -> client).
//   Text the client wrote about freelancers names freelancers, not the client.
// - Duplicate review texts are skipped (content.js marks them).
// - A name counts once per freelancer, however often that freelancer repeats it.
// - Nothing is ever "confirmed" from reviews alone; the best level is "strong".

(function (root) {
  "use strict";

  const STOP = new Set(`
    i i'm i've i'd i'll he she they we you it his her their our my your its him them us me
    the a an this that these those there here what which who whom whose when where why how
    great good very excellent amazing awesome nice best better highly fantastic outstanding super
    wonderful perfect fun kind smooth clear quick fast prompt responsive helpful friendly polite
    patient understanding cooperative responsible solid top lovely pleasant brilliant exceptional
    thanks thank thx cheers kudos glad happy pleasure looking hope hoping hopefully would will
    definitely definately easy really such client clients project projects team job jobs work working
    worked upwork ended just simply again always communication professional recommended recommend
    overall absolutely enjoyed love loved lots many much can could should also and but so if as in on
    for with to of not no yes all everything look long go hi hello dear mr mrs ms sir madam
    was is has had have be been being do did does done made make
    one two three five stars star a+ a++ english us usa uk
    january february march april may june july august september october november december
    jan feb mar apr jun jul aug sep sept oct nov dec
    monday tuesday wednesday thursday friday saturday sunday
    god lord sir
    payment payments expectations expectation contract contracts deadline deadlines requirements
    instructions feedback scope budget task tasks nothing experience process quality response
    support guidance details timeline collaboration closing interacting excelente gracias muchas
    merci danke wishing appreciate appreciated
  `.split(/\s+/).filter(Boolean));

  // Words that make a "name" an organisation: "Savvy Programmers", "Acme Studio".
  const ORG_WORDS = new Set(`
    programmers developers designers coders engineers writers creatives experts
    solutions agency media group team labs studio studios digital
    marketing consulting partners ventures holdings technologies tech inc llc ltd company corp
    school academy clinic publishing productions services systems software
  `.split(/\s+/).filter(Boolean));
  // A company name made only of these words is too generic to report ("Digital Agency").
  const GENERIC_ORG = new Set([...ORG_WORDS, ..."a an the our my his her their tiny small big large local new online"
    .split(" ")]);

  // Product, tool and platform names that look like proper nouns.
  const TECH = new Set(`
    wordpress woocommerce elementor shopify flutter dart firebase figma react laravel php python
    javascript typescript node nodejs google facebook instagram linkedin youtube tiktok twitter zoho
    crm seo api ai chatgpt openai claude excel word powerpoint canva photoshop illustrator zoom slack
    trello asana github android ios apple iphone microsoft amazon aws hubspot webflow wix squarespace
    zapier airtable notion stripe paypal mailchimp klaviyo gohighlevel bubble docker kotlin swift java
    vue angular next nuxt tailwind bootstrap jquery mysql mongodb postgres sql html css figjam adobe
    premiere aftereffects davinci unity unreal blender etsy ebay walmart fiverr whatsapp telegram
    discord gmail outlook teams dropbox drive sheets docs xero quickbooks salesforce magento
  `.split(/\s+/).filter(Boolean));

  const ROLE_RE =
    /\b(project manager|product manager|account manager|manager|pm|owner|ceo|cto|founder|co-founder|director|recruiter|assistant|team lead|hr|boss|supervisor)\b/i;

  // Tool and platform sites: naming them says nothing about the client.
  const BLOCKED_DOMAINS = new Set(`
    upwork.com google.com gmail.com youtube.com facebook.com instagram.com linkedin.com make.com
    zapier.com shopify.com wix.com wordpress.com wordpress.org squarespace.com webflow.com canva.com
    fiverr.com amazon.com github.com notion.so airtable.com hubspot.com gohighlevel.com bubble.io
  `.split(/\s+/).filter(Boolean));

  const ci = (w) => `[${w[0].toUpperCase()}${w[0].toLowerCase()}]${w.slice(1)}`;
  const NAME = "([A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)?(?: [A-Z][a-z]+)?)";

  // Cue patterns: a name in one of these positions is very likely a person.
  const CUES = [
    ["work-with", new RegExp(`\\b(?:${ci("work")}(?:ing|ed)?|${ci("collaborat")}(?:e|ing|ed)|${ci("deal")}(?:ing)?|${ci("partner")}(?:ing|ed)?)\\s+(?:with|for|under)\\s+${NAME}`, "g")],
    ["thanks", new RegExp(`\\b(?:${ci("thanks")}|${ci("thank")} you|${ci("thx")}|${ci("cheers")}|${ci("kudos")})(?:\\s+(?:so much|a lot))?(?:\\s+to)?,?\\s+${NAME}`, "g")],
    ["greeting", new RegExp(`\\b(?:${ci("hi")}|${ci("hello")}|${ci("dear")}|Mr\\.?|Mrs\\.?|Ms\\.?)\\s+${NAME}`, "g")],
    ["role", new RegExp(`\\b(?:client|manager|owner|CEO|founder|boss|PM)\\s*,?\\s+${NAME}`, "g")],
    ["possessive", new RegExp(`${NAME}(?:'s|’s)\\s+(?:team|company|business|project|vision|guidance|instructions|feedback|direction)`, "g")],
    ["and-team", new RegExp(`${NAME}\\s+(?:and|&)\\s+(?:his|her|their|the)\\s+(?:\\w+\\s+)?team`, "g")],
    // "with X and ...", "with X." and Spanish/French/German "con/avec/mit X".
    ["with", new RegExp(`\\b(?:with|con|avec|mit)\\s+(?:(?:him|her|them)\\s+and\\s+)?${NAME}(?=\\s+(?:and|&|on|in|again|for|from|at|throughout|y|et|und)\\b|\\s*[,.!?;)]|\\s*$)`, "g")],
    ["thanks", new RegExp(`\\b(?:${ci("gracias")}|${ci("merci")}|${ci("danke")})(?:\\s+a)?,?\\s+${NAME}`, "g")],
  ];
  // "Arbor is a nice place to work" -> company, not a person.
  const COMPANY_IS = new RegExp(`^${NAME}\\s+(?:is|was)\\s+(?:a|an|the)\\s+(?:\\w+\\s+){0,3}(?:company|place|agency|business|firm|startup|organi[sz]ation|brand|platform|marketplace|school|clinic|store|shop|employer)\\b`);
  // Sentence-initial subject: "Terry is ...", "Sarah provided ..."
  const SUBJECT = new RegExp(`^${NAME}\\s+(?:is|was|has|had|always|really|provided|gave|did|knows|made|explained|communicates|communicated|clearly|truly|went)\\b`);

  const COMPANY_SUFFIX =
    /\b((?:[A-Z][\w&'-]*\s){0,3}[A-Z][\w&'-]*\s(?:Inc|LLC|Ltd|Limited|Group|Agency|Media|Marketing|Studios?|Labs|Solutions|Technologies|Consulting|Partners|Ventures|Holdings|Digital|Corp|Corporation|Company))\b\.?/g;
  const CAMEL = /\b[A-Z][a-z]+(?:[A-Z][a-z0-9]+)+(?:-[A-Z][A-Za-z0-9]+)*\b/g;
  const DOMAIN = /\b([a-z0-9][a-z0-9-]*\.(?:com|net|org|io|co|ai|app|dev|biz|us|uk|ca|au|store|shop|agency|studio|tech))\b/gi;
  const TEAM_OF = /\b(?:team|folks|people|staff|everyone) (?:at|from) ([A-Z][\w&-]+(?: [A-Z][\w&-]+){0,2})/g;
  const X_TEAM = /\b([A-Z][\w&-]+(?: [A-Z][\w&-]+){0,2}) team\b/g;

  const LEVELS = ["weak", "possible", "strong"];

  // ---------- helpers ----------
  const lower = (s) => s.toLowerCase();
  const isStop = (w) => {
    const l = lower(w).replace(/['’]s$/, "");
    return STOP.has(lower(w)) || STOP.has(l) || TECH.has(l);
  };
  const isOrgName = (name) => name.split(" ").some((w) => ORG_WORDS.has(lower(w)));
  const isGenericOrg = (name) => name.split(/[\s-]+/).every((w) => GENERIC_ORG.has(lower(w)));

  // Trim stop-words off a captured name; null if nothing name-like is left.
  function cleanName(raw) {
    const words = raw.split(" ");
    if (isStop(words[0]) || words[0].length < 2 || /['’]s$/.test(words[0])) return null;
    const kept = [words[0]];
    for (const w of words.slice(1)) {
      if (isStop(w)) break;
      kept.push(w);
    }
    return kept.join(" ");
  }

  function sentences(text) {
    return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  }

  function years(period) {
    const ys = (period || "").match(/\d{4}/g);
    return ys ? ys.map(Number) : [];
  }

  function firstToken(name) {
    return name ? lower(name.split(/[\s.]/)[0]) : null;
  }

  function levelFrom(n, anchored) {
    if (n >= 3 && anchored) return "strong";
    if ((n === 2 && anchored) || n >= 3) return "possible";
    return "weak";
  }

  function downgrade(level) {
    return LEVELS[Math.max(0, LEVELS.indexOf(level) - 1)];
  }

  // ---------- main ----------
  function analyze(items, opts) {
    opts = opts || {};
    items = Array.isArray(items) ? items : [];
    const reviews = items
      .map((it, idx) => ({ it, idx, text: it.feedbackToClient && it.feedbackToClient.text }))
      .filter((r) => r.text && !(r.it.feedbackToClient.duplicate));

    const freelancerFirst = new Set(items.map((i) => firstToken(i.freelancer)).filter(Boolean));

    const people = new Map(); // key -> record
    const companies = new Map();

    function evidenceOf(r, sentence) {
      return {
        quote: sentence,
        reviewer: r.it.freelancer || null,
        period: r.it.period || null,
        jobTitle: r.it.title || null,
      };
    }

    function addPerson(name, r, sentence, cue) {
      if (isOrgName(name)) {
        if (name.includes(" ")) addCompany(name, "named", r, sentence);
        return;
      }
      const key = firstToken(name);
      if (!key || key === firstToken(r.it.freelancer)) return; // freelancer naming themself
      let p = people.get(key);
      if (!p) {
        p = { forms: new Map(), reviewers: new Map(), cues: new Set(), roleHints: new Set(), years: [] };
        people.set(key, p);
      }
      p.forms.set(name, (p.forms.get(name) || 0) + 1);
      if (cue) p.cues.add(cue);
      const role = sentence.match(ROLE_RE);
      if (role) p.roleHints.add(lower(role[1]));
      const rk = r.it.freelancer || `#${r.idx}`;
      if (!p.reviewers.has(rk)) p.reviewers.set(rk, evidenceOf(r, sentence));
      p.years.push(...years(r.it.period));
    }

    function addCompany(name, kind, r, quote) {
      const key = lower(name).replace(/[^a-z0-9]+/g, "");
      if (!key || key.length < 3 || isGenericOrg(name) || isStop(name)) return;
      let c = companies.get(key);
      if (!c) {
        c = { name, kinds: new Set(), sources: new Map() };
        companies.set(key, c);
      }
      c.kinds.add(kind);
      const sk = `${r.idx}`;
      if (!c.sources.has(sk)) {
        c.sources.set(sk, { quote, reviewer: r.it.freelancer || null, period: r.it.period || null, jobTitle: r.it.title || null, from: kind });
      }
    }

    // People and companies in review text.
    const unanchored = [];
    for (const r of reviews) {
      for (const s of sentences(r.text)) {
        const found = new Set();
        const coIs = s.match(COMPANY_IS);
        if (coIs && !isStop(coIs[1])) {
          addCompany(coIs[1], "named", r, s);
          found.add(firstToken(coIs[1]));
        }
        for (const [cue, re] of CUES) {
          re.lastIndex = 0;
          let m;
          while ((m = re.exec(s))) {
            const n = cleanName(m[1]);
            if (n) {
              addPerson(n, r, s, cue);
              found.add(firstToken(n));
            }
          }
        }
        const sm = !coIs && s.match(SUBJECT);
        if (sm) {
          const n = cleanName(sm[1]);
          if (n) {
            addPerson(n, r, s, "subject");
            found.add(firstToken(n));
          }
        }
        // Capitalised words mid-sentence: kept aside, used only if the same
        // name is cued somewhere else, or named by 2+ freelancers.
        const words = s.split(/\s+/);
        const bare = (x) => (x || "").replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, "").replace(/(?:'s|’s)$/, "");
        const nameLike = (w) => /^[A-Z][a-z]{2,}$/.test(w) && !isStop(w) && !ORG_WORDS.has(lower(w));
        for (let i = 1; i < words.length; i++) {
          const w = bare(words[i]);
          if (!nameLike(w)) continue;
          if (found.has(lower(w))) {
            if (nameLike(bare(words[i + 1]))) i++; // surname of a name already found
            continue;
          }
          // "Tony Succar": keep first + last together (no punctuation between).
          const next = bare(words[i + 1]);
          if (nameLike(next) && /[A-Za-z]$/.test(words[i]) && !ORG_WORDS.has(lower(next))) {
            unanchored.push({ name: `${w} ${next}`, r, s });
            i++;
          } else {
            unanchored.push({ name: w, r, s });
          }
        }

        COMPANY_SUFFIX.lastIndex = 0;
        let m;
        while ((m = COMPANY_SUFFIX.exec(s))) {
          const parts = m[1].split(" ");
          while (parts.length > 1 && isStop(parts[0])) parts.shift();
          if (parts.length > 1) addCompany(parts.join(" "), "named", r, s);
        }
        CAMEL.lastIndex = 0;
        while ((m = CAMEL.exec(s))) if (!isStop(m[0])) addCompany(m[0], "named", r, s);
        DOMAIN.lastIndex = 0;
        while ((m = DOMAIN.exec(s))) if (!BLOCKED_DOMAINS.has(lower(m[1]))) addCompany(lower(m[1]), "website", r, s);
        for (const re of [TEAM_OF, X_TEAM]) {
          re.lastIndex = 0;
          while ((m = re.exec(s))) {
            const n = m[1].split(" ").filter((w) => !isStop(w)).join(" ");
            if (n && !people.has(firstToken(n))) addCompany(n, "team", r, s);
          }
        }
      }
    }

    // Websites named in the client's past job titles (project sites, often the client's own).
    items.forEach((it, idx) => {
      if (!it.title) return;
      DOMAIN.lastIndex = 0;
      let m;
      while ((m = DOMAIN.exec(it.title))) {
        if (!BLOCKED_DOMAINS.has(lower(m[1]))) addCompany(lower(m[1]), "job-title", { it, idx }, it.title);
      }
    });

    // Company the client names in this job post ("Company: Acme, Inc.").
    // The client's own words, so this is the strongest company source.
    const post = typeof opts.jobDescription === "string" ? opts.jobDescription.slice(0, 15000) : "";
    if (post) {
      const ctx = { it: { title: "This job post", freelancer: null, period: null }, idx: "post" };
      const dotted = (n) => n.replace(/\b(Inc|Ltd|Corp|Pty)$/, "$1.");
      const tidy = (n) => dotted(n.replace(/[™®©]/g, "").replace(/^(?:our|the|we are|at)\s+/i, "").replace(/[\s,.;:–—-]+$/, "").trim());
      const lineOf = (i) => post.slice(post.lastIndexOf("\n", i) + 1, (post.indexOf("\n", i) + 1 || post.length + 1) - 1).trim().slice(0, 200);
      let m;
      const LABEL = /(?:^|\n)[ \t]*(?:company(?: name)?|organi[sz]ation|business(?: name)?|brand|agency)[ \t]*:[ \t]*([^\n|]{2,80})/gi;
      while ((m = LABEL.exec(post))) {
        const n = tidy(m[1].split(/\s+[–—]\s+|\s+-\s+|\s*\(/)[0]);
        if (n.length >= 3 && /[A-Z]/.test(n)) addCompany(n, "job-post", ctx, lineOf(m.index + 1));
      }
      const LEGAL = /\b((?:[A-Z][\w&'-]*\s){0,3}[A-Z][\w&'-]*),?\s+(Inc|LLC|L\.L\.C|Ltd|Limited|GmbH|Corp|Corporation|PLC|Pty)\b\.?/g;
      while ((m = LEGAL.exec(post))) {
        const parts = m[1].split(" ");
        while (parts.length > 1 && isStop(parts[0])) parts.shift();
        if (!isStop(parts[0])) addCompany(dotted(`${parts.join(" ")}, ${m[2]}`), "job-post", ctx, lineOf(m.index));
      }
      DOMAIN.lastIndex = 0;
      while ((m = DOMAIN.exec(post))) {
        if (!BLOCKED_DOMAINS.has(lower(m[1])) && !/@/.test(post[m.index - 1] || "")) addCompany(lower(m[1]), "job-post", ctx, lineOf(m.index));
      }
    }

    // Unanchored mentions: attach to cued names, or keep if 2+ freelancers use them.
    const loose = new Map();
    for (const u of unanchored) {
      const key = firstToken(u.name);
      if (people.has(key)) addPerson(u.name, u.r, u.s, null);
      else {
        if (!loose.has(key)) loose.set(key, []);
        loose.get(key).push(u);
      }
    }
    for (const [, list] of loose) {
      const who = new Set(list.map((u) => u.r.it.freelancer || `#${u.r.idx}`));
      if (who.size >= 2 && !companies.has(lower(list[0].name).replace(/[^a-z0-9]+/g, ""))) {
        for (const u of list) addPerson(u.name, u.r, u.s, null);
      }
    }

    // Nicknames: "Alex" and "Alexander", "Josh" and "Joshua" are one person.
    const keys = [...people.keys()].sort((a, b) => a.length - b.length);
    for (const short of keys) {
      if (short.length < 3 || !people.has(short)) continue;
      const long = keys.find((k) => k !== short && k.startsWith(short) && people.has(k));
      if (!long) continue;
      const a = people.get(short);
      const b = people.get(long);
      for (const [f, n] of a.forms) b.forms.set(f, (b.forms.get(f) || 0) + n);
      for (const [rk, e] of a.reviewers) if (!b.reviewers.has(rk)) b.reviewers.set(rk, e);
      for (const c of a.cues) b.cues.add(c);
      for (const h of a.roleHints) b.roleHints.add(h);
      b.years.push(...a.years);
      people.delete(short);
    }

    // ---------- score ----------
    const textReviews = reviews.length;
    // "Working with Acme Media" makes "Acme Media" look like a person. Drop a
    // person whose words all belong to one company name, unless more
    // freelancers name the person than name the company.
    const companyWords = [...companies.values()].map((c) => ({
      words: new Set(lower(c.name).split(/[^a-z0-9]+/).filter(Boolean)),
      sources: c.sources.size,
    }));
    const isCompanyPart = (p) =>
      [...p.forms.keys()].every((form) => {
        const ws = lower(form).split(/\s+/);
        return companyWords.some((c) => ws.every((w) => c.words.has(w)) && p.reviewers.size <= c.sources);
      });

    const peopleOut = [...people.values()]
      .filter((p) => !isCompanyPart(p))
      .map((p) => {
        const forms = [...p.forms.entries()].sort((a, b) => b[0].split(" ").length - a[0].split(" ").length || b[1] - a[1]);
        const name = forms[0][0];
        const n = p.reviewers.size;
        const anchored = p.cues.size > 0;
        let confidence = levelFrom(n, anchored);
        const notes = [];
        if (!anchored) notes.push("Only appears as a capitalised word, never in a phrase like 'working with X'.");
        if (freelancerFirst.has(firstToken(name))) {
          // Only matters when evidence is thin; 5+ independent mentions outweigh it.
          if (n < 5) confidence = downgrade(confidence);
          notes.push("A freelancer in this history has the same first name.");
        }
        const ys = p.years.filter(Boolean);
        return {
          name,
          variants: forms.map((f) => f[0]),
          freelancers: n,
          shareOfReviews: textReviews ? Math.round((n / textReviews) * 100) : 0,
          confidence,
          cues: [...p.cues],
          roleHints: [...p.roleHints],
          firstSeen: ys.length ? Math.min(...ys) : null,
          lastSeen: ys.length ? Math.max(...ys) : null,
          notes,
          evidence: [...p.reviewers.values()],
        };
      })
      .sort((a, b) => LEVELS.indexOf(b.confidence) - LEVELS.indexOf(a.confidence) || b.freelancers - a.freelancers);

    const companiesOut = [...companies.values()]
      .map((c) => {
        const n = c.sources.size;
        const fromReviews = [...c.sources.values()].filter((s) => s.from !== "job-title" && s.from !== "job-post").length;
        const inPost = c.kinds.has("job-post");
        let confidence = n >= 3 ? "strong" : n === 2 ? "possible" : "weak";
        const notes = [];
        if (inPost) {
          confidence = "strong";
          notes.push("Named by the client in this job post.");
        } else if (!fromReviews) {
          if (confidence === "strong") confidence = "possible";
          notes.push("Only seen in job titles: may be a project site rather than the client's company.");
        }
        return { name: c.name, kinds: [...c.kinds], sources: n, confidence, notes, evidence: [...c.sources.values()] };
      })
      .sort((a, b) =>
        (b.kinds.includes("job-post") - a.kinds.includes("job-post")) ||
        LEVELS.indexOf(b.confidence) - LEVELS.indexOf(a.confidence) || b.sources - a.sources);

    const top = peopleOut[0];
    let verdict;
    if (!textReviews) verdict = "No written feedback about this client was loaded, so no identity can be suggested.";
    else if (top && top.confidence === "strong")
      verdict = `Likely contact: ${top.name} (named by ${top.freelancers} of ${textReviews} freelancers who wrote feedback).`;
    else if (top)
      verdict = `No strong match. Best lead: ${top.name} (${top.confidence}, ${top.freelancers} freelancer${top.freelancers > 1 ? "s" : ""}).`;
    else verdict = `No names found in ${textReviews} written review${textReviews > 1 ? "s" : ""}.`;

    return {
      people: peopleOut,
      companies: companiesOut,
      stats: {
        historyItems: items.length,
        reviewsUsed: textReviews,
        duplicatesSkipped: items.filter((i) => i.feedbackToClient && i.feedbackToClient.duplicate).length,
      },
      verdict,
    };
  }

  const api = { analyze };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Entities = api;
})(typeof self !== "undefined" ? self : this);
