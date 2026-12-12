// Backend tests with a fake model (LLM_PROVIDER=mock). Run: node --test tests/*.test.js
process.env.LLM_PROVIDER = "mock";

const test = require("node:test");
const assert = require("node:assert/strict");
const llm = require("../backend/lib/llm");
const { getInsights, buildPrompt, validateInput } = require("../backend/lib/insights");
const { guessDomains, isPrivateIp, assertPublicHost } = require("../backend/lib/sitecheck");
const { createApp } = require("../backend/server");

const BODY = {
  job: { title: "Website for winery app", description: "We need a WordPress site for our winery booking app." },
  pastTitles: ["Logo for winery"],
  people: [
    { name: "Dana", confidence: "strong", roleHints: [], quotes: ["I really enjoyed working with Dana."] },
    { name: "Sarah", confidence: "possible", roleHints: ["project manager"], quotes: ["Thanks to Sarah, the project manager."] },
  ],
  companies: [{ name: "Acme Media", quotes: ["Working with Acme Media was a pleasure."] }],
};

test("insights: keeps only known names and valid roles", async () => {
  llm.setMockReply({
    people: [
      { name: "Dana", role: "client_owner", reason: "Named as the client by several freelancers." },
      { name: "sarah", role: "boss", reason: "Called project manager." },
      { name: "John Invented", role: "manager", reason: "made up" },
    ],
    business: { summary: "Winery booking app", industry: "Hospitality" },
    opener_line: "Your winery booking flow sounds like a great fit for a fast WordPress build with clear booking steps.",
  });
  const r = await getInsights(BODY);
  assert.deepEqual(r.people.map((p) => [p.name, p.role]), [["Dana", "client_owner"], ["Sarah", "unclear"]]);
  assert.ok(r.dropped.some((d) => /John Invented/.test(d)));
  assert.equal(r.business.industry, "Hospitality");
  assert.match(r.openerLine, /winery booking/);
});

test("insights: checklist items must quote the job post", async () => {
  llm.setMockReply({
    people: [], business: { summary: "x", industry: "y" }, opener_line: "",
    checklist: [
      { item: "Share your WordPress work", quote: "We need a WordPress site" },
      { item: "Send a video", quote: "please record a loom video" },
      { item: "dup", quote: "we need a wordpress site!" },
    ],
  });
  const r = await getInsights(BODY);
  assert.deepEqual(r.checklist.map((c) => c.item), ["Share your WordPress work"]);
  assert.ok(r.dropped.some((d) => /Send a video/.test(d)));
});

test("insights: opener that names people or mentions reviews is dropped", async () => {
  llm.setMockReply({ people: [], business: { summary: "x", industry: "y" }, opener_line: "Dana, I saw your great reviews." });
  let r = await getInsights(BODY);
  assert.equal(r.openerLine, null);
  llm.setMockReply({ people: [], business: { summary: "x", industry: "y" }, opener_line: "Other freelancers loved this project, see www.x.com" });
  r = await getInsights(BODY);
  assert.equal(r.openerLine, null);
});

test("insights: input is trimmed and needs a job", async () => {
  const v = validateInput({ job: { title: "t".repeat(500) }, people: Array(9).fill({ name: "A", quotes: ["q"] }) });
  assert.equal(v.job.title.length, 200);
  assert.equal(v.people.length, 5);
  await assert.rejects(getInsights({ people: [] }), /required/);
  assert.match(buildPrompt(validateInput(BODY)), /Thanks to Sarah/);
});

test("insights: model failure surfaces as an error", async () => {
  llm.setMockReply(new Error("model down"));
  await assert.rejects(getInsights(BODY), /model down/);
});

test("site check: private addresses blocked, guesses sensible", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.20.0.1", "169.254.1.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    assert.ok(isPrivateIp(ip), ip);
  }
  assert.ok(!isPrivateIp("93.184.216.34"));
  await assert.rejects(assertPublicHost("localhost"), /invalid hostname|not a public/);
  assert.deepEqual(guessDomains("MentorTheCoach-SeaplaceGroup"), ["mentorthecoach.com", "seaplacegroup.com", "mentorthecoachseaplacegroup.com"]);
});

test("site check: match, no match and parked pages", () => {
  const { analysePage } = require("../backend/lib/sitecheck");
  const ctx = { people: ["Dana Reed"], companies: ["BrightCoach-HarborGroup"], city: "Sarasota" };
  const blank = () => ({ matches: {} });
  let r = analysePage({ status: 200, finalUrl: "https://brightcoach.com/", html:
    "<title>BrightCoach | Coaching</title><meta name=description content='Coaching in Sarasota'><p>Founded by Dana Reed. Part of Bright Coach Harbor Group.</p>" }, ctx, blank());
  assert.equal(r.verdict, "match");
  assert.deepEqual(r.matches.people, ["Dana Reed"]);
  assert.equal(r.matches.city, true);
  assert.equal(r.title, "BrightCoach | Coaching");

  r = analysePage({ status: 200, finalUrl: "https://other.com/", html: "<title>Plumbing</title><p>Pipes in Ohio</p>" }, ctx, blank());
  assert.equal(r.verdict, "no_match");

  r = analysePage({ status: 200, finalUrl: "https://www.hugedomains.com/domain_profile.cfm?d=x", html: "<title>Sarasota Dana Reed</title>" }, ctx, blank());
  assert.equal(r.verdict, "parked");
  assert.deepEqual(r.matches.people, []);
});

test("server: health, CORS limited to the extension", async () => {
  const srv = createApp().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const h = await (await fetch(`${base}/health`)).json();
    assert.equal(h.ok, true);
    const ext = await fetch(`${base}/health`, { headers: { Origin: "chrome-extension://abc" } });
    assert.equal(ext.headers.get("access-control-allow-origin"), "chrome-extension://abc");
    const web = await fetch(`${base}/health`, { headers: { Origin: "https://evil.example" } });
    assert.equal(web.headers.get("access-control-allow-origin"), null);
    const bad = await fetch(`${base}/insights`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(bad.status, 400);
  } finally {
    srv.close();
  }
});
