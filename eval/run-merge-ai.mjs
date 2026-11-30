import { planMerge } from "../src/lib/merge.js";

const api = process.env.CODECLIP_API || "http://127.0.0.1:8787";

const cases = [
  {
    id: "deterministic-edit",
    language: "Python",
    filename: "sample.py",
    existing: "def first():\n    return 1\n\ndef second():\n    return 2\n",
    incoming: "def first():\n    return 10\n",
    expectProvider: "deterministic",
  },
  {
    id: "ambiguous-return",
    language: "Python",
    filename: "ambiguous.py",
    existing: "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n",
    incoming: "    return 1\n",
    expectProvider: "ollama",
  },
  {
    id: "ambiguous-reorder",
    language: "JavaScript",
    filename: "order.js",
    existing: "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n",
    incoming: "function b() {\n  return 2;\n}\n\nfunction a() {\n  return 1;\n}\n",
    expectProvider: "ollama",
  },
];

let health;
try {
  health = await (await fetch(new URL("/api/health", api), { signal: AbortSignal.timeout(5000) })).json();
} catch (error) {
  console.log(JSON.stringify({
    measured: false,
    reason: `Companion health check failed at ${api}: ${error.message}`,
  }, null, 2));
  process.exit(0);
}

if (!health.localInferenceAvailable) {
  console.log(JSON.stringify({
    measured: false,
    reason: "Local inference is not available. No merge output was invented.",
    health,
  }, null, 2));
  process.exit(0);
}

const results = [];
for (const item of cases) {
  const planned = planMerge(item.existing, item.incoming);
  const started = Date.now();
  const response = await fetch(new URL("/api/merge", api), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: item.filename,
      language: item.language,
      existingCode: item.existing,
      incomingCode: item.incoming,
      regions: planned.regions,
    }),
    signal: AbortSignal.timeout(180000),
  });
  const body = await response.json();
  const callsModel = planned.ambiguous;
  results.push({
    id: item.id,
    status: response.status,
    localPlan: planned.strategy,
    localAmbiguous: planned.ambiguous,
    provider: body.provider || "",
    error: body.error || "",
    message: body.message || "",
    strategy: body.strategy || "",
    explanation: body.explanation || "",
    durationMs: body.durationMs ?? Date.now() - started,
    code: body.code || "",
    preservedUnrelated: item.id === "deterministic-edit" ? String(body.code || "").includes("def second()") : null,
    modelCalledOnlyWhenAmbiguous: callsModel ? body.provider === "ollama" || Boolean(body.error) : body.provider === "deterministic",
  });
  console.error(`${item.id} ${response.status} ${body.provider || body.error}`);
}

console.log(JSON.stringify({
  measured: true,
  api,
  health: {
    localInferenceAvailable: health.localInferenceAvailable,
    cloudFallbackEnabled: health.cloudFallbackEnabled,
  },
  results,
}, null, 2));
