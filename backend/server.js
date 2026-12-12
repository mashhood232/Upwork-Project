// Client Lens backend. Runs on your machine; the extension talks to it.
// Keeps model access and website fetching out of the browser extension.

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const { getInsights } = require("./lib/insights");
const { checkSites } = require("./lib/sitecheck");
const llm = require("./lib/llm");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1"; // local only by default

function createApp() {
  const app = express();

  // Only the browser extension (and tools without an Origin, like curl) may call this.
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || origin.startsWith("chrome-extension://")) return cb(null, true);
        cb(null, false);
      },
    })
  );
  app.use(express.json({ limit: "100kb" }));

  // Simple per-IP rate limit: 30 requests a minute.
  const hits = new Map();
  app.use((req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    const list = (hits.get(key) || []).filter((t) => now - t < 60000);
    list.push(now);
    hits.set(key, list);
    if (list.length > 30) return res.status(429).json({ ok: false, error: "Too many requests, wait a minute." });
    next();
  });

  app.get("/health", (_req, res) => res.json({ ok: true, llm: llm.describe() }));

  app.post("/insights", async (req, res) => {
    try {
      const result = await getInsights(req.body);
      res.json({ ok: true, llm: llm.describe(), ...result });
    } catch (e) {
      const status = e.status || 502;
      console.error("[insights]", e.message);
      res.status(status).json({
        ok: false,
        error: status === 400 ? e.message : `AI model unavailable: ${e.message}`,
      });
    }
  });

  app.post("/site-check", async (req, res) => {
    try {
      res.json({ ok: true, sites: await checkSites(req.body) });
    } catch (e) {
      console.error("[site-check]", e.message);
      res.status(500).json({ ok: false, error: "Site check failed." });
    }
  });

  return app;
}

if (require.main === module) {
  createApp().listen(PORT, HOST, () => {
    const d = llm.describe();
    console.log(`Client Lens backend on http://${HOST}:${PORT} (LLM: ${d.provider} / ${d.model})`);
  });
}

module.exports = { createApp };
