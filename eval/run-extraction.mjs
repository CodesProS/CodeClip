import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const api = process.env.CODECLIP_API || "http://127.0.0.1:8787";
const manifest = JSON.parse(readFileSync(join(root, "fixtures", "manifest.json"), "utf8"));
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
const selected = manifest.filter((item) => !only || only.includes(item.id));

function levenshtein(left, right) {
  if (left === right) return 0;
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

function normalize(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").replace(/\n+$/, "\n");
}

function linesOf(text) {
  const normalized = normalize(text).replace(/\n$/, "");
  return normalized ? normalized.split("\n") : [];
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function gpu() {
  try {
    const text = execFileSync(
      "nvidia-smi",
      ["--query-gpu=memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 8000 },
    ).trim();
    const [used, total, util] = text.split(",").map((part) => Number(part.trim()));
    return { usedMiB: used, totalMiB: total, utilPercent: util };
  } catch {
    return null;
  }
}

let health;
try {
  const response = await fetch(new URL("/api/health", api), { signal: AbortSignal.timeout(5000) });
  health = await response.json();
} catch (error) {
  console.log(JSON.stringify({
    measured: false,
    reason: `Companion health check failed at ${api}: ${error.message}`,
    fixtureCount: manifest.length,
  }, null, 2));
  process.exit(0);
}

if (!health?.localInferenceAvailable) {
  console.log(JSON.stringify({
    measured: false,
    reason: "The companion is up, but local inference is not available. No accuracy numbers were invented.",
    health,
    fixtureCount: manifest.length,
  }, null, 2));
  process.exit(0);
}

const results = [];
let coldGpu = null;
for (const [index, item] of selected.entries()) {
  const image = readFileSync(join(root, "fixtures", item.image));
  const started = Date.now();
  let body = {};
  let status = 0;
  try {
    const response = await fetch(new URL("/api/extract", api), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image: image.toString("base64"),
        mimeType: "image/png",
        filename: `${item.id}.png`,
        filenameHint: "",
        languageHint: "",
      }),
      signal: AbortSignal.timeout(180000),
    });
    status = response.status;
    body = await response.json();
  } catch (error) {
    body = { error: "request_failed", message: error.message };
  }
  if (index === 0) coldGpu = gpu();
  const expected = normalize(item.visibleCode);
  const actual = normalize(body.code || "");
  const expectedLines = linesOf(expected);
  const actualLines = linesOf(actual);
  const exactLines = expectedLines.filter((line, lineIndex) => line === actualLines[lineIndex]).length;
  const indented = expectedLines.filter((line, lineIndex) => {
    if (!line.trim()) return false;
    const other = actualLines[lineIndex] || "";
    return line.match(/^[ \t]*/)[0] === other.match(/^[ \t]*/)[0] && line.trimEnd() === other.trimEnd();
  }).length;
  const indentDenominators = expectedLines.filter((line) => line.trim()).length;
  const ok = status === 200 && Boolean(actual.trim());
  results.push({
    id: item.id,
    cold: index === 0,
    ok,
    status,
    error: body.error || "",
    language: item.language,
    predictedLanguage: body.language || "",
    languageMatch: body.language === item.language,
    filename: item.filename,
    predictedFilename: body.filename || "",
    filenameMatch: body.filename === item.filename,
    characterErrorRate: ok ? levenshtein(expected, actual) / Math.max(expected.length, 1) : null,
    exactLineRate: ok ? exactLines / Math.max(expectedLines.length, 1) : null,
    indentationRate: ok ? indented / Math.max(indentDenominators, 1) : null,
    durationMs: body.durationMs ?? null,
    wallMs: Date.now() - started,
    provider: body.provider || "",
    model: body.model || "",
    clear: item.clear,
    lineNumbers: item.lineNumbers,
    cropped: item.cropped,
    dark: item.dark,
    small: item.small,
    clutter: item.clutter,
  });
  console.error(`${item.id} ${ok ? "ok" : body.error || status} ${body.durationMs ?? "?"}ms`);
}

const successful = results.filter((item) => item.ok);
const clear = successful.filter((item) => item.clear);
const warm = results.filter((item) => !item.cold && item.ok);

function pack(items, key) {
  return mean(items.map((item) => item[key]).filter((value) => typeof value === "number"));
}

console.log(JSON.stringify({
  measured: true,
  api,
  model: health.model,
  health: {
    express: health.express,
    ollamaReachable: health.ollamaReachable,
    modelInstalled: health.modelInstalled,
    localInferenceAvailable: health.localInferenceAvailable,
    cloudFallbackEnabled: health.cloudFallbackEnabled,
    cloudFallbackConfigured: health.cloudFallbackConfigured,
  },
  method: "POST /api/extract. Character error compares the visible reference with one trailing newline normalized. The first selected fixture is the cold start.",
  count: results.length,
  failureRate: results.filter((item) => !item.ok).length / Math.max(results.length, 1),
  clearCharacterErrorRate: pack(clear, "characterErrorRate"),
  clearExactLineRate: pack(clear, "exactLineRate"),
  clearIndentationRate: pack(clear, "indentationRate"),
  languageAccuracy: mean(successful.map((item) => (item.languageMatch ? 1 : 0))),
  filenameAccuracy: mean(successful.map((item) => (item.filenameMatch ? 1 : 0))),
  coldStartMs: results[0]?.wallMs ?? null,
  warmMeanMs: pack(warm, "wallMs"),
  gpuAfterColdStart: coldGpu,
  gpuAtEnd: gpu(),
  results,
}, null, 2));
