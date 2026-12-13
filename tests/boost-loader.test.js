// Background bid loader with a fake chrome API. Run: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert/strict");

function fakeChrome({ save = true } = {}) {
  const ev = () => { const fns = new Set(); return { addListener: (f) => fns.add(f), removeListener: (f) => fns.delete(f), fire: (...a) => [...fns].forEach((f) => f(...a)), size: () => fns.size }; };
  const log = { created: [], removed: [], injected: [] };
  const chrome = {
    tabs: {
      onUpdated: ev(), onRemoved: ev(),
      get: async (id) => ({ id, windowId: 7, index: 2 }),
      create: async (opts) => {
        log.created.push(opts);
        const tab = { id: 99 };
        setTimeout(() => chrome.tabs.onUpdated.fire(99, { status: "complete" }), 10);
        return tab;
      },
      remove: async (id) => { log.removed.push(id); },
    },
    scripting: {
      executeScript: async (o) => {
        log.injected.push(o);
        // boost-watch.js in that tab saves the table.
        if (save) setTimeout(() => chrome.storage.onChanged.fire({ "boost:abc123": { newValue: { bids: [], checkedAt: new Date().toISOString() } } }, "local"), 10);
      },
    },
    storage: { onChanged: ev() },
  };
  return { chrome, log };
}

function loadLoader(chrome) {
  global.chrome = chrome;
  delete require.cache[require.resolve("../extension/boost-loader.js")];
  global.self = {};
  require("../extension/boost-loader.js");
  return global.self.BoostLoader;
}

test("loader: opens the Apply page in a background tab next to the user's tab, reads, closes it", async () => {
  const { chrome, log } = fakeChrome();
  const L = loadLoader(chrome);
  const res = await L.fetchBoost("abc123", 5, true);
  assert.deepEqual(res, { ok: true });
  assert.equal(log.created[0].url, "https://www.upwork.com/nx/proposals/job/~abc123/apply/");
  assert.equal(log.created[0].active, false);
  assert.equal(log.created[0].index, 3);
  assert.equal(log.injected[0].files[0], "boost-watch.js");
  assert.deepEqual(log.removed, [99]);
  assert.equal(chrome.storage.onChanged.size(), 0);
});

test("loader: rejects bad job ids and skips repeat automatic loads", async () => {
  const { chrome, log } = fakeChrome();
  const L = loadLoader(chrome);
  assert.equal((await L.fetchBoost("../x", 5)).ok, false);
  await L.fetchBoost("abc123", 5, false);
  const again = await L.fetchBoost("abc123", 5, false);
  assert.equal(again.skipped, true);
  assert.equal(log.created.length, 1);
});
