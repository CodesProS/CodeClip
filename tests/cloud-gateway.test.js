import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../cloud/src/index.js";
import { memoryStore, reserveQuota } from "../cloud/src/quota.js";
import { checkTurnstile } from "../cloud/src/security.js";
import { buildCompilerRequest, normalizeCompilerResult } from "../cloud/src/providers/compiler.js";
import { planResize } from "../src/lib/imagePrep.js";
import { routeExtraction } from "../src/lib/providerRouting.js";
import { createPythonLoader } from "../src/lib/runner.js";

const NOW = Date.parse("2026-11-29T18:00:00.000Z");

function baseEnv(overrides = {}) {
  return {
    CLOUD_INFERENCE_ENABLED: "true",
    CLOUD_COMPILE_ENABLED: "true",
    GEMINI_API_KEY: "test-gemini-key",
    ONLINECOMPILER_API_KEY: "test-compiler-key",
    TURNSTILE_SECRET_KEY: "test-turnstile-secret",
    GEMINI_MODEL: "gemini-3.8-flash",
    ALLOWED_ORIGINS: "https://nihalcode.github.io,https://codespros.github.io,http://127.0.0.1:8787",
    ...overrides,
  };
}

function post(path, body, { origin = "https://nihalcode.github.io", ip = "203.0.113.8" } = {}) {
  return new Request(`https://codeclip.test${path}`, {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/json",
      "CF-Connecting-IP": ip,
    },
    body: JSON.stringify({ turnstileToken: "token-a", ...body }),
  });
}

function deps(store, extras = {}) {
  let chain = Promise.resolve();
  return {
    now: () => NOW,
    reserve: (payload) => {
      const run = chain.then(() => reserveQuota(store, payload));
      chain = run.then(
        () => {},
        () => {},
      );
      return run;
    },
    siteverify: async () => ({
      text: async () =>
        JSON.stringify({
          success: true,
          hostname: "nihalcode.github.io",
          action: extras.action || "extract",
          challenge_ts: new Date(NOW).toISOString(),
        }),
    }),
    fetch: extras.fetch || (async () => ({ ok: true, status: 200, json: async () => ({}) })),
  };
}

test("hosted health reports capabilities and hides secrets", async () => {
  const response = await handle(
    new Request("https://codeclip.test/api/health", {
      headers: { Origin: "https://nihalcode.github.io" },
    }),
    baseEnv(),
    deps(memoryStore()),
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.cloudInferenceAvailable, true);
  assert.equal(body.compilerAvailable, true);
  assert.deepEqual(body.supportedExecutionLanguages, ["Java", "C", "C++"]);
  assert.equal(JSON.stringify(body).includes("test-gemini-key"), false);
  assert.equal(JSON.stringify(body).includes("test-turnstile-secret"), false);
});

test("a foreign origin and a disabled provider are rejected before upstream work", async () => {
  const store = memoryStore();
  let called = false;
  const foreign = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png" }, { origin: "https://evil.example" }),
    baseEnv(),
    deps(store, { fetch: async () => { called = true; return { ok: true, json: async () => ({}) }; } }),
  );
  assert.equal(foreign.status, 403);
  const off = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png" }),
    baseEnv({ CLOUD_INFERENCE_ENABLED: "false" }),
    deps(store, { fetch: async () => { called = true; return { ok: true, json: async () => ({}) }; } }),
  );
  const body = await off.json();
  assert.equal(off.status, 503);
  assert.equal(body.error, "cloud_disabled");
  assert.equal(called, false);
});

test("turnstile hostname, expiry, replay, and rate limits stop expensive calls", async () => {
  const badHost = checkTurnstile(
    { success: true, hostname: "evil.example", action: "extract", challenge_ts: new Date(NOW).toISOString() },
    { hostname: "nihalcode.github.io", action: "extract", now: NOW },
  );
  assert.equal(badHost.code, "turnstile_hostname");
  const expired = checkTurnstile(
    { success: true, hostname: "nihalcode.github.io", action: "extract", challenge_ts: new Date(NOW - 6 * 60 * 1000).toISOString() },
    { hostname: "nihalcode.github.io", action: "extract", now: NOW },
  );
  assert.equal(expired.code, "turnstile_expired");

  const store = memoryStore();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({
          code: "print(1)\n",
          language: "Python",
          visibleFilename: "",
          confidence: "high",
          warnings: [],
        }) }] } }],
      }),
    };
  };
  const first = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png" }),
    baseEnv(),
    deps(store, { fetch: fetchImpl }),
  );
  assert.equal(first.status, 200);
  const replay = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png" }),
    baseEnv(),
    deps(store, { fetch: fetchImpl }),
  );
  assert.equal((await replay.json()).error, "turnstile_replay");
  const second = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png", turnstileToken: "token-b" }),
    baseEnv(),
    deps(store, { fetch: fetchImpl }),
  );
  assert.equal(second.status, 200);
  const third = await handle(
    post("/api/extract", { image: "abc", mimeType: "image/png", turnstileToken: "token-c" }),
    baseEnv(),
    deps(store, { fetch: fetchImpl }),
  );
  assert.equal((await third.json()).error, "cloud_rate_limited");
  assert.equal(calls, 2);
});

test("concurrent reservations do not exceed the per-minute cap", async () => {
  const store = memoryStore();
  let chain = Promise.resolve();
  const reserve = (payload) => {
    const run = chain.then(() => reserveQuota(store, payload));
    chain = run.then(() => {}, () => {});
    return run;
  };
  const results = await Promise.all(
    [1, 2, 3, 4, 5].map((item) =>
      reserve({
        bucket: "compile",
        ip: "198.51.100.4",
        tokenHash: `hash-${item}`,
        now: NOW,
        perMinute: 5,
        daily: 80,
      }),
    ),
  );
  assert.equal(results.filter((item) => item.ok).length, 5);
  const overflow = await reserve({
    bucket: "compile",
    ip: "198.51.100.4",
    tokenHash: "hash-6",
    now: NOW,
    perMinute: 5,
    daily: 80,
  });
  assert.equal(overflow.code, "rate_limited");
});

test("compiler requests reject bad languages, paths, and map real provider fields", () => {
  const bad = buildCompilerRequest({ language: "Ruby", code: "puts 1" });
  assert.match(bad.error, /not compiled/);
  const java = buildCompilerRequest({
    language: "Java",
    filename: "Hello.java",
    code: "public class Hello { public static void main(String[] args) { System.out.println(\"hi\"); } }",
    stdin: "a\n",
    files: [
      { name: "../secret.env", content: "nope" },
      { name: "Util.java", content: "class Util { static int n() { return 1; } }" },
      { name: "Other.java", content: "class Other { public static void main(String[] args) {} }" },
    ],
  });
  assert.equal(java.body.compiler, "openjdk-25");
  assert.equal(java.body.memory_limit, 256);
  assert.deepEqual(java.body.files.map((file) => file.name), ["Util.java"]);
  assert.deepEqual(java.skipped, ["Other.java"]);
  const result = normalizeCompilerResult({
    output: "hi\n",
    error: "",
    status: "success",
    exit_code: 0,
    time: "0.1",
    memory: "8192",
    truncated: false,
  });
  assert.equal(result.stdout, "hi\n");
  assert.equal(result.stderr, "");
  assert.equal(result.provider, "onlinecompiler");
});

test("hosted extraction flags a wrapped comment and sends the same prompt", async () => {
  const broken =
    "// Calculate the final price including tax and\nshipping for the order before showing it.\nconst total = price + tax + shipping;\n";
  let system = "";
  const response = await handle(
    post("/api/extract", {
      image: "abc",
      mimeType: "image/png",
      languageHint: "JavaScript",
    }),
    baseEnv(),
    deps(memoryStore(), {
      fetch: async (_url, options) => {
        system = JSON.parse(options.body).systemInstruction.parts[0].text;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        code: broken,
                        language: "JavaScript",
                        visibleFilename: "price.js",
                        confidence: "high",
                        warnings: [],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
        };
      },
    }),
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.code, broken);
  assert.equal(body.provider, "gemini");
  assert.equal(body.syntax.state, "invalid");
  assert.equal(body.syntax.reason, "comment-wrap");
  assert.match(system, /wrapped single-line comment/);
  assert.match(system, /Cropped or cut-off text stays cropped/);
});

test("routing stays local-first and cloud requires consent", () => {
  assert.equal(routeExtraction({ mode: "auto", localReady: true, cloudReady: true, consent: false }).provider, "local");
  assert.equal(routeExtraction({ mode: "auto", localReady: false, cloudReady: true, consent: false }).provider, "consent");
  assert.equal(routeExtraction({ mode: "cloud", localReady: true, cloudReady: true, consent: true }).provider, "cloud");
  assert.equal(routeExtraction({ mode: "manual", localReady: true, cloudReady: true, consent: true }).provider, "manual");
  assert.equal(routeExtraction({ mode: "local", localReady: false, cloudReady: true, consent: true }).provider, "unavailable");
});

test("oversized screenshots keep their aspect ratio and pixel cap", () => {
  const wide = planResize(10000, 2000);
  assert.equal(wide.width / wide.height > 4.9, true);
  assert.equal(wide.width <= 8192, true);
  assert.equal(wide.height <= 8192, true);
  assert.equal(wide.width * wide.height <= 12_000_000, true);
  assert.equal(planResize(0, 10), null);
});

test("python initialization is shared, then retried after a failure", async () => {
  let attempts = 0;
  const loader = createPythonLoader({
    load: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("offline");
      return "ready";
    },
    timeoutMs: 1000,
  });
  await assert.rejects(loader.load(), /offline/);
  const again = loader.load();
  const shared = loader.load();
  assert.equal(await again, "ready");
  assert.equal(await shared, "ready");
  assert.equal(attempts, 2);
});
