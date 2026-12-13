// Client Lens popup. All page text is inserted with textContent (never as HTML).
const $ = (id) => document.getElementById(id);
const view = $("view");
const API = "http://127.0.0.1:3000"; // local backend (backend/server.js)

// ---------- tiny DOM helpers ----------
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}
// Icons are fixed strings written here, never page data.
const ICON = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  up: '<path d="M7 17 17 7M8 7h9v9"/>',
  down: '<path d="M7 7l10 10M17 8v9H8"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
};
function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.innerHTML = ICON[name];
  return s;
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 1600);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    toast("Copy failed");
  }
}

// Text with given names wrapped in <mark>.
function highlighted(text, names) {
  const frag = document.createDocumentFragment();
  const list = [...new Set(names.filter((n) => n && n.length > 1))].sort((a, b) => b.length - a.length);
  if (!list.length) return document.createTextNode(text);
  const re = new RegExp(`(${list.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    frag.append(h("mark", null, m[0]));
    last = m.index + m[0].length;
  }
  frag.append(text.slice(last));
  return frag;
}

function stars(r) {
  if (r == null) return h("span", { class: "review-who" }, "no rating");
  const full = Math.round(r);
  return h("span", { class: "stars", title: `${r} / 5` }, "★".repeat(full), h("span", { class: "off" }, "★".repeat(5 - full)));
}

function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

// ---------- backend ----------
async function api(path, body) {
  let res;
  try {
    res = await fetch(API + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new Error("OFFLINE");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || `Backend error ${res.status}`);
  return data;
}

const OFFLINE_HELP = "The Client Lens backend isn't running. In Terminal: cd ~/Documents/Upwork-Project/backend && npm start";

// ---------- states ----------
function showIdle(msg) {
  view.replaceChildren(
    h("div", { class: "card empty" },
      h("div", { class: "empty-icon" }, icon("search")),
      h("h2", null, "Who's behind this job?"),
      h("p", null, msg || "Reads freelancers' public reviews of this client and finds the names they mention most."),
      h("button", { class: "btn", onclick: () => analyze() }, icon("search"), "Analyze client"),
      h("div", { class: "fineprint" }, "Takes a few seconds · runs only on the page you have open")
    )
  );
}

function showNotJobPage() {
  view.replaceChildren(
    h("div", { class: "card empty" },
      h("div", { class: "empty-icon" }, icon("search")),
      h("h2", null, "Open an Upwork job"),
      h("p", null, "Click any job in Find Work or search (or open its own page), then open Client Lens again.")
    )
  );
}

function showError(msg) {
  view.replaceChildren(
    h("div", { class: "card empty error" },
      h("div", { class: "empty-icon" }, icon("alert")),
      h("h2", null, "Couldn't read this page"),
      h("p", null, msg),
      h("button", { class: "btn", onclick: () => analyze() }, "Try again")
    )
  );
}

function showLoading() {
  view.replaceChildren(
    h("div", { class: "loading-line" }, h("span", { class: "spinner" }), "Reading the client's history…"),
    h("div", { class: "card hero" },
      h("div", { class: "hero-top" },
        h("div", { class: "skel", style: "width:46px;height:46px;border-radius:50%" }),
        h("div", { style: "flex:1" },
          h("div", { class: "skel", style: "width:40%;height:10px" }),
          h("div", { class: "skel", style: "width:65%;height:20px;margin-top:8px" }))),
      h("div", { class: "skel", style: "height:6px;margin-top:16px" }),
      h("div", { class: "skel", style: "width:80%;height:10px;margin-top:14px" })),
    h("div", { class: "section-label" }, "Other leads"),
    h("div", { class: "card", style: "padding:14px" },
      h("div", { class: "skel", style: "width:55%;height:12px" }),
      h("div", { class: "skel", style: "width:35%;height:10px;margin-top:8px" }))
  );
}

// ---------- result ----------
let state = null; // { d, tab }

function evidenceList(evidence, names) {
  return h("details", { class: "evidence" },
    h("summary", null, icon("chevron"), `Evidence (${evidence.length})`),
    evidence.map((e) =>
      h("div", { class: "quote" },
        h("p", null, highlighted(e.quote, names)),
        h("div", { class: "by" }, [e.reviewer && `by ${e.reviewer}`, e.period, e.jobTitle].filter(Boolean).join(" · "))))
  );
}

const LEVEL_TEXT = { strong: "Strong evidence", possible: "Some evidence", weak: "Weak evidence" };
const ROLE_TEXT = { client_owner: "Client / owner", manager: "Manager", team_member: "Team member", unclear: "Role unclear" };

function aiRoleOf(d, name) {
  const p = d.ai && d.ai.data && d.ai.data.people.find((x) => x.name === name);
  return p ? p : null;
}

function greetingName(d) {
  const top = d.identity.people[0];
  return top && top.confidence === "strong" ? top.name.split(" ")[0] : null;
}

function heroCard(d, names) {
  const a = d.identity;
  const top = a.people[0];
  if (!top) {
    return h("div", { class: "card empty" },
      h("div", { class: "empty-icon" }, icon("user")),
      h("h2", null, "No reliable name found"),
      h("p", null, a.verdict));
  }
  const first = top.name.split(" ")[0];
  const years = top.firstSeen ? (top.firstSeen === top.lastSeen ? `${top.firstSeen}` : `${top.firstSeen}–${top.lastSeen}`) : null;
  const ai = aiRoleOf(d, top.name);
  return h("div", { class: "card hero" },
    h("div", { class: "hero-top" },
      h("div", { class: "avatar" }, first[0].toUpperCase()),
      h("div", { style: "flex:1;min-width:0" },
        h("div", { class: "hero-kicker" }, "Most-mentioned contact"),
        h("div", { class: "hero-name" }, top.name)),
      h("span", { class: `badge ${top.confidence}` }, top.confidence)),
    h("div", { class: `meter ${top.confidence}` }, h("i"), h("i"), h("i")),
    h("div", { class: "meter-label" }, h("span", null, LEVEL_TEXT[top.confidence]), h("span", null, `${top.shareOfReviews}% of written reviews`)),
    h("div", { class: "hero-meta" },
      `Named by ${top.freelancers} of ${a.stats.reviewsUsed} freelancers who wrote feedback`,
      years ? ` · ${years}` : ""),
    top.roleHints.length || ai
      ? h("div", { class: "hero-actions" },
          ai ? h("span", { class: "chip ai", title: ai.reason }, icon("sparkle"), ROLE_TEXT[ai.role]) : null,
          top.roleHints.map((r) => h("span", { class: "chip" }, r)))
      : null,
    top.notes.map((n) => h("div", { class: "note" }, n)),
    h("div", { class: "hero-actions" },
      h("button", { class: "btn ghost", onclick: () => copy(`Hi ${first},`) }, icon("copy"), `Copy "Hi ${first},"`),
      h("button", { class: "btn ghost", onclick: () => copy(top.name) }, icon("copy"), "Copy name")),
    evidenceList(top.evidence, names)
  );
}

// ---------- AI insights ----------
function aiBody(d) {
  const a = d.identity;
  return {
    job: { title: d.job.title, description: d.job.description },
    pastTitles: d.history.items.map((i) => i.title).filter(Boolean).slice(0, 25),
    people: a.people.slice(0, 5).map((p) => ({
      name: p.name, confidence: p.confidence, roleHints: p.roleHints, quotes: p.evidence.map((e) => e.quote).slice(0, 6),
    })),
    companies: a.companies.slice(0, 5).map((c) => ({ name: c.name, quotes: c.evidence.map((e) => e.quote).slice(0, 3) })),
  };
}

async function runAi() {
  const d = state.d;
  d.ai = { status: "loading" };
  rerender();
  try {
    d.ai = { status: "done", data: await api("/insights", aiBody(d)) };
  } catch (e) {
    d.ai = { status: "error", error: e.message === "OFFLINE" ? OFFLINE_HELP : e.message };
  }
  save(d);
  rerender();
}

function aiCard(d) {
  const ai = d.ai || { status: "idle" };
  const head = h("div", { class: "ai-head" }, h("span", { class: "ai-icon" }, icon("sparkle")), h("span", null, "AI insights"));
  if (ai.status === "idle") {
    return h("div", { class: "card ai-card" }, head,
      h("p", { class: "muted-p" }, "Classify roles, summarise the business and draft an opening line. Runs on your own computer."),
      h("button", { class: "btn ghost", onclick: runAi }, icon("sparkle"), "Get AI insights"));
  }
  if (ai.status === "loading") {
    return h("div", { class: "card ai-card" }, head,
      h("div", { class: "loading-line", style: "margin:8px 0 0" }, h("span", { class: "spinner" }), "Thinking… usually under 15 seconds"));
  }
  if (ai.status === "error") {
    return h("div", { class: "card ai-card" }, head,
      h("p", { class: "note" }, ai.error),
      h("button", { class: "btn ghost", onclick: runAi }, "Try again"));
  }
  const r = ai.data;
  const greet = greetingName(d);
  const opener = r.openerLine ? `${greet ? `Hi ${greet},` : "Hi there,"} ${r.openerLine}` : null;
  return h("div", { class: "card ai-card" }, head,
    h("div", { class: "ai-row" }, h("div", { class: "tile-label" }, "Business"),
      h("div", null, r.business.summary === "unclear" ? "Not clear from the job post" : r.business.summary,
        r.business.industry !== "unclear" ? h("span", { class: "chip", style: "margin-left:6px" }, r.business.industry) : null)),
    r.people.length
      ? h("div", { class: "ai-row" }, h("div", { class: "tile-label" }, "Roles"),
          r.people.map((p) => h("div", { class: "ai-role" },
            h("b", null, p.name), " · ", ROLE_TEXT[p.role],
            p.reason ? h("div", { class: "lead-meta" }, p.reason) : null)))
      : null,
    opener
      ? h("div", { class: "ai-row" }, h("div", { class: "tile-label" }, "Suggested opening"),
          h("div", { class: "opener" }, opener),
          h("button", { class: "btn ghost", style: "margin-top:8px", onclick: () => copy(opener) }, icon("copy"), "Copy opening"))
      : null,
    h("div", { class: "fineprint", style: "text-align:left" }, `By ${r.llm ? r.llm.model : "AI"} · roles are a guess from the quotes; check before sending`)
  );
}

// ---------- company website check ----------
const VERDICT = {
  match: ["strong", "Mentions names from the reviews"],
  no_match: ["weak", "Site found, no matching names"],
  parked: ["possible", "Domain parked / for sale"],
  unreachable: ["weak", "Site not reachable"],
};

async function runSiteCheck(c) {
  const d = state.d;
  d.sites = d.sites || {};
  d.sites[c.name] = { status: "loading" };
  rerender();
  const isSite = c.kinds.some((k) => k === "website" || k === "job-title");
  try {
    const r = await api("/site-check", {
      domains: isSite ? [c.name] : [],
      companies: isSite ? [] : [c.name],
      people: d.identity.people.slice(0, 3).map((p) => p.name),
      city: d.client && d.client.city,
    });
    d.sites[c.name] = { status: "done", sites: r.sites };
  } catch (e) {
    d.sites[c.name] = { status: "error", error: e.message === "OFFLINE" ? OFFLINE_HELP : e.message };
  }
  save(d);
  rerender();
}

function siteResult(d, c) {
  const s = d.sites && d.sites[c.name];
  if (!s) return h("button", { class: "btn ghost", style: "margin-top:8px", onclick: () => runSiteCheck(c) }, icon("globe"), "Check website");
  if (s.status === "loading") return h("div", { class: "loading-line", style: "margin:8px 0 0" }, h("span", { class: "spinner" }), "Checking website…");
  if (s.status === "error") return h("div", { class: "note" }, s.error);
  if (!s.sites.length) return h("div", { class: "lead-meta", style: "margin-top:6px" }, "No website found that matches this name.");
  return s.sites.map((x) => {
    const [lvl, text] = VERDICT[x.verdict] || ["weak", x.verdict];
    const host = x.finalUrl ? new URL(x.finalUrl).hostname : x.domain;
    const bits = [...x.matches.people, ...x.matches.companies, x.matches.city ? "city" : null].filter(Boolean);
    return h("div", { class: "site" },
      h("div", { class: "lead-head" },
        x.reachable && x.finalUrl
          ? h("a", { class: "site-host", href: x.finalUrl, target: "_blank", rel: "noopener noreferrer" }, host)
          : h("span", { class: "site-host" }, host),
        h("span", { class: `badge ${lvl}` }, x.verdict.replace("_", " "))),
      h("div", { class: "lead-meta" }, text, bits.length ? `: ${bits.join(", ")}` : "", x.source !== "found" ? ` · ${x.source}` : ""),
      x.title ? h("div", { class: "site-title" }, x.title) : null);
  });
}

function leadRow(kind, x, meta, names, extra) {
  return h("div", { class: "lead" },
    h("div", { class: "lead-head" },
      h("div", { class: "lead-icon" }, icon(kind)),
      h("div", { class: "lead-body" },
        h("div", { class: "lead-name", title: x.name }, x.name),
        h("div", { class: "lead-meta" }, meta)),
      h("span", { class: `badge ${x.confidence}` }, x.confidence)),
    (x.notes || []).map((n) => h("div", { class: /job post/.test(n) ? "note good" : "note" }, n)),
    extra || null,
    evidenceList(x.evidence, names));
}

function identityPanel(d) {
  const a = d.identity;
  const names = [...a.people.flatMap((p) => p.variants), ...a.companies.map((c) => c.name)];
  const [, ...others] = a.people;
  const leads = [
    ...others.slice(0, 3).map((p) => {
      const ai = aiRoleOf(d, p.name);
      return leadRow("user", p,
        `Person · ${p.freelancers} freelancer${p.freelancers > 1 ? "s" : ""}${p.roleHints.length ? " · " + p.roleHints.join(", ") : ""}${ai ? " · " + ROLE_TEXT[ai.role] : ""}`, names);
    }),
    ...a.companies.slice(0, 4).map((c) =>
      leadRow(c.kinds.some((k) => k === "website" || k === "job-title") ? "globe" : "building", c,
        `${c.kinds.includes("job-title") ? "Website in job titles" : c.kinds.includes("website") ? "Website in reviews" : "Company"} · ${c.sources} source${c.sources > 1 ? "s" : ""}`,
        names, siteResult(d, c))),
  ];
  return h("div", null,
    scorePill(d),
    riskPill(d),
    heroCard(d, names),
    a.stats.reviewsUsed ? aiCard(d) : null,
    leads.length ? h("div", { class: "section-label" }, "Other leads") : null,
    leads.length ? h("div", { class: "card leads" }, leads) : null,
    h("div", { class: "fineprint" }, "From public reviews only, not verified. Check before using a name in a proposal.")
  );
}

function reviewsPanel(d) {
  const a = d.identity;
  const names = [...a.people.flatMap((p) => p.variants), ...a.companies.map((c) => c.name)];
  const all = d.history.items.filter((i) => i.feedbackToClient && i.feedbackToClient.text);
  const list = h("div", { class: "card" });
  let onlyNamed = false;
  const named = (i) => names.some((n) => i.feedbackToClient.text.toLowerCase().includes(n.toLowerCase()));
  const draw = () => {
    const rows = all.filter((i) => !onlyNamed || named(i));
    list.replaceChildren(...(rows.length ? rows.map((i) =>
      h("div", { class: "review" + (i.feedbackToClient.duplicate ? " dup" : "") },
        h("div", { class: "review-top" }, stars(i.feedbackToClient.rating),
          h("span", { class: "review-who" }, [i.freelancer, i.period].filter(Boolean).join(" · "))),
        h("p", null, highlighted(i.feedbackToClient.text, names)),
        h("div", { class: "job", title: i.title || "" }, i.feedbackToClient.duplicate ? "Duplicate text, not counted" : i.title || ""))
    ) : [h("div", { class: "empty" }, h("p", null, "No written reviews of this client were loaded."))]));
  };
  draw();
  return h("div", null,
    h("div", { class: "filter" },
      h("span", null, `${all.length} written of ${d.history.loadedCount} contracts`),
      h("label", null, h("input", { type: "checkbox", onchange: (e) => { onlyNamed = e.target.checked; draw(); } }), "Only with names")),
    list);
}

// ---------- client: risk + hiring pattern ----------
const money = (n) => Signals.money(n);
const RISK_TEXT = { low: "Low risk", medium: "Medium risk", high: "High risk", unknown: "Not enough data" };
const RISK_SHORT = { low: "Low", medium: "Medium", high: "High", unknown: "Not enough data" };
const RISK_BADGE = { low: "strong", medium: "possible", high: "danger", unknown: "weak" };
const TONE_ICON = { good: "check", bad: "alert", info: "dot" };

function riskPill(d) {
  const r = Signals.risk(d);
  return h("button", { class: `risk-pill ${r.level}`, onclick: () => { state.tab = "client"; rerender(); } },
    icon(r.level === "low" ? "shield" : r.level === "unknown" ? "dot" : "alert"),
    h("span", null, `Client risk: ${RISK_SHORT[r.level]}`),
    h("span", { class: "risk-why" }, r.signals.filter((x) => x.tone === "bad").length
      ? `${r.signals.filter((x) => x.tone === "bad").length} warning${r.signals.filter((x) => x.tone === "bad").length > 1 ? "s" : ""}`
      : "no warnings"),
    icon("chevron"));
}

const SCORE_TEXT = { apply: "Strong: worth applying", consider: "Worth a look", weak: "Weak fit", skip: "Probably skip" };
const SCORE_TONE = { apply: "good", consider: "good", weak: "warn", skip: "bad" };

function scorePill(d) {
  const x = Signals.jobScore(d);
  const urgent = x.alerts.find((a) => a.tone === "good" && /^Hiring now/.test(a.text));
  return h("button", { class: `risk-pill score-pill ${SCORE_TONE[x.verdict]}`, onclick: () => { state.tab = "apply"; rerender(); } },
    h("span", { class: "score-num" }, String(x.score)),
    h("span", null, `Job score · ${SCORE_TEXT[x.verdict]}`),
    h("span", { class: "risk-why" }, urgent ? "hiring now" : x.alerts.length ? `${x.alerts.length} alert${x.alerts.length > 1 ? "s" : ""}` : ""),
    icon("chevron"));
}

function scoreCard(d) {
  const x = Signals.jobScore(d);
  const tone = SCORE_TONE[x.verdict];
  return h("div", { class: "card score-card" },
    h("div", { class: "score-head" },
      h("div", { class: `score-big ${tone}` }, String(x.score)),
      h("div", { style: "flex:1;min-width:0" },
        h("div", { class: "tile-label" }, "Job score"),
        h("div", { class: "risk-level" }, SCORE_TEXT[x.verdict]),
        x.caps.length ? h("div", { class: "act-sub tone-bad" }, `Capped: ${x.caps.join(", ")}`) : null)),
    x.alerts.length
      ? h("div", { class: "alerts" }, x.alerts.map((a) =>
          h("div", { class: `alert ${a.tone}` }, icon(a.tone === "good" ? "sparkle" : "alert"), h("span", null, a.text))))
      : null,
    h("div", { class: "score-parts" }, x.parts.map((p) =>
      h("div", { class: "score-part" },
        h("div", { class: "score-part-top" },
          h("span", { class: "act-label" }, p.name),
          h("span", { class: "act-value small" }, p.noData ? `${p.points}/${p.max}*` : `${p.points}/${p.max}`)),
        h("div", { class: "bar" }, h("span", { style: `width:${Math.round((p.points / p.max) * 100)}%` })),
        h("div", { class: "act-sub" }, p.why)))),
    x.parts.some((p) => p.noData) ? h("div", { class: "fineprint", style: "text-align:left" }, "* No data, so half points.") : null);
}

function riskCard(d) {
  const r = Signals.risk(d);
  return h("div", { class: "card risk-card" },
    h("div", { class: "lead-head" },
      h("div", { style: "flex:1" }, h("div", { class: "tile-label" }, "Client risk"), h("div", { class: "risk-level" }, RISK_TEXT[r.level])),
      h("span", { class: `badge ${RISK_BADGE[r.level]}` }, r.level)),
    r.level === "unknown" ? h("p", { class: "muted-p" }, "Too little history to judge this client.") : null,
    h("div", { class: "signals" },
      r.signals.map((x) =>
        h("div", { class: `signal ${x.tone}` },
          h("span", { class: "signal-icon" }, icon(TONE_ICON[x.tone])),
          h("div", { style: "flex:1;min-width:0" },
            h("div", null, x.text),
            x.detail ? h("div", { class: "lead-meta" }, x.detail) : null,
            x.evidence.length ? evidenceList(x.evidence.map((e) => ({ quote: e.quote, reviewer: e.reviewer, period: e.period, jobTitle: e.rating != null ? `${e.rating} ★` : null })), []) : null)))),
    h("div", { class: "fineprint", style: "text-align:left" }, "Rules on Upwork's own numbers and review text. A guide, not a verdict."));
}

function statRow(label, value, sub) {
  return h("div", { class: "stat" }, h("div", { class: "tile-label" }, label), h("div", { class: "stat-value" }, value), sub ? h("div", { class: "lead-meta" }, sub) : null);
}

function hiringCard(d) {
  const x = Signals.hiring(d);
  if (!x.contracts) return null;
  const rows = [];
  if (x.hourly)
    rows.push(statRow("Hourly rate paid", `${money(x.hourly.median)}/hr`,
      `typical ${money(x.hourly.low)}–${money(x.hourly.high)} · range ${money(x.hourly.min)}–${money(x.hourly.max)} · ${x.hourly.count} contracts`));
  if (x.fixed)
    rows.push(statRow("Fixed-price jobs", money(x.fixed.median), `typical ${money(x.fixed.low)}–${money(x.fixed.high)} · ${x.fixed.count} jobs`));
  if (x.typicalHours) rows.push(statRow("Typical hourly contract", `${x.typicalHours} h`, x.typicalDays != null ? `about ${x.typicalDays} days start to end` : null));
  if (x.rehired.uniqueFreelancers)
    rows.push(statRow("Rehires", x.rehired.freelancers ? `${x.rehired.freelancers} of ${x.rehired.uniqueFreelancers}` : "None",
      x.rehired.freelancers ? `freelancers hired more than once (up to ${x.rehired.maxTimes}×)` : "freelancers hired more than once"));
  if (x.avgRatingGiven != null) rows.push(statRow("Ratings they give", `${x.avgRatingGiven.toFixed(1)} ★`, `average of ${x.ratingsGiven} reviews they wrote`));

  const w = x.wants;
  const wants = [
    w.level && `${w.level} level`,
    w.minJobSuccess && `JSS ${w.minJobSuccess}%+`,
    w.countries.length ? `in ${w.countries.length > 3 ? `${w.countries.slice(0, 3).join(", ")} +${w.countries.length - 3}` : w.countries.join(", ")}` : w.region && `${w.region} preferred`,
    w.risingTalent === false && "no Rising Talent",
    w.portfolio && "portfolio required",
  ].filter(Boolean);

  return h("div", { class: "card hiring-card" },
    h("div", { class: "ai-head" }, h("span", { class: "lead-icon", style: "width:24px;height:24px" }, icon("users")), "How they hire"),
    x.budgetNote ? h("div", { class: "budget-note" }, x.budgetNote) : null,
    h("div", { class: "stats" }, rows),
    x.themes.length ? h("div", { class: "ai-row" }, h("div", { class: "tile-label" }, "Usually hires for"),
      h("div", { class: "chips" }, x.themes.map((t) => h("span", { class: "chip" }, `${t.word} · ${t.jobs}`)))) : null,
    wants.length ? h("div", { class: "ai-row" }, h("div", { class: "tile-label" }, "This job wants"), h("div", { class: "chips" }, wants.map((t) => h("span", { class: "chip" }, t)))) : null,
    h("div", { class: "fineprint", style: "text-align:left" }, `From the last ${x.contracts} contracts Upwork shows. Freelancer locations are not shown by Upwork.`));
}

function clientPanel(d) {
  const c = d.client || {};
  const tile = (label, value, sub) =>
    h("div", { class: "card tile" }, h("div", { class: "tile-label" }, label), h("div", { class: "tile-value" }, value || "–"), sub ? h("div", { class: "tile-sub" }, sub) : null);
  const place = [c.city, c.country].filter(Boolean).join(", ");
  return h("div", null,
    riskCard(d),
    h("div", { class: "tiles", style: "margin-top:10px" },
      tile("Rating", c.rating ? `${c.rating} ★` : null, c.reviewCount ? `${c.reviewCount} reviews` : null),
      tile("Total spent", c.totalSpent, c.hoursBilled ? `${c.hoursBilled.toLocaleString()} hours billed` : null),
      tile("Hires", c.hires, c.jobsPosted ? `${c.jobsPosted} jobs posted` : null),
      tile("Member since", c.memberSince ? (c.memberSince.match(/\d{4}/) || [c.memberSince])[0] : null, c.memberSince)),
    hiringCard(d),
    h("div", { class: "card job-card" },
      h("div", { class: "tile-label" }, "This job"),
      h("div", { class: "t" }, d.job.title || "Untitled"),
      h("div", { style: "margin-top:6px;display:flex;gap:12px;flex-wrap:wrap" },
        c.paymentVerified
          ? h("span", { class: "verified" }, icon("shield"), "Payment verified")
          : h("span", { class: "review-who" }, "Payment not verified"),
        place ? h("span", { class: "review-who", style: "display:inline-flex;gap:4px;align-items:center" }, icon("pin"), place) : null)),
    (d.warnings || []).map((w) => h("div", { class: "warn-line" }, w))
  );
}

// ---------- apply: checklist + competition ----------
const KIND_LABEL = { keyword: "Secret word", screening: "Screening question", question: "Question in post", instruction: "Asked for", skills: "Skills", requirement: "Requirement", ai: "Found by AI" };
const normQ = (t) => (t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function checklistItems(d) {
  const rules = Signals.checklist(d.job);
  const ai = d.ai && d.ai.status === "done" ? d.ai.data.checklist || [] : [];
  const have = rules.map((r) => normQ(r.quote || r.text));
  const extra = ai.filter((a) => {
    const q = normQ(a.quote);
    return !have.some((x) => x && (x.includes(q) || q.includes(x)));
  }).map((a) => ({ kind: "ai", text: a.item, quote: a.quote }));
  const order = ["keyword", "screening", "question", "instruction", "ai", "skills", "requirement"];
  return [...rules, ...extra].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

function competitionCard(d) {
  const c = Signals.competition(d.job);
  if (!c) return null;
  const v = (n) => (n == null ? "–" : String(n));
  const stale = c.lastActiveDays != null && c.lastActiveDays > 7;
  const row = (label, value, sub, cls) =>
    h("div", { class: "act-row" + (cls ? " " + cls : "") },
      h("span", { class: "act-label" }, label),
      h("span", { class: "act-value" }, value),
      sub ? h("div", { class: "act-sub" }, sub) : null);
  return h("div", { class: "card comp" },
    h("div", { class: "ai-head" }, h("span", { class: "lead-icon", style: "width:24px;height:24px" }, icon("users")), "Activity on this job"),
    h("div", { class: "act" },
      row("Proposals", c.proposals || "–"),
      row("Invites sent", v(c.invitesSent)),
      c.invitesPending != null ? row("Pending", v(c.invitesPending), null, "sub") : null,
      c.invitesAnswered != null
        ? row("Answered", v(c.invitesAnswered), "accepted or declined (Upwork hides which)", "sub")
        : null,
      row("Interviews", v(c.interviewing)),
      row("Hires", v(c.hired)),
      row("Last viewed by client", c.lastActive ? ago(c.lastActive) : "–")),
    h("div", { class: `act-note${c.hired > 0 || stale ? " warn" : ""}` },
      c.hired > 0 ? "Someone has already been hired for this job."
        : stale ? `Client hasn't looked at this job for ${c.lastActiveDays} days: may not be hiring soon.`
        : c.interviewing > 0 ? `Client is actively interviewing (${c.interviewing} so far).`
        : "No interviews yet: an early, strong proposal can stand out."));
}

// Boost bids from the job's Apply page ("Boost your proposal" table).
const ordinal = (n) => n + ({ 1: "st", 2: "nd", 3: "rd" }[n] || "th");
const applyUrl = (d) => (d.job.id ? `https://www.upwork.com/nx/proposals/job/~${d.job.id}/apply/` : null);

// Live boost bids: boost-watch.js saves the Apply page's table to
// chrome.storage.local ("boost:<jobId>") every time it changes.
const live = { boost: null, refreshing: false, auto: null, error: null };
const onApplyPage = () => !!currentTab && /\/proposals\/job\/[^?#]*~\w+\/apply/.test(currentTab.url || "");
const jobIdOf = (url) => ((url || "").match(JOB_URL) || [])[1] || null;
const boostKey = () => "boost:" + jobIdOf(currentTab && currentTab.url);

// Not on the Apply page: background.js loads it in a background tab for a
// few seconds and boost-watch.js there saves the bids.
async function loadBidsInBackground(force) {
  const jobId = jobIdOf(currentTab && currentTab.url);
  if (!jobId || live.refreshing) return;
  live.refreshing = true;
  live.error = null;
  if (state) rerender();
  let res;
  try { res = await chrome.runtime.sendMessage({ action: "fetchBoost", jobId, tabId: currentTab.id, force: !!force }); }
  catch {
    // Background worker not running (e.g. the extension was updated but not
    // reloaded): load from here instead. Keep the popup open until it's done.
    try { res = await BoostLoader.fetchBoost(jobId, currentTab.id, !!force); }
    catch (e) { res = { ok: false, error: String((e && e.message) || e) }; }
  }
  live.refreshing = false;
  if (!res || !res.ok) live.error = (res && res.error) || "Couldn't load the bids.";
  if (state) rerender();
}

// Load bids by themselves when they are missing or older than 2 minutes.
function autoLoadBids() {
  if (onApplyPage()) return;
  const b = live.boost;
  if (!b || Date.now() - new Date(b.checkedAt || 0) > 2 * 60000) loadBidsInBackground(false);
}

async function refreshBids() {
  if (!onApplyPage()) return loadBidsInBackground(true);
  live.refreshing = true;
  rerender();
  const ask = () => chrome.tabs.sendMessage(currentTab.id, { action: "refreshBoost" });
  let res;
  try { res = await ask(); } catch {
    // Page was open before the extension loaded: add the watcher, then ask.
    try {
      await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ["boost-watch.js"] });
      await new Promise((r) => setTimeout(r, 600));
      res = await ask();
    } catch (e) { res = { ok: false, error: String((e && e.message) || e) }; }
  }
  if (!res || !res.ok) toast((res && res.error) || "Couldn't refresh");
  setTimeout(() => { if (live.refreshing) { live.refreshing = false; rerender(); } }, 4000);
}

// Opt-in auto-refresh (runs in boost-watch.js on the Apply page).
async function setAuto(on, seconds) {
  const v = { on, seconds, startedAt: on ? new Date().toISOString() : null };
  live.auto = v;
  try { await chrome.storage.local.set({ autoRefresh: v }); } catch {}
  rerender();
}

function autoControls() {
  const a = live.auto || {};
  const on = !!a.on;
  const secs = a.seconds || 60;
  const until = on && a.startedAt ? new Date(new Date(a.startedAt).getTime() + 30 * 60000) : null;
  return h("div", { class: "auto-row" },
    h("div", { class: "auto-line" },
      h("label", { class: "auto-toggle" },
        h("input", { type: "checkbox", checked: on, onchange: (e) => setAuto(e.target.checked, secs) }),
        "Auto-refresh every"),
      h("select", { class: "auto-sel", onchange: (e) => setAuto(on, +e.target.value) },
        [60, 120, 300].map((n) => h("option", { value: String(n), selected: secs === n }, `${n / 60} min`)))),
    h("div", { class: "act-sub" },
      on && until
        ? `On until ${until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} (30 min max), only while this page is visible.${onApplyPage() ? "" : " Each refresh opens a background tab for a few seconds."}`
        : a.stoppedReason
          ? `Stopped after the ${a.stoppedReason}. Turn it on again if you still need it.`
          : "Off. Automatic refreshing is automated activity on Upwork, which its terms restrict: use it sparingly."));
}

function boostCard(d) {
  const x = Signals.boost(d.job);
  const applyHere = onApplyPage();
  if (!jobIdOf(currentTab && currentTab.url)) return null;
  const toneCls = { good: "good", info: "warn", bad: "bad" };
  const row = (label, value, sub, cls) =>
    h("div", { class: "act-row" + (cls ? " " + cls : "") },
      h("span", { class: "act-label" }, label), h("span", { class: "act-value" }, value),
      sub ? h("div", { class: "act-sub" }, sub) : null);
  const b = live.boost || {};
  const head = h("div", { class: "ai-head" }, h("span", { class: "lead-icon", style: "width:24px;height:24px" }, icon("up")), "Boost bids",
    x.known && (applyHere || (live.auto && live.auto.on)) ? h("span", { class: "live-dot" }, "Live") : null,
    x.known && b.checkedAt ? h("span", { class: "head-meta" }, `checked ${ago(b.checkedAt)}`) : null);
  const refreshBtn = h("button", { class: "btn ghost", style: "margin-top:10px", disabled: live.refreshing, onclick: refreshBids },
    live.refreshing ? h("span", { class: "spinner" }) : icon("sparkle"),
    live.refreshing ? (applyHere ? "Refreshing…" : "Loading bids…") : x.known ? "Refresh bids" : "Load bids");
  const errLine = live.error ? h("div", { class: "act-note bad" }, live.error) : null;

  if (!x.known) {
    return h("div", { class: "card bid" }, head,
      h("p", { class: "muted-p" }, applyHere
        ? "Waiting for the bid table on this page. Scroll to “Boost your proposal” if it hasn't loaded."
        : live.refreshing
          ? "Loading the top 4 boost bids from Upwork. A background tab opens for a few seconds and closes by itself."
          : "Load the top 4 boost bids for this job without leaving this page."),
      x.required != null ? row("Connects to apply", String(x.required), x.balance != null ? `You have ${x.balance}.` : null) : null,
      errLine,
      refreshBtn,
      autoControls());
  }

  const changes = (b.changes || []).slice(-3).reverse();
  return h("div", { class: "card bid" }, head,
    x.bids.length
      ? h("div", { class: "boost-table" },
          x.bids.map((r) => h("div", { class: "boost-row" },
            h("span", { class: `rank r${r.rank}` }, ordinal(r.rank)),
            h("span", { class: "boost-c" }, `${r.connects} Connects`),
            h("span", { class: "boost-when" }, r.when || ""))))
      : h("p", { class: "muted-p" }, "No one has boosted a proposal for this job yet."),
    changes.length
      ? h("div", { class: "boost-changes" }, changes.map((c) =>
          h("div", { class: "boost-change" }, icon("up"), h("span", null, `New bid: ${c.connects} Connects (${ordinal(c.rank)} place)`), h("span", { class: "boost-when" }, ago(c.at)))))
      : null,
    h("div", { class: "act" },
      row("To reach 1st place", `${x.toFirst} Connects`, x.totalFirst != null ? `${x.totalFirst} in total with the ${x.required} to apply` : null),
      row("To reach the top 4", x.bids.length >= 4 ? `${x.toTop4} Connects` : "Any bid", x.bids.length >= 4 && x.totalTop4 != null ? `${x.totalTop4} in total` : null),
      x.required != null ? row("Connects to apply", String(x.required), x.balance != null ? `You have ${x.balance}` : null) : null),
    x.notes.map((n) => h("div", { class: `act-note ${toneCls[n.tone]}` }, n.text)),
    errLine,
    refreshBtn,
    autoControls(),
    h("div", { class: "fineprint", style: "text-align:left" },
      applyHere
        ? "Updates the moment Upwork's bid table changes. Upwork only fetches new bids when the list is refreshed: press Refresh bids, or turn on auto-refresh."
        : `Read from the job's Apply page in a background tab (bids last changed ${ago(b.readAt)}).`,
      " You place any bid yourself; Upwork charges only if your bid ranks in the top 4 or the client interacts with it."));
}

function applyPanel(d) {
  const list = checklistItems(d);
  d.checked = d.checked || {};
  const keyOf = (x) => normQ(x.text).slice(0, 80);
  const done = list.filter((x) => d.checked[keyOf(x)]).length;
  const asText = () => list.map((x) => `[${d.checked[keyOf(x)] ? "x" : " "}] ${x.text}`).join("\n");
  const aiIdle = !d.ai || d.ai.status === "idle" || d.ai.status === "error";
  return h("div", null,
    scoreCard(d),
    boostCard(d),
    competitionCard(d),
    h("div", { class: "section-label", style: "display:flex;justify-content:space-between;align-items:center" },
      h("span", null, `Proposal checklist · ${done}/${list.length}`),
      list.length ? h("button", { class: "link-btn", onclick: () => copy(asText()) }, "Copy") : null),
    list.length
      ? h("div", { class: "card checklist" },
          list.map((x) => {
            const k = keyOf(x);
            return h("label", { class: `check ${x.kind}${d.checked[k] ? " done" : ""}` },
              h("input", { type: "checkbox", checked: !!d.checked[k], onchange: (e) => { d.checked[k] = e.target.checked; save(d); rerender(); } }),
              h("div", { style: "flex:1;min-width:0" },
                h("div", { class: "check-kind" }, x.kind === "keyword" ? icon("key") : null, KIND_LABEL[x.kind]),
                h("div", { class: "check-text" }, x.text),
                x.quote && normQ(x.quote) !== normQ(x.text) ? h("div", { class: "check-quote" }, `“${x.quote}”`) : null));
          }))
      : h("div", { class: "card empty" }, h("p", null, "The job post doesn't list anything specific to include.")),
    aiIdle && d.identity.stats
      ? h("button", { class: "btn ghost", style: "margin-top:10px", onclick: runAi }, icon("sparkle"), d.ai && d.ai.status === "error" ? "Retry AI check of the post" : "Find more with AI")
      : d.ai && d.ai.status === "loading"
        ? h("div", { class: "loading-line" }, h("span", { class: "spinner" }), "AI is reading the job post…")
        : null,
    h("div", { class: "fineprint" }, "Every item is quoted from the job post. Write the proposal yourself: Client Lens never submits anything."));
}

const TABS = [
  ["identity", "Identity", identityPanel],
  ["client", "Client", clientPanel],
  ["apply", "Apply", applyPanel],
  ["reviews", "Reviews", reviewsPanel],
];

function rerender() {
  const { d, tab } = state;
  d.job.boost = live.boost || null;
  $("jobLine").textContent = `${d.job.title || "Job"} · ${ago(d.extractedAt)}`;
  $("refreshBtn").hidden = false;
  const bar = h("div", { class: "tabs", role: "tablist" },
    TABS.map(([id, label]) =>
      h("button", {
        class: "tab", role: "tab", "aria-selected": String(id === tab),
        onclick: () => { state.tab = id; rerender(); },
      }, label, id === "reviews" ? h("span", { class: "count" }, d.history.withClientFeedbackText) : null)));
  const scroll = document.scrollingElement.scrollTop;
  view.replaceChildren(bar, TABS.find((t) => t[0] === tab)[2](d));
  document.scrollingElement.scrollTop = scroll;
}

function showResult(d) {
  state = { d, tab: (state && state.tab) || "identity" };
  rerender();
}

// ---------- flow ----------
let currentTab = null;
// Same pattern as content.js: full job page or the slide-over panel in job lists.
const JOB_URL = /^https:\/\/www\.upwork\.com(?:\/[^?#]*)?(?:\/jobs\/|\/details\/|\/proposals\/job\/)(?:[^/?#]*_)?~(\w+)/;
const cacheKey = (url) => "r:" + ((url.match(JOB_URL) || [])[1] || new URL(url).pathname);

async function save(d) {
  try {
    const copyOf = { ...d, ai: d.ai && d.ai.status === "loading" ? undefined : d.ai };
    await chrome.storage.session.set({ [cacheKey(currentTab.url)]: copyOf });
  } catch {}
}

async function analyze() {
  state = null;
  showLoading();
  try {
    await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ["content.js"] });
    const res = await chrome.tabs.sendMessage(currentTab.id, { action: "extractData", loadAll: true });
    if (!res) throw new Error("No response from the page. Reload it and try again.");
    if (!res.ok) throw new Error(res.error);
    res.identity = Entities.analyze(res.history.items, { jobDescription: res.job && res.job.description });
    await save(res);
    showResult(res);
    autoLoadBids();
  } catch (e) {
    showError((e && e.message) || String(e));
  }
}

// Forget boost bids for jobs not looked at in a week.
async function pruneOldBoosts() {
  try {
    const all = await chrome.storage.local.get(null);
    const old = Object.keys(all).filter((k) => k.startsWith("boost:") && Date.now() - new Date(all[k].checkedAt || all[k].readAt || 0) > 7 * 86400000);
    if (old.length) await chrome.storage.local.remove(old);
  } catch {}
}

async function init() {
  [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!currentTab || !JOB_URL.test(currentTab.url || "")) return showNotJobPage();
  $("refreshBtn").onclick = () => analyze();
  // Live boost bids for this job (see boost-watch.js).
  try { live.boost = (await chrome.storage.local.get(boostKey()))[boostKey()] || null; } catch {}
  try { live.auto = (await chrome.storage.local.get("autoRefresh")).autoRefresh || null; } catch {}
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.autoRefresh) live.auto = changes.autoRefresh.newValue || null;
    if (changes[boostKey()]) {
      live.boost = changes[boostKey()].newValue || null;
      live.refreshing = false;
    }
    if (state && (changes.autoRefresh || changes[boostKey()])) rerender();
  });
  // Keep "x min ago" labels current while the Apply tab is open.
  setInterval(() => { if (state && state.tab === "apply") rerender(); }, 15000);
  pruneOldBoosts();
  let cached = null;
  try { cached = (await chrome.storage.session.get(cacheKey(currentTab.url)))[cacheKey(currentTab.url)]; } catch {}
  if (cached) { showResult(cached); autoLoadBids(); }
  else showIdle();
}

init();
