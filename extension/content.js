// Upwork AI Assistant: reads the job page the user has open.
// Selectors were mapped from the live page on 2026-12-09.
//
// Each item in "Client's recent history" has TWO feedbacks:
//   1. freelancer -> client  (first block; text hidden behind "more")
//      This is the ONLY text used for client identity.
//   2. client -> freelancer  (block starting "To freelancer: Name X.")
//      Names here are FREELANCERS, never the client.

(() => {
  if (window.__uaaLoaded) return; // popup injects on every click
  window.__uaaLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const RATING_RE = /Rating is ([\d.]+) out of 5/;
  // Full job page (/jobs/~ID or /jobs/Title_~ID), the slide-over panel
  // in search / Find Work lists (/nx/.../details/~ID), or the job's
  // proposal page (/nx/proposals/job/~ID/apply/).
  const JOB_ID_RE = /(?:\/jobs\/|\/details\/|\/proposals\/job\/)(?:[^/?#]*_)?~(\w+)/;
  const jobIdFromUrl = () => (location.pathname.match(JOB_ID_RE) || [])[1] || null;
  const jobUrl = (id) => (id ? `${location.origin}/jobs/~${id}` : location.origin + location.pathname);
  const onFullJobPage = () => /\/jobs\//.test(location.pathname);

  function historyCard() {
    const t = document.querySelector('[data-cy="work-history-title"]');
    return t ? t.closest(".air3-card") || t.parentElement : null;
  }

  function jobItems() {
    const card = historyCard();
    return card ? [...card.querySelectorAll('[data-cy="job"]')] : [];
  }

  // ---------- job ----------
  function extractJob() {
    const docTitle = document.title.replace(/ - Upwork$/, "");
    const heads = [...document.querySelectorAll("h1, h2, h3, h4")].map((h) => clean(h.innerText));
    const title = heads.find((h) => h && docTitle.startsWith(h)) || heads.find(Boolean) || null;

    const descEl = document.querySelector('[data-test="Description"]');
    const id = jobIdFromUrl();

    return {
      id,
      url: jobUrl(id),
      title,
      description: descEl ? descEl.innerText.trim().slice(0, 15000) : null,
    };
  }

  // ---------- about the client ----------
  function extractClient() {
    const el = document.querySelector('[data-test="about-client-container"]');
    if (!el) return null;
    const t = el.innerText;
    const pick = (re) => {
      const m = t.match(re);
      return m ? m[1].trim() : null;
    };
    return {
      paymentVerified: /Payment method verified/i.test(t),
      rating: pick(RATING_RE),
      reviewCount: pick(/of ([\d,]+) reviews?/),
      totalSpent: pick(/(\$[\d.,]+[KM]?\+?) total spent/),
      hires: pick(/([\d,]+) hires?/),
      jobsPosted: pick(/([\d,]+) jobs? posted/),
      memberSince: pick(/Member since (.+)/),
    };
  }

  // ---------- history ----------
  // Text of an .air3-truncation without its "more"/"less" button.
  function truncText(block) {
    const tr = block.querySelector(".air3-truncation");
    if (!tr) return null;
    const c = tr.cloneNode(true);
    c.querySelectorAll(".air3-truncation-labels, button").forEach((n) => n.remove());
    const s = clean(c.textContent).replace(/^"(.*)"$/, "$1");
    return s || null;
  }

  function ratingOf(block) {
    const m = block.innerText.match(RATING_RE);
    return m ? Number(m[1]) : null;
  }

  // Click every "more" so hidden feedback text is in the DOM.
  async function expandAll() {
    const btns = jobItems()
      .flatMap((j) => [...j.querySelectorAll(".air3-truncation-btn")])
      .filter((b) => clean(b.innerText).toLowerCase() === "more");
    for (const b of btns) b.click();
    if (btns.length) await sleep(800);
    return btns.length;
  }

  function parseItem(j) {
    const main = j.querySelector(".main") || j;
    const blocks = [...main.querySelectorAll(":scope > div")];
    const toFl = blocks.find((b) => /^To freelancer:/.test(clean(b.innerText)));
    const fromFl = blocks.find(
      (b) => b !== toFl && (RATING_RE.test(b.innerText) || /No feedback given/.test(b.innerText))
    );

    let freelancer = null;
    if (toFl) {
      const m = clean(toFl.innerText).match(/^To freelancer:\s*(.+?)(?=\s*Rating is|\s*No feedback given|$)/);
      freelancer = m ? m[1].trim().replace(/\s+\.$/, "") : null; // "Md Khalid ." -> "Md Khalid"
    }
    const side = [...j.children].filter((c) => c !== main).map((c) => clean(c.innerText)).join(" ");

    return {
      title: clean(j.querySelector('[data-cy="job-title"]')?.innerText) || null,
      period: (side.match(/[A-Z][a-z]{2} \d{4}(?: - [A-Z][a-z]{2} \d{4})?/) || [null])[0],
      terms: side || null,
      freelancer, // context only; NOT a client identity candidate
      feedbackToClient: fromFl ? { rating: ratingOf(fromFl), text: truncText(fromFl) } : null,
      feedbackToFreelancer: toFl ? { rating: ratingOf(toFl), text: truncText(toFl) } : null,
    };
  }

  // Clicks the card's own "View more" until it is gone (Upwork shows at most 50).
  async function loadAllHistory() {
    for (let i = 0; i < 12; i++) {
      const card = historyCard();
      const more =
        card &&
        [...card.querySelectorAll("a, button")].find(
          (e) => !e.closest('[data-cy="job"]') && /^view more$/i.test(clean(e.innerText))
        );
      if (!more) break;
      const before = jobItems().length;
      more.click();
      for (let w = 0; w < 10 && jobItems().length === before; w++) await sleep(400);
      if (jobItems().length === before) break; // nothing new loaded
      await sleep(600);
    }
  }

  // ---------- source 1: the page's embedded data (all history items) ----------
  // Upwork's job page ships its state as Nuxt "devalue" JSON in #__NUXT_DATA__:
  // a flat array where objects point at other entries by index.
  function hydrateNuxt(text) {
    const arr = JSON.parse(text);
    const memo = new Map();
    const WRAP = /^(Reactive|ShallowReactive|Ref|ShallowRef|EmptyRef|EmptyShallowRef|NuxtError)$/;
    function hy(i) {
      if (typeof i !== "number") return i;
      if (i < 0) return undefined;
      if (memo.has(i)) return memo.get(i);
      const v = arr[i];
      if (v === null || typeof v !== "object") { memo.set(i, v); return v; }
      if (Array.isArray(v)) {
        if (typeof v[0] === "string" && WRAP.test(v[0])) { const r = hy(v[1]); memo.set(i, r); return r; }
        if (v[0] === "Date") { memo.set(i, v[1]); return v[1]; }
        if (typeof v[0] === "string" && /^(Set|Map|null|RegExp|BigInt)$/.test(v[0])) { memo.set(i, null); return null; }
        const out = [];
        memo.set(i, out);
        for (const x of v) out.push(hy(x));
        return out;
      }
      const o = {};
      memo.set(i, o);
      for (const k in v) o[k] = hy(v[k]);
      return o;
    }
    return hy(0);
  }

  function jobDetailsFrom(doc) {
    const el = doc.querySelector("#__NUXT_DATA__");
    if (!el) return null;
    const root = hydrateNuxt(el.textContent);
    return (root && root.vuex && root.vuex.jobDetails) || null;
  }

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthYear = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : null;
  };

  // The embedded data can be stale after Upwork's in-app navigation, so the
  // job id must match the URL; otherwise re-fetch this same page once.
  async function embeddedJobDetails(jobId) {
    const matches = (jd) => jd && jd.job && jd.job.ciphertext && jobId && jd.job.ciphertext.replace(/^~/, "") === jobId;
    try {
      const jd = jobDetailsFrom(document);
      if (matches(jd)) return jd;
    } catch (_) {}
    try {
      // The job's own page holds its data (in the slide-over, the page
      // behind it belongs to the job list instead).
      const html = await (await fetch(`/jobs/~${jobId}`, { credentials: "include" })).text();
      const jd = jobDetailsFrom(new DOMParser().parseFromString(html, "text/html"));
      if (matches(jd)) return jd;
    } catch (_) {}
    return null;
  }

  function fromEmbedded(jd) {
    const b = jd.buyer || {};
    const st = b.stats || {};
    const loc = b.location || {};
    const company = b.company || {};
    const money = (n) => (typeof n === "number" ? (n >= 1000 ? `$${Math.round(n / 1000)}K` : `$${Math.round(n)}`) : null);
    const items = (jd.workHistory || []).map((x) => {
      const fc = x.feedbackToClient;
      const ff = x.feedback;
      const start = monthYear(x.startDate);
      const end = monthYear(x.endDate);
      return {
        title: (x.jobInfo && x.jobInfo.title) || null,
        period: start ? (end && end !== start ? `${start} - ${end}` : start) : null,
        status: x.status || null,
        terms: typeof x.totalCharge === "number" ? `$${x.totalCharge.toFixed(2)}` : null,
        freelancer: x.contractorInfo && x.contractorInfo.contractorName
          ? x.contractorInfo.contractorName.replace(/\s+\.$/, "")
          : null,
        feedbackToClient: fc ? { rating: fc.score ?? null, text: clean(fc.comment) || null } : null,
        feedbackToFreelancer: ff ? { rating: ff.score ?? null, text: clean(ff.comment) || null } : null,
        // numbers for the hiring-pattern view
        type: x.jobInfo && x.jobInfo.type === 1 ? "fixed" : x.jobInfo && x.jobInfo.type === 2 ? "hourly" : null,
        rate: x.rate && typeof x.rate.amount === "number" && x.rate.amount > 0 ? x.rate.amount : null,
        hours: typeof x.totalHours === "number" ? Math.round(x.totalHours) : null,
        charge: typeof x.totalCharge === "number" ? x.totalCharge : null,
        freelancerId: (x.contractorInfo && x.contractorInfo.ciphertext) || null,
        startDate: x.startDate || null,
        endDate: x.endDate || null,
      };
    });
    const j = jd.job || {};
    return {
      job: {
        id: (j.ciphertext || "").replace(/^~/, "") || null,
        url: jobUrl((j.ciphertext || "").replace(/^~/, "")),
        title: j.title || null,
        description: j.description ? String(j.description).slice(0, 15000) : null,
        type: j.type === 1 ? "fixed" : j.type === 2 ? "hourly" : null,
        fixedBudget: j.type === 1 && j.budget && j.budget.amount > 0 ? j.budget.amount : null,
        hourlyMin: (j.extendedBudgetInfo && j.extendedBudgetInfo.hourlyBudgetMin) || null,
        hourlyMax: (j.extendedBudgetInfo && j.extendedBudgetInfo.hourlyBudgetMax) || null,
        level: ({ 1: "Entry", 2: "Intermediate", 3: "Expert" })[j.contractorTier] || null,
        duration: j.durationLabel || null,
        workload: j.workload || null,
        postedOn: j.postedOn || null,
        questions: (Array.isArray(j.questions) ? j.questions : [])
          .map((q) => clean(typeof q === "string" ? q : q && (q.question || q.text || q.label)))
          .filter(Boolean),
        skills: (() => {
          const sands = jd.sands || {};
          const flat = [...(sands.ontologySkills || []).flatMap((g) => (g && g.children) || []), ...(sands.additionalSkills || [])];
          const seen = new Set();
          return flat
            .map((sk) => ({ name: clean(sk && sk.name), required: sk && sk.relevance === "MANDATORY" }))
            .filter((sk) => sk.name && !seen.has(sk.name.toLowerCase()) && seen.add(sk.name.toLowerCase()));
        })(),
        activity: j.clientActivity
          ? {
              applicants: j.clientActivity.totalApplicants ?? null,
              interviewing: j.clientActivity.totalInvitedToInterview ?? null,
              invitesSent: j.clientActivity.invitationsSent ?? null,
              invitesPending: j.clientActivity.unansweredInvites ?? null,
              hired: j.clientActivity.totalHired ?? null,
              lastActive: j.clientActivity.lastBuyerActivity || null,
            }
          : null,
        connects: jd.connects
          ? {
              required: typeof jd.connects.requiredConnects === "number" ? jd.connects.requiredConnects : null,
              available: typeof jd.connects.availableConnects === "number" ? jd.connects.availableConnects : null,
            }
          : null,
        requirements: j.qualifications
          ? {
              minJobSuccess: j.qualifications.minJobSuccessScore || null,
              countries: Array.isArray(j.qualifications.countries) ? j.qualifications.countries : [],
              region: (j.qualifications.location && j.qualifications.location.worldRegion) || null,
              englishLevel: j.qualifications.prefEnglishSkill || null,
              risingTalent: j.qualifications.risingTalent ?? null,
              portfolio: !!j.qualifications.shouldHavePortfolio,
            }
          : null,
      },
      client: {
        paymentVerified: !!b.isPaymentMethodVerified,
        rating: typeof st.score === "number" ? st.score.toFixed(1) : null,
        reviewCount: st.feedbackCount != null ? String(st.feedbackCount) : null,
        totalSpent: money(st.totalCharges && st.totalCharges.amount),
        hires: st.totalAssignments != null ? String(st.totalAssignments) : null,
        jobsPosted: b.jobs && b.jobs.postedCount != null ? String(b.jobs.postedCount) : null,
        memberSince: company.contractDate
          ? new Date(company.contractDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
          : null,
        city: loc.city || null,
        country: loc.country || null,
        // raw numbers for the risk score
        spentAmount: st.totalCharges && typeof st.totalCharges.amount === "number" ? st.totalCharges.amount : null,
        score: typeof st.score === "number" ? st.score : null,
        feedbackCount: st.feedbackCount ?? null,
        jobsWithHires: st.totalJobsWithHires ?? null,
        jobsPostedCount: b.jobs ? b.jobs.postedCount ?? null : null,
        openJobs: b.jobs ? b.jobs.openCount ?? null : null,
        activeContracts: st.activeAssignmentsCount ?? null,
        hoursBilled: typeof st.hoursCount === "number" ? Math.round(st.hoursCount) : null,
        avgHourlyPaid: b.avgHourlyJobsRate && typeof b.avgHourlyJobsRate.amount === "number" ? b.avgHourlyJobsRate.amount : null,
        memberSinceDate: company.contractDate || null,
        isTopClient: !!b.isTopClient,
        isEnterprise: !!b.isEnterprise,
      },
      items,
    };
  }

  // ---------- source 2: the visible page (fallback) ----------
  async function fromDom(loadAll) {
    if (loadAll) await loadAllHistory();
    await expandAll();
    return { job: extractJob(), client: extractClient(), items: jobItems().map(parseItem) };
  }

  async function extract({ loadAll }) {
    const warnings = [];
    const jobId = jobIdFromUrl();
    if (!jobId) {
      return { ok: false, error: "Open an Upwork job (its own page, the panel from a job list, or its Apply page) and try again." };
    }
    const jd = await embeddedJobDetails(jobId);

    let data;
    let source;
    if (jd && Array.isArray(jd.workHistory)) {
      data = fromEmbedded(jd);
      source = "embedded";
    } else if (!onFullJobPage()) {
      return { ok: false, error: "Couldn't load this job's details. Click \"Open job in a new window\" and try again." };
    } else {
      data = await fromDom(loadAll);
      source = "page";
      warnings.push("Read from the visible page (embedded data unavailable): at most what 'View more' shows.");
    }
    const items = data.items;

    // The same review text counts once.
    const seen = new Set();
    for (const it of items) {
      const t = it.feedbackToClient && it.feedbackToClient.text;
      if (!t) continue;
      const key = t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      it.feedbackToClient.duplicate = seen.has(key);
      seen.add(key);
    }

    const titleEl = document.querySelector('[data-cy="work-history-title"]');
    const declared = titleEl
      ? Number((titleEl.innerText.match(/\((\d+)\)/) || [])[1]) || null
      : source === "embedded" ? items.length : null;
    if (!items.length) warnings.push("No hiring history for this client (new client, or the page layout changed).");
    else if (declared && items.length < declared) {
      warnings.push(`Loaded ${items.length} of ${declared} history items. The rest are likely jobs still in progress.`);
    }

    return {
      ok: true,
      source,
      extractedAt: new Date().toISOString(),
      job: data.job,
      client: data.client,
      history: {
        declaredCount: declared,
        loadedCount: items.length,
        withClientFeedbackText: items.filter(
          (i) => i.feedbackToClient && i.feedbackToClient.text && !i.feedbackToClient.duplicate
        ).length,
        items,
      },
      warnings,
    };
  }

  chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
    if (!req || req.action !== "extractData") return false;
    extract({ loadAll: !!req.loadAll })
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true; // async response
  });
})();
