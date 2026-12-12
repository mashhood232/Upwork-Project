// AI insights: classifies roles of names the rule engine ALREADY found,
// summarises the business, and drafts one opening line.
// The model never decides who the names are and cannot add new ones:
// everything it returns is checked against the input before use.

const { generateJson } = require("./llm");

const ROLES = ["client_owner", "manager", "team_member", "unclear"];

const SYSTEM = `You help a freelancer understand an Upwork client before writing a proposal.
You receive the job post and names that other freelancers mentioned in their reviews of this client, with quotes.
Rules:
- Only use the names given. Never invent a person, company, website or fact.
- role: "client_owner" if the quotes suggest this person hires/owns the business; "manager" for a project manager, assistant or manager working for the client; "team_member" for other staff; "unclear" if the quotes do not say.
- reason: one short sentence quoting or paraphrasing the evidence.
- business.summary: what the client's business does or sells, max 12 words, e.g. "Coaching programmes and fine art sales". Use the job post and past job titles (websites, products and services they mention count). Only write "unclear" if they give no hint at all.
- business.industry: one or two words, or "unclear".
- checklist: up to 8 things the job post asks applicants to include, answer or do in their proposal (e.g. rate, portfolio links, a question to answer, a word to start with). item: a short instruction to the freelancer. quote: the exact words copied from the job description that ask for it. Skip anything the job post does not ask for. Empty list if none.
- opener_line: one sentence (max 35 words) the freelancer could write right after "Hi <name>,". It must be about the client's project in the job post. Do not include any name, do not mention reviews or other freelancers, no flattery, no promises.
Plain text only. Return JSON.`;

const SCHEMA = {
  type: "object",
  properties: {
    people: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          role: { type: "string", enum: ROLES },
          reason: { type: "string" },
        },
        required: ["name", "role", "reason"],
      },
    },
    business: {
      type: "object",
      properties: { summary: { type: "string" }, industry: { type: "string" } },
      required: ["summary", "industry"],
    },
    checklist: {
      type: "array",
      items: {
        type: "object",
        properties: { item: { type: "string" }, quote: { type: "string" } },
        required: ["item", "quote"],
      },
    },
    opener_line: { type: "string" },
  },
  required: ["people", "business", "checklist", "opener_line"],
};

const str = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

// ---------- input ----------
function validateInput(body) {
  const b = body && typeof body === "object" ? body : {};
  const job = b.job || {};
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 5).map((p) => ({
    name: str(p && p.name, 60),
    confidence: str(p && p.confidence, 10),
    roleHints: (Array.isArray(p && p.roleHints) ? p.roleHints : []).slice(0, 5).map((r) => str(r, 30)),
    quotes: (Array.isArray(p && p.quotes) ? p.quotes : []).slice(0, 6).map((q) => str(q, 300)).filter(Boolean),
  })).filter((p) => p.name);
  const companies = (Array.isArray(b.companies) ? b.companies : []).slice(0, 5).map((c) => ({
    name: str(c && c.name, 80),
    quotes: (Array.isArray(c && c.quotes) ? c.quotes : []).slice(0, 3).map((q) => str(q, 300)).filter(Boolean),
  })).filter((c) => c.name);
  return {
    job: { title: str(job.title, 200), description: str(job.description, 12000) },
    pastTitles: (Array.isArray(b.pastTitles) ? b.pastTitles : []).slice(0, 25).map((t) => str(t, 120)).filter(Boolean),
    people,
    companies,
  };
}

function buildPrompt(input) {
  const lines = [];
  lines.push(`JOB TITLE: ${input.job.title || "(none)"}`);
  lines.push(`JOB DESCRIPTION:\n${input.job.description || "(none)"}`);
  if (input.pastTitles.length) lines.push(`CLIENT'S PAST JOB TITLES:\n- ${input.pastTitles.join("\n- ")}`);
  lines.push("NAMES FROM FREELANCERS' REVIEWS OF THIS CLIENT:");
  if (!input.people.length) lines.push("(none)");
  for (const p of input.people) {
    lines.push(`* ${p.name}${p.roleHints.length ? ` (words near the name: ${p.roleHints.join(", ")})` : ""}`);
    for (const q of p.quotes) lines.push(`  - "${q}"`);
  }
  if (input.companies.length) {
    lines.push("COMPANY NAMES FROM REVIEWS:");
    for (const c of input.companies) {
      lines.push(`* ${c.name}`);
      for (const q of c.quotes) lines.push(`  - "${q}"`);
    }
  }
  lines.push('Return JSON with "people" (one entry per name above), "business", "checklist" and "opener_line".');
  return lines.join("\n");
}

// ---------- output checks ----------
const BAD_OPENER = /\b(review|reviews|feedback|freelancers?|upwork|rating|stars?)\b|https?:|www\.|@/i;

function checkOutput(raw, input) {
  const out = { people: [], business: { summary: "unclear", industry: "unclear" }, checklist: [], openerLine: null, dropped: [] };
  const allowed = new Map(input.people.map((p) => [p.name.toLowerCase(), p.name]));

  for (const p of Array.isArray(raw && raw.people) ? raw.people : []) {
    const key = str(p && p.name, 60).toLowerCase();
    if (!allowed.has(key)) {
      out.dropped.push(`unknown name "${str(p && p.name, 60)}"`);
      continue;
    }
    if (out.people.some((x) => x.name.toLowerCase() === key)) continue;
    out.people.push({
      name: allowed.get(key),
      role: ROLES.includes(p.role) ? p.role : "unclear",
      reason: str(p.reason, 200),
    });
  }

  const biz = (raw && raw.business) || {};
  const unclear = (s) => !s || /\bunclear\b|not (?:clear|specified|provided)/i.test(s);
  out.business.summary = unclear(str(biz.summary, 120)) ? "unclear" : str(biz.summary, 120);
  out.business.industry = unclear(str(biz.industry, 40)) ? "unclear" : str(biz.industry, 40);

  // Checklist items must quote the job post; anything not found there is dropped.
  const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const desc = norm(`${input.job.title} ${input.job.description}`);
  for (const c of Array.isArray(raw && raw.checklist) ? raw.checklist.slice(0, 12) : []) {
    const item = str(c && c.item, 160);
    const quote = str(c && c.quote, 300);
    if (!item || !quote) continue;
    const q = norm(quote);
    if (q.length < 6 || !desc.includes(q)) {
      out.dropped.push(`checklist item without a real quote: "${item.slice(0, 60)}"`);
      continue;
    }
    if (out.checklist.some((x) => norm(x.quote) === q)) continue;
    out.checklist.push({ item, quote });
    if (out.checklist.length >= 8) break;
  }

  let line = str(raw && raw.opener_line, 300);
  const names = input.people.flatMap((p) => p.name.split(" ")).filter((w) => w.length > 2);
  if (line && names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(line))) {
    out.dropped.push("opener contained a name");
    line = "";
  }
  if (line && BAD_OPENER.test(line)) {
    out.dropped.push("opener mentioned reviews, links or contacts");
    line = "";
  }
  out.openerLine = line || null;
  return out;
}

async function getInsights(body) {
  const input = validateInput(body);
  if (!input.job.title && !input.job.description) {
    const e = new Error("job.title or job.description is required");
    e.status = 400;
    throw e;
  }
  const raw = await generateJson(SYSTEM, buildPrompt(input), SCHEMA);
  return checkOutput(raw, input);
}

module.exports = { getInsights, validateInput, buildPrompt, checkOutput, ROLES };
