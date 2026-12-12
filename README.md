# Client Lens

Chrome extension that reads freelancers' public reviews of an Upwork client and shows the names they mention most, with evidence. Optional local backend adds AI insights and a company-website check.

## Rules it follows
- Names come only from review text (rule engine in `extension/entities.js`); the AI never adds names (`backend/lib/insights.js` drops any it invents).
- Only freelancer → client feedback is used; duplicate review text counts once.
- Confidence is strong / possible / weak, never "confirmed". Every lead shows its quotes.
- Website check is for companies/domains only, never people. Private/local addresses are blocked.
- Client risk, hiring pattern and proposal checklist (`extension/signals.js`) are fixed rules on Upwork's own numbers and text; each signal shows its numbers or quote. AI checklist items must quote the job post or they are dropped.
- Runs only on the job page you open; no automated proposals, no login bypass. No API keys in the extension.

## Run
```bash
cd ~/Documents/Upwork-Project/backend
npm install
cp .env.example .env        # defaults: local Ollama, qwen3.5:9b
npm start                   # http://127.0.0.1:3000
```
Ollama must be running (`ollama serve`) with the model pulled (`ollama pull qwen3.5:9b`).
Extension: chrome://extensions → Developer mode → Load unpacked → `extension/` (press reload after updates).

## Test
```bash
cd ~/Documents/Upwork-Project && node --test tests/*.test.js
```

## Layout
- `extension/content.js`: reads job page (embedded `#__NUXT_DATA__`, DOM fallback)
- `extension/entities.js`: identity engine (no AI), incl. company named in the job post
- `extension/signals.js`: risk score, how the client hires, proposal checklist, competition (no AI)
- `extension/popup.*`: UI
- `backend/server.js`: `/health`, `/insights`, `/site-check` (CORS: extension only, 30 req/min)
- `backend/lib/llm.js`: Ollama / OpenAI / mock
