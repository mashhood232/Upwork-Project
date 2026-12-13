// Client signals, computed by fixed rules from data already on the job page
// (no AI, no guessing). Every signal carries the numbers or quote behind it.
//   risk(data)      -> client risk level + reasons
//   hiring(data)    -> what this client usually pays / how they hire
//   checklist(job)  -> what the job post asks a proposal to include
// data = the object content.js returns ({ job, client, history: { items } }).

(function (root) {
  "use strict";

  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const money = (n) =>
    n == null ? "–" : n >= 1000 ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : `$${n >= 100 ? Math.round(n) : n.toFixed(n % 1 ? 2 : 0)}`;
  const pct = (x) => `${Math.round(x * 100)}%`;

  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }
  const sortNums = (xs) => xs.filter((x) => num(x) != null).sort((a, b) => a - b);

  // ---------- 1. risk ----------
  // Phrases freelancers use when a client was hard to work with.
  const RED_FLAGS = [
    ["payment", /\b(?:did(?:n'?t| not) pay|never paid|refused to pay|won'?t pay|not paid|unpaid|withheld payment|payment issues?|didn'?t release|refused to release|asked for a refund|chargeback)\b/i],
    ["scope", /\b(?:scope creep|kept (?:adding|changing)|changed (?:the )?requirements|moving goalposts?|outside (?:the )?scope|beyond (?:the )?scope|extra work (?:without|for free))\b/i],
    ["communication", /\b(?:unresponsive|stopped responding|never responded|disappeared|ghosted|hard to reach|slow to respond|poor communication|lack of communication)\b/i],
    ["attitude", /\b(?:rude|disrespectful|unprofessional|micromanag\w*|abusive|toxic|yell\w*|threaten\w*)\b/i],
    ["low pay", /\b(?:lowball\w*|low ?ball\w*|underpa(?:id|ys?)|very low (?:rate|pay|budget)|pays? (?:very )?(?:little|poorly)|cheap(?:skate)?)\b/i],
    ["warning", /\b(?:avoid (?:this|him|her|them)|beware|stay away|be careful|waste of (?:my )?time|not recommended|would not recommend|wouldn'?t recommend|do not recommend|don'?t recommend|dispute)\b/i],
    ["requirements", /\b(?:unclear (?:requirements|instructions)|vague (?:requirements|instructions)|didn'?t know what (?:he|she|they) wanted)\b/i],
  ];
  // "no scope creep", "never unresponsive", "not rude at all" are praise.
  const NEGATED = /\b(?:no|never|not|without|zero|nothing)\s+(?:\w+\s+){0,1}$/i;

  function redFlagsIn(items) {
    const out = [];
    for (const it of items) {
      const fc = it.feedbackToClient;
      if (!fc || !fc.text || fc.duplicate) continue;
      const kinds = new Set(); // one flag per complaint type per review
      for (const s of fc.text.split(/(?<=[.!?])\s+/)) {
        for (const [kind, re] of RED_FLAGS) {
          const m = s.match(re);
          if (!m) continue;
          const before = s.slice(0, m.index);
          if (NEGATED.test(before) && !/^(?:did|never paid|not paid)/i.test(m[0])) continue;
          if (kinds.has(kind)) break;
          kinds.add(kind);
          out.push({ kind, quote: s.trim(), reviewer: it.freelancer || null, period: it.period || null, rating: fc.rating ?? null });
          break;
        }
      }
    }
    return out;
  }

  function risk(data) {
    const c = (data && data.client) || {};
    const items = (data && data.history && data.history.items) || [];
    const signals = []; // { tone: good|bad|info, text, detail, points }
    const add = (tone, points, text, detail, evidence) => signals.push({ tone, points, text, detail: detail || null, evidence: evidence || [] });

    // Payment method
    if (c.paymentVerified === false) add("bad", 35, "Payment method not verified", "Upwork has not confirmed this client can pay.");
    else if (c.paymentVerified) add("good", 0, "Payment method verified");

    // Money already spent
    const spent = num(c.spentAmount);
    if (spent != null) {
      if (spent === 0) add("bad", 15, "Has never paid a freelancer on Upwork", "Total spent is $0.");
      else if (spent < 500) add("info", 5, `Small spending history (${money(spent)})`);
      else if (spent >= 10000) add("good", 0, `Has spent ${money(spent)} on Upwork`);
    }

    // Hire rate: jobs with a hire / jobs posted (open jobs can't have hired yet)
    const posted = num(c.jobsPostedCount);
    const withHires = num(c.jobsWithHires);
    if (posted != null && withHires != null) {
      const closed = Math.max(posted - (num(c.openJobs) || 0), 0);
      if (closed >= 5) {
        const rate = Math.min(withHires / closed, 1);
        const detail = `${withHires} of ${closed} closed job posts ended in a hire.`;
        if (rate < 0.4) add("bad", 15, `Low hire rate (${pct(rate)})`, detail);
        else if (rate >= 0.7) add("good", 0, `High hire rate (${pct(rate)})`, detail);
        else add("info", 0, `Hire rate ${pct(rate)}`, detail);
      }
    }

    // How freelancers rated this client
    const score = num(c.score);
    const fbCount = num(c.feedbackCount) || 0;
    if (score != null && fbCount >= 3) {
      if (score < 4.0) add("bad", 20, `Low rating from freelancers (${score.toFixed(2)} ★)`, `Average of ${fbCount} reviews.`);
      else if (score < 4.5) add("info", 8, `Mixed rating from freelancers (${score.toFixed(2)} ★)`, `Average of ${fbCount} reviews.`);
      else if (score >= 4.8) add("good", 0, `Freelancers rate this client ${score.toFixed(2)} ★`, `Average of ${fbCount} reviews.`);
    }

    // Individual low ratings (3 stars or less)
    const low = items.filter((i) => i.feedbackToClient && num(i.feedbackToClient.rating) != null && i.feedbackToClient.rating <= 3);
    if (low.length >= 2)
      add("bad", Math.min(4 * low.length, 15), `${low.length} freelancers gave 3 stars or less`, null,
        low.slice(0, 5).map((i) => ({ quote: i.feedbackToClient.text || `(${i.feedbackToClient.rating} ★, no comment)`, reviewer: i.freelancer, period: i.period, rating: i.feedbackToClient.rating })));

    // Complaints in review text
    const flags = redFlagsIn(items);
    const byKind = {};
    for (const f of flags) (byKind[f.kind] = byKind[f.kind] || []).push(f);
    const KIND_TEXT = {
      payment: "Payment complaints in reviews",
      scope: "Scope-creep complaints in reviews",
      communication: "Communication complaints in reviews",
      attitude: "Complaints about the client's behaviour",
      warning: "Freelancers warn others about this client",
      "low pay": "Complaints about low pay",
      requirements: "Unclear-requirements complaints",
    };
    for (const [kind, list] of Object.entries(byKind)) {
      const weight = kind === "payment" || kind === "warning" ? 15 : 8;
      add("bad", Math.min(weight * list.length, 25), `${KIND_TEXT[kind]} (${list.length} review${list.length > 1 ? "s" : ""})`, null, list.slice(0, 5));
    }

    // Pays very low hourly rates
    const avgRate = num(c.avgHourlyPaid);
    if (avgRate != null && avgRate > 0) {
      if (avgRate < 10) add("info", 5, `Pays low hourly rates (avg ${money(avgRate)}/hr)`);
      else if (avgRate >= 40) add("good", 0, `Pays well (avg ${money(avgRate)}/hr)`);
    }

    // Rehires people
    const ids = items.map((i) => i.freelancerId).filter(Boolean);
    if (ids.length >= 5) {
      const counts = new Map();
      for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1);
      const repeat = [...counts.values()].filter((n) => n > 1).length;
      if (repeat >= 2) add("good", 0, `Rehired ${repeat} freelancers`, "Clients who rehire tend to be easier to work with.");
    }

    // New account
    if (c.memberSinceDate) {
      const days = (Date.now() - new Date(c.memberSinceDate)) / 86400000;
      if (days < 60 && !(spent > 0)) add("bad", 10, "New account with no hiring history", `Joined ${Math.round(days)} days ago.`);
    }

    const points = signals.reduce((s, x) => s + x.points, 0);
    const enoughData = fbCount >= 3 || (spent != null && spent >= 500) || items.length >= 3;
    let level = points >= 35 ? "high" : points >= 15 ? "medium" : "low";
    if (c.paymentVerified === false) level = "high";
    if (!enoughData && level === "low") level = "unknown";
    const order = { bad: 0, info: 1, good: 2 };
    signals.sort((a, b) => order[a.tone] - order[b.tone] || b.points - a.points);
    return { level, points, signals, enoughData };
  }

  // ---------- 4. hiring pattern ----------
  const TITLE_STOP = new Set(
    "a an and the for to of in on with my our your need needed needs looking expert experienced help project job work website site i we me us is are be from by at or new long term ongoing quick simple small urgent - & | assistant specialist developer designer freelancer".split(" ")
  );

  function hiring(data) {
    const items = (data && data.history && data.history.items) || [];
    const c = (data && data.client) || {};
    const job = (data && data.job) || {};

    const hourly = items.filter((i) => i.type === "hourly" || (i.type == null && num(i.rate) != null));
    const fixed = items.filter((i) => i.type === "fixed" && num(i.charge) > 0);
    const rates = sortNums(hourly.map((i) => i.rate));
    const fixedAmts = sortNums(fixed.map((i) => i.charge));
    const hours = sortNums(hourly.map((i) => i.hours).filter((h) => h > 0));

    const days = sortNums(
      items
        .filter((i) => i.startDate && i.endDate)
        .map((i) => (new Date(i.endDate) - new Date(i.startDate)) / 86400000)
        .filter((d) => d >= 0)
    );

    const counts = new Map();
    for (const id of items.map((i) => i.freelancerId).filter(Boolean)) counts.set(id, (counts.get(id) || 0) + 1);
    const rehired = [...counts.values()].filter((n) => n > 1);

    const given = sortNums(items.map((i) => i.feedbackToFreelancer && i.feedbackToFreelancer.rating));
    const avgGiven = given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;

    // Recurring words in past job titles = what they usually hire for.
    const wc = new Map();
    for (const i of items) {
      const seen = new Set();
      for (const w of (i.title || "").toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []) {
        const k = w.replace(/\.$/, "");
        if (TITLE_STOP.has(k) || seen.has(k)) continue;
        seen.add(k);
        wc.set(k, (wc.get(k) || 0) + 1);
      }
    }
    const themes = [...wc.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w, n]) => ({ word: w, jobs: n }));

    const rateStats = rates.length
      ? { count: rates.length, median: quantile(rates, 0.5), low: quantile(rates, 0.25), high: quantile(rates, 0.75), min: rates[0], max: rates[rates.length - 1] }
      : null;
    const fixedStats = fixedAmts.length
      ? { count: fixedAmts.length, median: quantile(fixedAmts, 0.5), low: quantile(fixedAmts, 0.25), high: quantile(fixedAmts, 0.75) }
      : null;

    // How this job's budget compares to what they actually paid before.
    let budgetNote = null;
    if (rateStats && job.type === "hourly" && num(job.hourlyMax)) {
      budgetNote =
        job.hourlyMax < rateStats.low
          ? `This job's budget (up to ${money(job.hourlyMax)}/hr) is below what they usually pay.`
          : rateStats.high < (num(job.hourlyMin) || job.hourlyMax)
            ? `This job's budget is above what they usually paid (${money(rateStats.median)}/hr typical).`
            : `This job's budget (${money(job.hourlyMin || job.hourlyMax)}–${money(job.hourlyMax)}/hr) is in line with past hires.`;
    } else if (fixedStats && job.type === "fixed" && num(job.fixedBudget)) {
      budgetNote = `Fixed budget ${money(job.fixedBudget)}; their past fixed-price jobs had a typical value of ${money(fixedStats.median)}.`;
    }

    const req = job.requirements || {};
    return {
      contracts: items.length,
      hourly: rateStats,
      fixed: fixedStats,
      typicalHours: hours.length ? Math.round(quantile(hours, 0.5)) : null,
      typicalDays: days.length ? Math.round(quantile(days, 0.5)) : null,
      rehired: { freelancers: rehired.length, maxTimes: rehired.length ? Math.max(...rehired) : 0, uniqueFreelancers: counts.size },
      avgRatingGiven: avgGiven,
      ratingsGiven: given.length,
      themes,
      budgetNote,
      avgHourlyPaid: num(c.avgHourlyPaid),
      // Only what the job post states about who it wants. Freelancer countries
      // of past hires are not on the page, so they are not shown.
      wants: {
        level: job.level || null,
        minJobSuccess: req.minJobSuccess || null,
        countries: req.countries || [],
        region: req.region || null,
        risingTalent: req.risingTalent ?? null,
        portfolio: !!req.portfolio,
      },
    };
  }

  // ---------- 5. proposal checklist ----------
  const INSTRUCTION =
    /\b(?:please|kindly|make sure|be sure|ensure|you must|must (?:include|have|provide|share|send|mention)|include|mention|share|send|attach|provide|tell (?:me|us)|let (?:me|us) know|list|describe|explain|show (?:me|us)|in your (?:proposal|application|cover letter|bid|response))\b/i;
  const PROPOSAL_WORDS =
    /\b(?:proposal|application|apply|applying|cover letter|bid|portfolio|examples?|samples?|links?|rate|price|quote|availability|available|timeline|time ?frame|estimate|experience|previous work|past work|case stud(?:y|ies)|loom|video|cv|resume|references?|time ?zone|hours)\b/i;
  const KEYWORD =
    /\b(?:start|begin|open)\s+(?:your\s+)?(?:proposal|application|cover letter|response|reply|message|bid)?\s*with\s+(?:the\s+)?(?:word|phrase|keyword|code)?\s*[:\-]?\s*["“'‘]?([A-Za-z0-9][^"”'’.\n]{0,40}?)["”'’]?(?=[\s.,!)]|$)/i;
  const KEYWORD2 = /\b(?:write|type|put|include|use)\s+(?:the\s+)?(?:word|phrase|keyword|code)\s*["“'‘]([^"”'’\n]{1,40})["”'’]/i;

  function sentencesOf(text) {
    return text
      .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
      .map((s) => s.replace(/^[\s•*\-–—·\d.)]+/, "").replace(/\s+/g, " ").trim())
      .filter((s) => s.length >= 8 && s.length <= 300);
  }

  // A heading or lead-in line that introduces what to put in the proposal.
  const APPLY_LEAD =
    /(?:\b(?:to apply|how to apply|when applying|application (?:requirements|instructions|process)|proposal (?:requirements|instructions)|in your (?:proposal|application|cover letter|bid)|(?:applicants?|candidates?|you) (?:must|should) (?:provide|include|submit|send|share)|please (?:include|provide|submit|send|share|answer)|must (?:include|provide)|what to include|submission requirements?)\b.*|^(?:requirements for (?:your )?(?:proposal|application)))\s*:?\s*$/i;
  const HEADING = /^(?:\d+[.)]\s+)?[A-Z][A-Z0-9 &/,'()-]{3,}:?$|^\d+[.)]\s+\S.*$|^#+\s/;

  function applyBlocks(text) {
    const lines = text.split(/\n/).map((l) => l.replace(/^[\s•*\-–—·]+|^\(?[a-z0-9]{1,2}[.)]\s+/i, "").replace(/\s+/g, " ").trim());
    const blocks = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l || l.length > 160 || !APPLY_LEAD.test(l)) continue;
      const out = [];
      let j = i + 1;
      for (; j < lines.length && out.length < 15; j++) {
        const x = lines[j];
        if (!x) continue;
        if (out.length && (HEADING.test(x) || APPLY_LEAD.test(x))) break;
        if (HEADING.test(x) && !/[a-z]/.test(x)) break;
        if (x.length > 220) break; // a paragraph, not a list item
        if (/:$/.test(x) && out.length) break;
        if (!/:$/.test(x)) out.push(x.replace(/[.;]$/, ""));
      }
      if (out.length >= 2) {
        blocks.push({ lead: l, lines: out });
        i = j - 1;
      }
    }
    return blocks;
  }

  function checklist(job) {
    job = job || {};
    const text = job.description || "";
    const items = []; // { kind, text, quote }
    const seen = new Set();
    const push = (kind, t, quote) => {
      const k = (quote || t).toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      items.push({ kind, text: t, quote: quote || null });
    };

    // Secret word / code the client asks for (often used to filter bots).
    const km = text.match(KEYWORD) || text.match(KEYWORD2);
    if (km && km[1] && km[1].trim().length >= 2) {
      const line = sentencesOf(text).find((s) => s.includes(km[1].trim())) || km[0];
      push("keyword", `Start with: "${km[1].trim()}"`, line);
    }

    for (const q of job.questions || []) push("screening", q, null);

    // Lists under "To apply, please include:" / "APPLICATION REQUIREMENTS".
    for (const block of applyBlocks(text)) {
      for (const line of block.lines) push("instruction", line, line);
    }

    for (const s of sentencesOf(text)) {
      if (/\?$/.test(s) && s.length <= 220) push("question", s, s);
      else if (INSTRUCTION.test(s) && PROPOSAL_WORDS.test(s)) push("instruction", s, s);
    }

    const req = job.requirements || {};
    const skills = (job.skills || []).map((s) => (typeof s === "string" ? { name: s, required: false } : s));
    const must = skills.filter((s) => s.required).map((s) => s.name);
    const nice = skills.filter((s) => !s.required).map((s) => s.name);
    if (must.length) push("skills", `Show experience with: ${must.join(", ")}`, null);
    if (nice.length) push("skills", `Nice to have: ${nice.join(", ")}`, null);
    if (req.portfolio) push("requirement", "Portfolio required", null);
    if (req.minJobSuccess) push("requirement", `Job Success Score ${req.minJobSuccess}%+`, null);
    if (req.countries && req.countries.length) push("requirement", `Only freelancers in: ${req.countries.join(", ")}`, null);
    else if (req.region) push("requirement", `Freelancers in ${req.region} preferred`, null);
    if (job.level) push("requirement", `${job.level} level`, null);
    if (job.type === "hourly" && (job.hourlyMin || job.hourlyMax))
      push("requirement", `Hourly budget ${money(job.hourlyMin || job.hourlyMax)}–${money(job.hourlyMax || job.hourlyMin)}`, null);
    if (job.type === "fixed" && job.fixedBudget) push("requirement", `Fixed budget ${money(job.fixedBudget)}`, null);
    if (job.workload) push("requirement", job.workload, null);

    return items.slice(0, 20);
  }

  function proposalRange(n) {
    n = num(n);
    if (n == null) return null;
    if (n < 5) return "Less than 5";
    if (n < 10) return "5 to 10";
    if (n < 15) return "10 to 15";
    if (n < 20) return "15 to 20";
    if (n < 50) return "20 to 50";
    return "50+";
  }

  // Competition on this job right now (from the job's own activity box).
  function competition(job) {
    const a = (job && job.activity) || null;
    if (!a) return null;
    const lastDays = a.lastActive ? (Date.now() - new Date(a.lastActive)) / 86400000 : null;
    const sent = num(a.invitesSent);
    const pending = num(a.invitesPending);
    return {
      // Upwork shows proposals as a range, so we do too.
      proposals: proposalRange(a.applicants),
      interviewing: a.interviewing,
      invitesSent: a.invitesSent,
      invitesPending: a.invitesPending ?? null,
      // Accepted vs declined is locked by Upwork; only their total can be
      // worked out from the visible numbers (sent - pending).
      invitesAnswered: sent != null && pending != null && sent >= pending ? sent - pending : null,
      hired: a.hired,
      lastActive: a.lastActive || null,
      lastActiveDays: lastDays == null ? null : Math.max(0, Math.round(lastDays)),
    };
  }

  // ---------- 5. boost bids ----------
  // The top boosted proposals (rank + Connects) as shown on the job's Apply
  // page, and what it would cost you to reach 1st place or the top 4.
  function boost(job) {
    const b = (job && job.boost) || null;
    const cn = (job && job.connects) || {};
    const required = num(b && b.required) ?? num(cn.required);
    const balance = num(b && b.balance) ?? num(cn.available);
    if (!b) return { known: false, required, balance };
    const bids = (b.bids || []).filter((x) => num(x.connects) != null);
    const top = bids.length ? bids[0].connects : 0;
    const toFirst = b.toRank && b.toRank.rank === 1 ? b.toRank.connects : top + 1;
    // Fewer than 4 boosts: any bid gets you into the top 4.
    const toTop4 = bids.length >= 4 ? bids[3].connects + 1 : 1;
    const total = (n) => (required != null ? required + n : null);
    const can = (n) => (balance != null && total(n) != null ? balance >= total(n) : null);
    const notes = [];
    if (!bids.length) notes.push({ tone: "good", text: "No boosted proposals yet: a small bid puts you in 1st place." });
    else if (bids.length < 4) notes.push({ tone: "good", text: `Only ${bids.length} boosted proposal${bids.length > 1 ? "s" : ""}: any bid puts you in the top 4.` });
    if (top >= 30) notes.push({ tone: "bad", text: `Heavy boosting: 1st place is ${top} Connects, so the client is seeing well-funded competition.` });
    else if (top >= 15) notes.push({ tone: "info", text: `1st place costs ${top} Connects: competition for this job is real.` });
    if (balance != null && required != null && balance < required) notes.push({ tone: "bad", text: `You need ${required} Connects to apply and have ${balance}.` });
    else if (can(toTop4) === false) notes.push({ tone: "bad", text: `Reaching the top 4 costs ${total(toTop4)} Connects in total; you have ${balance}.` });
    else if (can(toFirst) === false) notes.push({ tone: "info", text: `1st place would cost ${total(toFirst)} Connects in total; you have ${balance}.` });
    return {
      known: true, bids, top, required, balance, readAt: b.readAt || null,
      toFirst, toTop4, totalFirst: total(toFirst), totalTop4: total(toTop4),
      canFirst: can(toFirst), canTop4: can(toTop4), notes,
    };
  }

  // ---------- 6. job score + alerts ----------
  // One 0-100 number: is this job worth your Connects? Built only from the
  // parts above, so every point can be traced to a number on the page.
  //   client risk 25 · boost competition 25 · proposals 20 · client activity 15 · freshness 15
  // A part with no data gets half its points and is marked "no data".
  const hoursSince = (iso, now) => (iso ? (now - new Date(iso)) / 3600000 : null);
  const ageText = (hrs) =>
    hrs < 1 ? `${Math.max(1, Math.round(hrs * 60))} min` : hrs < 48 ? `${Math.round(hrs)} h` : `${Math.round(hrs / 24)} days`;

  function jobScore(data, now) {
    now = now || Date.now();
    const job = (data && data.job) || {};
    const c = (data && data.client) || {};
    const parts = [];
    const add = (name, max, pts, why) => parts.push({ name, max, points: pts == null ? Math.round(max / 2) : pts, why, noData: pts == null });

    const r = risk(data);
    add("Client risk", 25,
      { low: 25, medium: 12, high: 0 }[r.level] ?? null,
      r.level === "unknown" ? "Too little history" : `${r.level[0].toUpperCase() + r.level.slice(1)} risk`);

    const bo = boost(job);
    const broke = bo.balance != null && bo.required != null && bo.balance < bo.required;
    add("Boost competition", 25,
      broke ? 0 : !bo.known ? null
        : !bo.bids.length ? 25 : bo.top <= 10 ? 22 : bo.top <= 20 ? 16 : bo.top <= 40 ? 9 : 3,
      broke ? "Not enough Connects"
        : !bo.known ? "Open the job's Apply page to include boost bids"
        : !bo.bids.length ? "No boosted proposals yet" : `1st place bid: ${bo.top} Connects`);

    const comp = competition(job);
    const apps = comp ? num((job.activity || {}).applicants) : null;
    add("Proposals", 20,
      apps == null ? null : apps < 5 ? 20 : apps < 10 ? 16 : apps < 15 ? 12 : apps < 20 ? 9 : apps < 50 ? 5 : 2,
      apps == null ? "Unknown" : `${comp.proposals} proposals`);

    const seen = hoursSince(comp && comp.lastActive, now);
    add("Client activity", 15,
      seen == null ? null : seen <= 24 ? 15 : seen <= 72 ? 10 : seen <= 168 ? 5 : 0,
      seen == null ? "Unknown" : `Viewed ${ageText(seen)} ago`);

    const age = hoursSince(job.postedOn, now);
    add("Freshness", 15,
      age == null ? null : age <= 24 ? 15 : age <= 72 ? 10 : age <= 168 ? 5 : 0,
      age == null ? "Unknown" : `Posted ${ageText(age)} ago`);

    let score = parts.reduce((a, p) => a + p.points, 0);
    const caps = [];
    if (comp && num(comp.hired) > 0) caps.push([10, "Someone is already hired"]);
    if (c.paymentVerified === false) caps.push([30, "Payment not verified"]);
    else if (r.level === "high") caps.push([50, "High-risk client"]);
    const ghost = age != null && age > 14 * 24 && (seen == null || seen > 7 * 24);
    if (ghost) caps.push([30, "Client looks inactive on an old post"]);
    else if (seen != null && seen > 7 * 24) caps.push([50, "Client inactive for over a week"]);
    for (const [cap] of caps) score = Math.min(score, cap);

    // Alerts: time-sensitive things worth acting on now.
    const alerts = [];
    const interviewing = comp ? num(comp.interviewing) : null;
    if (comp && num(comp.hired) > 0) alerts.push({ tone: "bad", text: "Already hired: the client has filled this job." });
    else if (seen != null && seen <= 2 && apps != null && apps < 10 && !interviewing)
      alerts.push({ tone: "good", text: `Hiring now: client active ${ageText(seen)} ago, ${comp.proposals.toLowerCase()} proposals and no interviews yet. Apply soon.` });
    if (age != null && age <= 1) alerts.push({ tone: "good", text: `Fresh post: published ${ageText(age)} ago. Early proposals get read first.` });
    if (ghost)
      alerts.push({ tone: "bad", text: `Likely a ghost job: posted ${ageText(age)} ago and the client hasn't looked in ${seen == null ? "a long time" : ageText(seen)}.` });
    else if (seen != null && seen > 7 * 24 && !(comp && num(comp.hired) > 0))
      alerts.push({ tone: "info", text: `Client hasn't viewed this job for ${ageText(seen)}.` });
    if (comp && num(comp.invitesSent) >= 5 && interviewing === 0 && age != null && age > 72)
      alerts.push({ tone: "info", text: `${comp.invitesSent} invites sent but no interviews after ${ageText(age)}: the client may not be ready to hire.` });
    if (comp && num(comp.invitesSent) >= 5 && interviewing >= 5)
      alerts.push({ tone: "info", text: `Client is mostly interviewing invited freelancers (${comp.invitesSent} invites, ${interviewing} interviews).` });
    if (broke) alerts.push({ tone: "bad", text: `Costs ${bo.required} Connects to apply; you have ${bo.balance}.` });
    else if (bo.known && bo.top >= 30) alerts.push({ tone: "info", text: `Heavy boosting: 1st place bid is ${bo.top} Connects.` });
    if (c.paymentVerified === false) alerts.push({ tone: "bad", text: "Payment method not verified." });

    const verdict = score >= 75 ? "apply" : score >= 55 ? "consider" : score >= 35 ? "weak" : "skip";
    return { score, verdict, parts, caps: caps.map((x) => x[1]), alerts };
  }

  const api = { risk, hiring, checklist, competition, boost, jobScore, redFlagsIn, applyBlocks, money };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Signals = api;
})(typeof self !== "undefined" ? self : this);
