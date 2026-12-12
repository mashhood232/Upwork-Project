// One interface for every model: generateJson(system, prompt, schema) -> object.
// LLM_PROVIDER=ollama (default, free, local) | openai | mock (tests).

const PROVIDER = (process.env.LLM_PROVIDER || "ollama").toLowerCase();
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3.5:9b";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS || 90000);

async function ollama(system, prompt, schema) {
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      stream: false,
      think: false,
      format: schema,
      options: { temperature: 0.2, num_ctx: 8192 },
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
  const data = await res.json();
  return JSON.parse(data.message.content);
}

async function openai(system, prompt, schema) {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not set");
  const OpenAI = require("openai");
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: TIMEOUT_MS });
  const r = await client.chat.completions.create({
    model: OPENAI_MODEL,
    temperature: 0.2,
    response_format: { type: "json_schema", json_schema: { name: "result", schema, strict: false } },
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
  });
  return JSON.parse(r.choices[0].message.content);
}

// Deterministic stand-in so tests never need a model.
let mockReply = null;
function setMockReply(obj) {
  mockReply = obj;
}
async function mock() {
  if (mockReply instanceof Error) throw mockReply;
  return JSON.parse(JSON.stringify(mockReply || {}));
}

async function generateJson(system, prompt, schema) {
  if (PROVIDER === "mock") return mock();
  if (PROVIDER === "openai") return openai(system, prompt, schema);
  return ollama(system, prompt, schema);
}

function describe() {
  return {
    provider: PROVIDER,
    model: PROVIDER === "openai" ? OPENAI_MODEL : PROVIDER === "ollama" ? OLLAMA_MODEL : "mock",
  };
}

module.exports = { generateJson, describe, setMockReply };
