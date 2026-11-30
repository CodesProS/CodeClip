import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const model = process.env.OLLAMA_MODEL || "qwen3-vl:4b-instruct";
const base = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
const snippets = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/snippets.json"), "utf8"),
);

function levenshtein(left, right) {
  const rows = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
  for (let i = 0; i <= left.length; i++) rows[i][0] = i;
  for (let j = 0; j <= right.length; j++) rows[0][j] = j;
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[left.length][right.length];
}

async function modelReady() {
  try {
    const response = await fetch(new URL("/api/tags", base), { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return false;
    const body = await response.json();
    return (body.models || []).some((item) => item.name === model);
  } catch {
    return false;
  }
}

if (!(await modelReady())) {
  console.log(
    `Extraction evaluation was not executed. Ollama or ${model} is not available at ${base}.`,
  );
  console.log(`Fixture count: ${snippets.length}. No accuracy, latency, or memory numbers were measured.`);
  process.exit(0);
}

console.log("Model is installed. This script does not render screenshots or call the model unless IMAGE_DIR is set.");
if (!process.env.IMAGE_DIR) {
  console.log("Set IMAGE_DIR to a folder of <id>.png screenshots to score them. No numbers were invented.");
  process.exit(0);
}

const results = [];
for (const snippet of snippets) {
  const started = Date.now();
  const response = await fetch(new URL("/api/chat", base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: "Transcribe the screenshot. Return JSON with code, language, and visibleFilename." },
        { role: "user", content: snippet.id, images: [readFileSync(join(process.env.IMAGE_DIR, `${snippet.id}.png`)).toString("base64")] },
      ],
    }),
  });
  const body = await response.json();
  const text = body?.message?.content || "";
  const distance = levenshtein(snippet.code, text);
  const expectedLines = snippet.code.split("\n");
  const actualLines = text.split("\n");
  const exactLines = expectedLines.filter((line, index) => line === actualLines[index]).length;
  results.push({
    id: snippet.id,
    language: snippet.language,
    durationMs: Date.now() - started,
    characterErrorRate: distance / Math.max(snippet.code.length, 1),
    exactLineRate: exactLines / Math.max(expectedLines.length, 1),
  });
}
console.log(JSON.stringify({ measured: true, model, results }, null, 2));
