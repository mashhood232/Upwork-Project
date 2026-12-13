// Live boost bids. Runs on Upwork pages but only acts on a job's proposal
// page (/nx/proposals/job/~ID/apply/). It reads the "Boost your proposal"
// table Upwork shows the user and saves it to chrome.storage.local as
// "boost:<jobId>" every time it changes, so Client Lens updates at once.
// That page is either open in the user's tab or opened briefly in a
// background tab by background.js.
//
// It never calls Upwork's API. The only click is Upwork's own "Refresh Bids
// List" button: when the user presses "Refresh bids" in Client Lens, or, if
// the user turned on auto-refresh, at most once a minute while this tab is
// visible, switching itself off after 30 minutes. With auto-refresh on and a
// job page open instead, the same timer asks background.js to reload that
// job's bids in a background tab.

(() => {
  if (window.__clBoostWatch) return;
  window.__clBoostWatch = true;

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const APPLY_RE = /\/proposals\/job\/(?:[^/?#]*_)?~(\w+)\/apply/;
  const jobId = () => (location.pathname.match(APPLY_RE) || [])[1] || null;
  // The table says "No bids" in every row when nobody has boosted.
  const findTable = () =>
    [...document.querySelectorAll("table")].find((t) => /Rank/.test(t.innerText) && /\bBids?\b/.test(t.innerText)) || null;

  // Upwork first draws the table with "No bids" placeholders and fills it
  // when its bid request returns, so count finished bid requests.
  let bidRequests = 0;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (/alias=gql-query-bidsjobpostuid/.test(e.name)) bidRequests++;
      if (bidRequests) schedule();
    }).observe({ type: "resource", buffered: true });
  } catch {}

  function read() {
    const table = findTable();
    if (!table) return null;
    const text = document.body.innerText || "";
    const bids = [...table.querySelectorAll("tr")]
      .map((r) => [...r.querySelectorAll("th,td")].map((c) => clean(c.innerText)))
      .map((cells) => {
        const rank = cells.map((c) => c.match(/^(\d+)(?:st|nd|rd|th) place$/i)).find(Boolean);
        const bid = cells.map((c) => c.match(/^(\d+) Connects?$/i)).find(Boolean);
        const when = cells.find((c) => /\bago\b|^now$/i.test(c)) || null;
        return rank && bid ? { rank: +rank[1], connects: +bid[1], when } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.rank - b.rank);
    const top = text.match(/Bid (\d+) Connects? or higher to be ranked in (\d+)(?:st|nd|rd|th) place/i);
    const bal = text.match(/Remaining balance:\s*(\d+)\s*Connects/i);
    const req = text.match(/Required for proposal:\s*(\d+)\s*Connects/i);
    return {
      bids,
      toRank: top ? { connects: +top[1], rank: +top[2] } : null,
      balance: bal ? +bal[1] : null,
      required: req ? +req[1] : null,
    };
  }

  // Amounts in `now` that were not in `before` (each amount counted once).
  function newBids(before, now) {
    const left = before.map((x) => x.connects);
    return now.filter((x) => {
      const i = left.indexOf(x.connects);
      if (i >= 0) { left.splice(i, 1); return false; }
      return true;
    });
  }

  let tableSince = 0;
  let waitTimer = null;
  async function save(confirmEmpty) {
    const id = jobId();
    if (!id) return;
    const b = read();
    if (!b) return;
    tableSince = tableSince || Date.now();
    // Only trust the table once Upwork's bid request has finished, or it
    // shows real bids, or it has stayed as it is for 4 seconds.
    const ready = bidRequests > 0 || b.bids.length > 0 || Date.now() - tableSince > 4000;
    if (!ready) { clearTimeout(waitTimer); waitTimer = setTimeout(save, 1000); return; }

    const storeKey = "boost:" + id;
    let old = null;
    try { old = (await chrome.storage.local.get(storeKey))[storeKey] || null; } catch {}
    // While Upwork reloads the list the table is briefly empty: only accept
    // an empty list if it is still empty two seconds later.
    if (!b.bids.length && old && old.bids && old.bids.length && confirmEmpty !== true) {
      clearTimeout(waitTimer);
      waitTimer = setTimeout(() => save(true), 2000);
      return;
    }
    const now = new Date().toISOString();
    const sig = (x) => JSON.stringify([x.bids.map((y) => [y.rank, y.connects]), x.toRank, x.balance, x.required]);
    if (old && old.bids && sig(old) === sig(b)) {
      // Same bids: keep them, refresh the "x ago" labels and the check time.
      try { await chrome.storage.local.set({ [storeKey]: { ...old, bids: b.bids, checkedAt: now } }); } catch {}
      return;
    }
    const fresh = old && old.bids ? newBids(old.bids, b.bids) : [];
    const changes = ((old && old.changes) || []).concat(fresh.map((x) => ({ connects: x.connects, rank: x.rank, at: now }))).slice(-10);
    try { await chrome.storage.local.set({ [storeKey]: { ...b, readAt: now, checkedAt: now, changes } }); } catch {}
  }

  // Coalesce bursts of DOM changes into one read.
  let timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(save, 400); }

  let watched = null;
  const mo = new MutationObserver(schedule);
  function attach() {
    if (!jobId()) { if (watched) { mo.disconnect(); watched = null; } return; }
    const t = findTable();
    if (t && t !== watched) {
      mo.disconnect();
      // Watch the table and the "Bid N Connects or higher" line around it.
      mo.observe(t.closest("section") || t.parentElement || t, { subtree: true, childList: true, characterData: true });
      watched = t;
      schedule();
    }
  }
  // Upwork renders the page in steps and can change pages without a reload.
  attach();
  setInterval(attach, 1500);

  function clickRefresh() {
    const t = findTable();
    const btn = t && [...t.querySelectorAll("button")].find((b) => /refresh/i.test(`${b.innerText} ${b.getAttribute("aria-label") || ""} ${b.title || ""}`));
    if (!btn) return false;
    btn.click();
    return true;
  }

  // "Refresh bids" in Client Lens: press Upwork's own refresh button once.
  chrome.runtime.onMessage.addListener((req, _s, send) => {
    if (!req || req.action !== "refreshBoost") return false;
    send(clickRefresh() ? { ok: true } : { ok: false, error: "Refresh button not found on this page." });
    return false;
  });

  // ---------- opt-in auto-refresh ----------
  // Setting (chrome.storage.local "autoRefresh"): { on, seconds, startedAt }.
  const MIN_SECONDS = 60;
  const MAX_RUN_MS = 30 * 60 * 1000;
  let auto = { on: false };
  let autoTimer = null;

  // On a job page or the Find Work panel, auto-refresh asks background.js to
  // reload the bids, but only for jobs whose bids were already loaded once.
  const JOB_RE = /(?:\/jobs\/|\/details\/)(?:[^/?#]*_)?~(\w+)/;
  async function refreshFromJobPage() {
    const id = (location.pathname.match(JOB_RE) || [])[1];
    if (!id) return;
    const has = (await chrome.storage.local.get("boost:" + id))["boost:" + id];
    if (has) chrome.runtime.sendMessage({ action: "fetchBoost", jobId: id }).catch(() => {});
  }

  function tick() {
    if (!auto.on) return;
    if (Date.now() - new Date(auto.startedAt || 0) > MAX_RUN_MS) {
      chrome.storage.local.set({ autoRefresh: { ...auto, on: false, stoppedAt: new Date().toISOString(), stoppedReason: "30-minute limit" } }).catch(() => {});
      return;
    }
    if (document.visibilityState !== "visible") return;
    if (jobId()) clickRefresh();
    else refreshFromJobPage().catch(() => {});
  }

  function applyAuto(v) {
    auto = { on: false, ...(v || {}) };
    clearInterval(autoTimer);
    autoTimer = null;
    if (auto.on) autoTimer = setInterval(tick, Math.max(MIN_SECONDS, auto.seconds || MIN_SECONDS) * 1000);
  }

  chrome.storage.local.get("autoRefresh").then((r) => applyAuto(r.autoRefresh)).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.autoRefresh) applyAuto(changes.autoRefresh.newValue);
  });
})();
