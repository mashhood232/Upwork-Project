// Company website check. For a website or company name found in reviews,
// open the site and see whether it mentions the same names / city.
// Companies only: this never searches for people.
//
// Safety: only public hostnames (no localhost/private IPs), https first,
// short timeout, size cap, max 3 redirects each re-checked.

const dns = require("node:dns").promises;
const net = require("node:net");

// Domain-for-sale and parking pages: never a company site.
const PARKED_HOSTS = /(^|\.)(hugedomains|sedo|sedoparking|dan|afternic|undeveloped|parkingcrew|bodis|above|domainmarket|buydomains)\.com$/i;
const PARKED_TEXT = /\b(this domain (is|may be) for sale|buy this domain|domain is parked|parked free|make an offer on this domain)\b/i;

const MAX_BYTES = 600 * 1024;
const TIMEOUT_MS = 7000;
const DOMAIN_RE = /^(?=.{4,100}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
    );
  }
  const l = ip.toLowerCase();
  if (l.startsWith("::ffff:")) return isPrivateIp(l.slice(7));
  return l === "::" || l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80") || l.startsWith("ff");
}

async function assertPublicHost(host) {
  if (!DOMAIN_RE.test(host)) throw new Error("invalid hostname");
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("not a public address");
}

async function fetchPage(domain) {
  let url = `https://${domain}/`;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("bad protocol");
    await assertPublicHost(u.hostname);
    const res = await fetch(u, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; ClientLens/0.3; site check)", Accept: "text/html" },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location"), u).toString();
      continue;
    }
    const type = res.headers.get("content-type") || "";
    let html = "";
    if (/text\/html|application\/xhtml/i.test(type) && res.body) {
      const reader = res.body.getReader();
      let got = 0;
      const chunks = [];
      while (got < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
      }
      reader.cancel().catch(() => {});
      html = Buffer.concat(chunks).toString("utf8");
    }
    return { status: res.status, finalUrl: u.toString(), html };
  }
  throw new Error("too many redirects");
}

const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
const meta = (html, re) => {
  const m = html.match(re);
  return m ? decode(m[1]).replace(/\s+/g, " ").trim().slice(0, 200) : null;
};

function pageText(html) {
  return decode(
    html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ");
}

const mentions = (text, phrase) =>
  phrase && phrase.length > 2 && new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-\s]+/g, "[-\\s]?")}\\b`, "i").test(text);

// "MentorTheCoach-SeaplaceGroup" -> mentorthecoach.com, seaplacegroup.com, mentorthecoachseaplacegroup.com
function guessDomains(companyName) {
  const parts = companyName.split(/[-\s]+/).map((p) => p.toLowerCase().replace(/[^a-z0-9]/g, "")).filter((p) => p.length >= 4);
  const whole = companyName.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [...new Set([...parts, whole].filter((p) => p.length >= 4 && p.length <= 40))].slice(0, 3).map((p) => `${p}.com`);
}

async function checkOne(domain, source, ctx) {
  const result = { domain, source, reachable: false, status: null, finalUrl: null, title: null, description: null, matches: { people: [], companies: [], city: false }, verdict: "unreachable" };
  try {
    analysePage(await fetchPage(domain), ctx, result);
  } catch (e) {
    result.error = String(e.message || e).slice(0, 120);
  }
  return result;
}

function analysePage(page, ctx, result) {
  {
    result.status = page.status;
    result.finalUrl = page.finalUrl;
    result.reachable = page.status >= 200 && page.status < 400;
    const html = page.html;
    result.title = meta(html, /<title[^>]*>([\s\S]*?)<\/title>/i);
    result.description =
      meta(html, /<meta[^>]+name=["']?description["']?[^>]*content=["']?([^"'>]*)/i) ||
      meta(html, /<meta[^>]+property=["']?og:description["']?[^>]*content=["']?([^"'>]*)/i);
    const siteName = meta(html, /<meta[^>]+property=["']?og:site_name["']?[^>]*content=["']?([^"'>]*)/i);
    const text = `${result.title || ""} ${siteName || ""} ${result.description || ""} ${pageText(html)}`;
    result.matches.people = ctx.people.filter((n) => mentions(text, n));
    result.matches.companies = ctx.companies.filter((c) => mentions(text, c));
    result.matches.city = !!(ctx.city && mentions(text, ctx.city));
    const hits = result.matches.people.length + result.matches.companies.length + (result.matches.city ? 1 : 0);
    const finalHost = result.finalUrl ? new URL(result.finalUrl).hostname : "";
    const parked = PARKED_HOSTS.test(finalHost) || PARKED_TEXT.test(`${result.title || ""} ${text.slice(0, 3000)}`);
    result.verdict = parked ? "parked" : !result.reachable ? "unreachable" : hits ? "match" : "no_match";
    if (parked) result.matches = { people: [], companies: [], city: false };
  }
  return result;
}

async function checkSites(body) {
  const b = body && typeof body === "object" ? body : {};
  const clean = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const people = (Array.isArray(b.people) ? b.people : []).map((x) => clean(x, 60)).filter(Boolean).slice(0, 5);
  const companies = (Array.isArray(b.companies) ? b.companies : []).map((x) => clean(x, 80)).filter(Boolean).slice(0, 5);
  const domains = (Array.isArray(b.domains) ? b.domains : []).map((d) => clean(d, 100).toLowerCase().replace(/^www\./, "")).filter((d) => DOMAIN_RE.test(d));

  const targets = new Map();
  for (const d of domains) targets.set(d, "found");
  for (const c of companies) for (const g of guessDomains(c)) if (!targets.has(g)) targets.set(g, `guessed from "${c}"`);

  const ctx = { people, companies, city: clean(b.city, 60) || null };
  const list = [...targets.entries()].slice(0, 8);
  const results = await Promise.all(list.map(([d, src]) => checkOne(d, src, ctx)));
  // A guessed domain is only worth showing if it mentions something we know.
  return results.filter((r) => r.source === "found" || r.verdict === "match");
}

module.exports = { checkSites, analysePage, guessDomains, isPrivateIp, assertPublicHost };
