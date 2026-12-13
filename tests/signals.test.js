// Rule-based client signals. Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../extension/signals.js");
const { analyze } = require("../extension/entities.js");

const item = (o) => ({ title: "Job", freelancer: "F.", type: "hourly", rate: 20, hours: 10, charge: 200, freelancerId: "~a", feedbackToClient: null, feedbackToFreelancer: null, ...o });
const review = (rating, text, extra) => item({ feedbackToClient: { rating, text }, ...extra });

test("risk: solid client is low risk", () => {
  const r = S.risk({
    client: { paymentVerified: true, spentAmount: 50000, score: 4.9, feedbackCount: 40, jobsWithHires: 45, jobsPostedCount: 52, openJobs: 2, avgHourlyPaid: 45 },
    history: { items: [review(5, "Great to work with."), item({ freelancerId: "~b" }), item({ freelancerId: "~b" }), item({ freelancerId: "~c" }), item({ freelancerId: "~c" })] },
  });
  assert.equal(r.level, "low");
  assert.ok(r.signals.some((s) => /High hire rate \(90%\)/.test(s.text)));
  assert.ok(r.signals.some((s) => /Rehired 2/.test(s.text)));
});

test("risk: unverified payment is always high", () => {
  const r = S.risk({ client: { paymentVerified: false, spentAmount: 0 }, history: { items: [] } });
  assert.equal(r.level, "high");
});

test("risk: complaints are quoted, praise with negation is not", () => {
  const items = [
    review(2, "The client never paid for the last milestone."),
    review(3, "Lots of scope creep and he was rude."),
    review(5, "No scope creep at all, never rude."),
    review(1, "Avoid this client."),
    review(4, "The client is a lowballer."),
  ];
  const flags = S.redFlagsIn(items);
  const kinds = flags.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ["low pay", "payment", "scope", "warning"]);
  const r = S.risk({ client: { paymentVerified: true, feedbackCount: 5, score: 3.5 }, history: { items } });
  assert.equal(r.level, "high");
  assert.ok(r.signals.find((s) => /Payment complaints/.test(s.text)).evidence[0].quote.includes("never paid"));
});

test("risk: too little data says unknown, not low", () => {
  assert.equal(S.risk({ client: { paymentVerified: true }, history: { items: [] } }).level, "unknown");
});

test("hiring: rates, rehires, themes and budget comparison", () => {
  const items = [3, 4, 4, 5, 8].map((rate, i) => item({ rate, title: i % 2 ? "WordPress site fixes" : "WordPress SEO", freelancerId: i < 2 ? "~x" : `~${i}` }));
  items.push(item({ type: "fixed", rate: null, charge: 300, title: "Logo design" }));
  const h = S.hiring({ client: { avgHourlyPaid: 4.6 }, job: { type: "hourly", hourlyMin: 15, hourlyMax: 35 }, history: { items } });
  assert.equal(h.hourly.median, 4);
  assert.equal(h.fixed.median, 300);
  assert.equal(h.rehired.freelancers, 1);
  assert.equal(h.themes[0].word, "wordpress");
  assert.match(h.budgetNote, /above what they usually paid/);
});

test("checklist: keyword, questions, apply list and requirements", () => {
  const description = [
    "We need a Shopify expert.",
    "Start your proposal with the word \"banana\" so I know you read this.",
    "What apps have you built before?",
    "",
    "TO APPLY",
    "",
    "Your hourly rate.",
    "",
    "Links to 3 stores you built.",
    "",
    "Your time zone.",
    "",
    "ABOUT US",
    "We sell socks.",
  ].join("\n");
  const c = S.checklist({
    description, questions: ["Describe your recent experience with similar projects"],
    skills: [{ name: "Shopify", required: true }, { name: "Liquid", required: false }],
    requirements: { minJobSuccess: 90, countries: [] }, type: "hourly", hourlyMin: 20, hourlyMax: 40,
  });
  const texts = c.map((x) => `${x.kind}:${x.text}`);
  assert.ok(texts.includes('keyword:Start with: "banana"'), texts.join("\n"));
  assert.ok(texts.includes("question:What apps have you built before?"));
  assert.ok(texts.includes("instruction:Your hourly rate"));
  assert.ok(texts.includes("instruction:Links to 3 stores you built"));
  assert.ok(!texts.some((t) => /We sell socks/.test(t)));
  assert.ok(texts.includes("screening:Describe your recent experience with similar projects"));
  assert.ok(texts.includes("skills:Show experience with: Shopify"));
  assert.ok(texts.includes("requirement:Job Success Score 90%+"));
});

test("engine: company named in the job post is the top, strong company lead", () => {
  const a = analyze([review(5, "Working with Dana was great.")], {
    jobDescription: "Company: Brightwave, Inc. — Coastal Art™\nWe are Brightwave, Inc., a US firm. Visit brightwave.co or email jobs@brightwave.co.",
  });
  assert.equal(a.companies[0].name, "Brightwave, Inc.");
  assert.equal(a.companies[0].confidence, "strong");
  assert.ok(a.companies[0].notes[0].includes("job post"));
  assert.ok(a.companies.some((c) => c.name === "brightwave.co"));
  assert.equal(a.companies.filter((c) => /brightwave, inc/i.test(c.name)).length, 1);
});

test("risk: one review with two matching sentences counts once", () => {
  const flags = S.redFlagsIn([review(3, "The client is a lowballer. He would lowball the rates.")]);
  assert.equal(flags.length, 1);
});

test("activity: proposals shown as Upwork's range, answered = sent - pending", () => {
  const c = S.competition({ activity: { applicants: 17, invitesSent: 15, invitesPending: 9, interviewing: 8, hired: 0, lastActive: new Date().toISOString() } });
  assert.equal(c.proposals, "15 to 20");
  assert.equal(c.invitesAnswered, 6);
  assert.equal(S.competition({ activity: { applicants: 3, invitesSent: 2 } }).invitesAnswered, null);
  assert.equal(S.competition({ activity: { applicants: 3 } }).proposals, "Less than 5");
});

// ---------- boost bids ----------
const hourlyHistory = [20, 25, 30, 35, 40].map((rate) => ({ type: "hourly", rate, hours: 10 }));
const boostJob = (bids, extra) => ({ boost: { bids: bids.map((c, i) => ({ rank: i + 1, connects: c, when: "1 hour ago" })), required: 15, balance: 60, ...extra } });

test("boost: matches Upwork's table (20, 7, 4, 4)", () => {
  const x = S.boost(boostJob([20, 7, 4, 4], { toRank: { connects: 21, rank: 1 } }));
  assert.equal(x.known, true);
  assert.equal(x.toFirst, 21);
  assert.equal(x.totalFirst, 36);
  assert.equal(x.toTop4, 5);
  assert.equal(x.totalTop4, 20);
  assert.equal(x.canFirst, true);
  assert.ok(x.notes.some((n) => /competition for this job is real/.test(n.text)));
});

test("boost: fewer than 4 bids means any bid makes the top 4", () => {
  const x = S.boost(boostJob([3]));
  assert.equal(x.toTop4, 1);
  assert.equal(x.toFirst, 4);
  assert.ok(x.notes.some((n) => /any bid puts you in the top 4/.test(n.text)));
});

test("boost: flags when you can't afford to apply", () => {
  const x = S.boost(boostJob([10], { balance: 8 }));
  assert.ok(x.notes.some((n) => n.tone === "bad" && /have 8/.test(n.text)));
});

test("boost: unknown without the Apply page, but keeps Connects from the job page", () => {
  const x = S.boost({ connects: { required: 17, available: 75 } });
  assert.equal(x.known, false);
  assert.equal(x.required, 17);
  assert.equal(x.balance, 75);
});

// ---------- job score + alerts ----------
const NOW = Date.parse("2026-12-13T12:00:00Z");
const hAgo = (h) => new Date(NOW - h * 3600000).toISOString();
const goodClient = { paymentVerified: true, spentAmount: 50000, score: 4.9, feedbackCount: 40, jobsWithHires: 45, jobsPostedCount: 52, openJobs: 2, avgHourlyPaid: 30 };
const scoreData = (job, client) => ({
  job: { type: "hourly", hourlyMin: 20, hourlyMax: 40, postedOn: hAgo(0.5), activity: { applicants: 3, interviewing: 0, invitesSent: 0, hired: 0, lastActive: hAgo(0.5) }, ...job },
  client: { ...goodClient, ...client },
  history: { items: hourlyHistory },
});

test("job score: fresh job, active client, fitting rate scores high with hiring-now alert", () => {
  const x = S.jobScore(scoreData({ boost: { bids: [], required: 15, balance: 60 } }), NOW);
  assert.ok(x.score >= 75, `score ${x.score}`);
  assert.equal(x.verdict, "apply");
  assert.ok(x.alerts.some((a) => /^Hiring now/.test(a.text)));
  assert.ok(x.alerts.some((a) => /^Fresh post/.test(a.text)));
  assert.equal(x.parts.reduce((a, p) => a + p.max, 0), 100);
});

test("job score: already hired is capped at 10", () => {
  const x = S.jobScore(scoreData({ activity: { applicants: 3, interviewing: 1, hired: 1, lastActive: hAgo(1) } }), NOW);
  assert.ok(x.score <= 10);
  assert.equal(x.verdict, "skip");
  assert.ok(x.alerts.some((a) => /Already hired/.test(a.text)));
});

test("job score: old post with inactive client is flagged as ghost job", () => {
  const x = S.jobScore(scoreData({ postedOn: hAgo(24 * 20), activity: { applicants: 40, interviewing: 0, invitesSent: 0, hired: 0, lastActive: hAgo(24 * 10) } }), NOW);
  assert.ok(x.alerts.some((a) => /ghost job/.test(a.text)));
  assert.ok(x.score < 55, `score ${x.score}`);
});

test("job score: no Apply page data gives half points for boosts", () => {
  const x = S.jobScore(scoreData({}), NOW);
  const p = x.parts.find((p) => p.name === "Boost competition");
  assert.equal(p.noData, true);
  assert.equal(p.points, 13);
});

test("job score: heavy boosting lowers the score and raises an alert", () => {
  const cheap = S.jobScore(scoreData({ boost: { bids: [{ rank: 1, connects: 5 }], required: 15, balance: 60 } }), NOW);
  const heavy = S.jobScore(scoreData({ boost: { bids: [{ rank: 1, connects: 60 }], required: 15, balance: 60 } }), NOW);
  assert.ok(heavy.score < cheap.score);
  assert.ok(heavy.alerts.some((a) => /Heavy boosting/.test(a.text)));
});

test("job score: unverified payment caps at 30", () => {
  const x = S.jobScore(scoreData({}, { paymentVerified: false }), NOW);
  assert.ok(x.score <= 30);
  assert.ok(x.caps.includes("Payment not verified"));
});

test("job score: high-risk client can't be recommended", () => {
  const items = [1, 2, 3].map(() => review(1, "Never paid me, avoid this client."));
  const x = S.jobScore({ ...scoreData({}), history: { items } }, NOW);
  assert.ok(x.score <= 50, `score ${x.score}`);
});
