// Loads a job's boost bids without the user leaving the page they are on.
// Upwork only fetches the bid list on the job's real Apply page (not inside
// a frame), so this opens that page in an inactive tab next to the user's
// tab, makes sure boost-watch.js runs there, waits until it has saved the
// table to chrome.storage.local ("boost:<jobId>"), then closes the tab.
// Nothing on that page is clicked or submitted.
//
// Used by background.js and, if the background worker isn't running, by
// the popup directly.

(function (root) {
  "use strict";

  const running = new Map(); // jobId -> promise (one load per job at a time)
  const lastRun = new Map(); // jobId -> time of the last load
  const MIN_GAP_MS = 45 * 1000; // automatic loads of the same job: at most this often
  const TIMEOUT_MS = 25 * 1000;
  const SETTLE_MS = 1200; // wait for the table to stop changing

  function fetchBoost(jobId, openerTabId, force) {
    if (!/^\w{5,40}$/.test(jobId || "")) return Promise.resolve({ ok: false, error: "Bad job id." });
    if (running.has(jobId)) return running.get(jobId);
    if (!force && Date.now() - (lastRun.get(jobId) || 0) < MIN_GAP_MS) return Promise.resolve({ ok: true, skipped: true });
    lastRun.set(jobId, Date.now());
    const p = load(jobId, openerTabId).finally(() => running.delete(jobId));
    running.set(jobId, p);
    return p;
  }

  async function load(jobId, openerTabId) {
    const key = "boost:" + jobId;
    const started = Date.now();
    const opener = openerTabId ? await chrome.tabs.get(openerTabId).catch(() => null) : null;
    const tab = await chrome.tabs.create({
      url: `https://www.upwork.com/nx/proposals/job/~${jobId}/apply/`,
      active: false,
      ...(opener ? { windowId: opener.windowId, index: opener.index + 1, openerTabId: opener.id } : {}),
    });

    // The manifest also adds boost-watch.js to Upwork pages; injecting it
    // here as well covers an extension that was updated but not reloaded.
    // It guards against running twice.
    const inject = () =>
      chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["boost-watch.js"] }).catch(() => {});
    const onUpdated = (id, info) => { if (id === tab.id && info.status === "complete") inject(); };
    chrome.tabs.onUpdated.addListener(onUpdated);

    try {
      return await new Promise((resolve) => {
        let settle = null;
        const finish = (v) => {
          chrome.storage.onChanged.removeListener(onChange);
          chrome.tabs.onRemoved.removeListener(onClosed);
          clearTimeout(settle);
          clearTimeout(timeout);
          resolve(v);
        };
        const onChange = (changes, area) => {
          if (area !== "local" || !changes[key]) return;
          const v = changes[key].newValue;
          if (!v || new Date(v.checkedAt || 0).getTime() < started) return;
          clearTimeout(settle);
          settle = setTimeout(() => finish({ ok: true }), SETTLE_MS);
        };
        const onClosed = (id) => { if (id === tab.id) finish({ ok: false, error: "The bids tab was closed." }); };
        const timeout = setTimeout(() => finish({ ok: false, error: "Upwork didn't show the bids in time. Try again." }), TIMEOUT_MS);
        chrome.storage.onChanged.addListener(onChange);
        chrome.tabs.onRemoved.addListener(onClosed);
      });
    } finally {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }

  root.BoostLoader = { fetchBoost };
})(typeof self !== "undefined" ? self : this);
