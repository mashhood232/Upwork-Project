// Client Lens background worker: loads boost bids for the popup and for
// auto-refresh on job pages (see boost-loader.js).
importScripts("boost-loader.js");

chrome.runtime.onMessage.addListener((req, sender, send) => {
  if (!req || req.action !== "fetchBoost") return false;
  const opener = req.tabId || (sender.tab && sender.tab.id) || null;
  BoostLoader.fetchBoost(req.jobId, opener, !!req.force)
    .then(send, (e) => send({ ok: false, error: String((e && e.message) || e) }));
  return true; // async reply
});
