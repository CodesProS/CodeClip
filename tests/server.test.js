import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync, crc32 } from "node:zlib";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer, request as httpRequest } from "node:http";
import { createApp } from "../server/app.js";
import { publicBase } from "../server/config.js";
import { ApiError } from "../server/errors.js";
import { inspectImage } from "../server/services/image.js";
import { createGeminiProvider } from "../server/services/providers/gemini.js";
import { EXTRACTION_SYSTEM } from "../server/prompts/extraction.js";

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

function png(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  const row = Buffer.alloc(1 + width);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const sample = {
  code: "print('hi')\n",
  language: "Python",
  visibleFilename: "hello.py",
  confidence: "high",
  warnings: [],
};

function providers() {
  const calls = [];
  const ollama = {
    id: "ollama",
    model: "qwen3-vl:4b-instruct",
    calls,
    healthResult: { reachable: true, modelInstalled: true },
    async health() {
      return this.healthResult;
    },
    async generate(request) {
      calls.push(request);
      if (this.fail) throw this.fail;
      return {
        content: JSON.stringify(this.payload || sample),
        model: this.model,
        doneReason: "stop",
      };
    },
  };
  const gemini = createGeminiProvider({ enabled: false });
  return { ollama, gemini, calls };
}

async function listen(app) {
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function appWith(extra = {}) {
  const { ollama, gemini } = providers();
  const config = {
    host: "127.0.0.1",
    port: 8787,
    ollamaModel: "qwen3-vl:4b-instruct",
    cloudEnabled: false,
    cloudConfigured: false,
    geminiModel: "gemini-3.8-flash",
    allowedOrigins: ["https://ada.github.io"],
    maxImageBytes: 8 * 1024 * 1024,
    maxDimension: 8192,
    maxPixels: 12_000_000,
    maxCodeChars: 100000,
    maxGeneratedChars: 100000,
    timeoutMs: 90000,
    maxQueue: 2,
  };
  const app = createApp({
    config: { ...config, ...extra.config },
    pairingToken: "pairing-token-for-tests",
    ollama,
    gemini: extra.gemini || gemini,
    ...extra.app,
  });
  return { app, ollama, gemini };
}

async function post(base, path, body, headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("the public base stays /CodeClip/ unless one safe path segment is set", () => {
  assert.equal(publicBase({}), "/CodeClip/");
  assert.equal(publicBase({ CODECLIP_BASE: "/Notes/" }), "/Notes/");
  assert.equal(publicBase({ CODECLIP_BASE: "Notes" }), "/Notes/");
  assert.equal(publicBase({ CODECLIP_BASE: "https://evil.example/" }), "/CodeClip/");
  assert.equal(publicBase({ CODECLIP_BASE: "/a/b/" }), "/CodeClip/");
  assert.equal(publicBase({ CODECLIP_BASE: "/*/" }), "/CodeClip/");
});

test("the local production root redirects to /CodeClip/", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "codeclip-static-"));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>CodeClip</title>");
  const { app } = appWith({
    app: { staticRoot: root },
    config: { publicBase: "/CodeClip/" },
  });
  const server = await listen(app);
  try {
    const rootResponse = await fetch(`${server.url}/`, { redirect: "manual" });
    assert.equal(rootResponse.status, 302);
    assert.equal(rootResponse.headers.get("location"), "/CodeClip/");
    const page = await fetch(`${server.url}/CodeClip/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /CodeClip/);
    const health = await fetch(`${server.url}/api/health`);
    assert.equal(health.status, 200);
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a jpeg segment with a zero length is rejected instead of looping", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xd9]);
  const started = Date.now();
  assert.throws(
    () =>
      inspectImage(jpeg, "image/jpeg", {
        maxImageBytes: 1000,
        maxDimension: 100,
        maxPixels: 1000,
      }),
    (error) => error instanceof ApiError && error.code === "invalid_image",
  );
  assert.equal(Date.now() - started < 1000, true);
});

test("health reports express without treating that as working inference", async () => {
  const { app, ollama } = appWith();
  ollama.healthResult = { reachable: false, modelInstalled: false };
  const server = await listen(app);
  try {
    const response = await fetch(`${server.url}/api/health`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.express, true);
    assert.equal(body.ollamaReachable, false);
    assert.equal(body.localInferenceAvailable, false);
    assert.equal(body.cloudFallbackConfigured, false);
    assert.equal(JSON.stringify(body).includes("pairing-token"), false);
  } finally {
    await server.close();
  }
});

test("extract validates a real image and returns structured code", async () => {
  const { app, ollama } = appWith();
  const server = await listen(app);
  try {
    const image = png(2, 2).toString("base64");
    const result = await post(server.url, "/api/extract", {
      image,
      mimeType: "image/png",
      filename: "shot.png",
      languageHint: "JavaScript",
      existingNames: ["hello.py"],
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.code, "print('hi')\n");
    assert.equal(result.body.language, "Python");
    assert.equal(result.body.filename, "hello.py");
    assert.equal(result.body.mergeTarget, "hello.py");
    assert.equal(result.body.provider, "ollama");
    assert.equal(result.body.model, "qwen3-vl:4b-instruct");
    assert.equal(typeof result.body.durationMs, "number");
    assert.equal(ollama.calls.length, 1);
    assert.equal(ollama.calls[0].images.length, 1);
    assert.equal(JSON.stringify(result.body).includes(image), false);
  } finally {
    await server.close();
  }
});

test("invalid, mismatched, and oversized images never reach the model", async () => {
  const { app, ollama } = appWith({ config: { maxImageBytes: 90, maxDimension: 8, maxPixels: 16 } });
  const server = await listen(app);
  try {
    const bad = await post(server.url, "/api/extract", {
      image: Buffer.from("hello").toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(bad.body.error, "invalid_image");
    const huge = png(2, 2);
    const padded = Buffer.concat([huge, Buffer.alloc(80)]);
    const large = await post(server.url, "/api/extract", {
      image: padded.toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(large.body.error, "image_too_large");
    const wide = await post(server.url, "/api/extract", {
      image: png(30, 1).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(wide.body.error, "image_too_large");
    const jpeg = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/jpeg",
    });
    assert.equal(jpeg.body.error, "invalid_image");
    const text = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/gif",
    });
    assert.equal(text.body.error, "unsupported_image_type");
    assert.equal(ollama.calls.length, 0);
  } finally {
    await server.close();
  }
});

test("empty and broken model replies become actionable errors", async () => {
  const { app, ollama } = appWith();
  ollama.payload = { ...sample, code: "   " };
  const server = await listen(app);
  try {
    const empty = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(empty.body.error, "no_readable_code");
    ollama.payload = null;
    ollama.generate = async () => ({ content: "not json", model: "x", doneReason: "stop" });
    const broken = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(broken.body.error, "invalid_model_response");
    assert.equal(JSON.stringify(broken.body).includes("not json"), false);
  } finally {
    await server.close();
  }
});

test("ollama and model failures name the next action", async () => {
  const { app, ollama } = appWith();
  ollama.healthResult = { reachable: false, modelInstalled: false };
  const server = await listen(app);
  try {
    const down = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(down.status, 503);
    assert.equal(down.body.error, "ollama_unavailable");
    ollama.healthResult = { reachable: true, modelInstalled: false };
    const missing = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(missing.body.error, "model_missing");
  } finally {
    await server.close();
  }
});

test("cross-origin inference requires the pairing token and an allowed origin", async () => {
  const { app } = appWith();
  const server = await listen(app);
  const image = png(2, 2).toString("base64");
  try {
    const blocked = await post(
      server.url,
      "/api/extract",
      { image, mimeType: "image/png" },
      { Origin: "https://evil.example" },
    );
    assert.equal(blocked.status, 403);
    const missing = await post(
      server.url,
      "/api/extract",
      { image, mimeType: "image/png" },
      { Origin: "https://ada.github.io" },
    );
    assert.equal(missing.status, 401);
    const allowed = await post(
      server.url,
      "/api/extract",
      { image, mimeType: "image/png" },
      { Origin: "https://ada.github.io", "X-CodeClip-Pairing": "pairing-token-for-tests" },
    );
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.provider, "ollama");
    const preflight = await fetch(`${server.url}/api/extract`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://ada.github.io",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Private-Network": "true",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://ada.github.io");
    assert.equal(preflight.headers.get("access-control-allow-private-network"), "true");
    const reboundBody = await new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: "127.0.0.1",
          port: server.port,
          path: "/api/health",
          headers: { Host: "evil.example" },
        },
        (response) => {
          let data = "";
          response.on("data", (chunk) => {
            data += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(data) }));
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(reboundBody.status, 403);
    assert.equal(reboundBody.body.error, "unauthorized");
  } finally {
    await server.close();
  }
});

test("an unambiguous merge does not call the model or change the source string", async () => {
  const { app, ollama } = appWith();
  const server = await listen(app);
  const existing = "def first():\n    return 1\n\ndef second():\n    return 2\n";
  try {
    const result = await post(server.url, "/api/merge", {
      filename: "main.py",
      language: "Python",
      existingCode: existing,
      incomingCode: "def first():\n    return 10\n",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.provider, "deterministic");
    assert.match(result.body.code, /return 10/);
    assert.match(result.body.code, /def second/);
    assert.equal(ollama.calls.length, 0);
    assert.equal(existing.includes("return 1"), true);
  } finally {
    await server.close();
  }
});

test("an unsafe model merge is rejected", async () => {
  const { app, ollama } = appWith();
  ollama.payload = {
    explanation: "replace everything",
    operations: [
      {
        type: "replace",
        startLine: 1,
        endLine: 1,
        expected: ["    return 1"],
        lines: ["    invented()"],
      },
    ],
  };
  const server = await listen(app);
  const existing = "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n";
  try {
    const result = await post(server.url, "/api/merge", {
      filename: "main.py",
      language: "Python",
      existingCode: existing,
      incomingCode: "    return 1\n",
    });
    assert.equal(result.body.error, "ambiguous_merge");
    assert.equal(existing.includes("invented"), false);
  } finally {
    await server.close();
  }
});

test("cloud fallback stays off and refuses a non-free model id", async () => {
  const gemini = createGeminiProvider({
    enabled: true,
    apiKey: "test-key",
    model: "gemini-4-argon",
  });
  assert.equal(gemini.configured, false);
  const { app } = appWith({
    gemini,
    config: { cloudEnabled: true, cloudConfigured: false },
  });
  const server = await listen(app);
  try {
    const result = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
      provider: "cloud",
      cloudConsent: true,
    });
    assert.equal(result.body.error, "cloud_provider_unavailable");
  } finally {
    await server.close();
  }
});

test("cloud quota exhaustion is not retried", async () => {
  let calls = 0;
  const gemini = createGeminiProvider({
    enabled: true,
    apiKey: "test-key",
    model: "gemini-3.8-flash",
    fetchImpl: async () => {
      calls += 1;
      return new Response("busy", { status: 429 });
    },
  });
  const { app, ollama } = appWith({
    gemini,
    config: { cloudEnabled: true, cloudConfigured: true },
  });
  ollama.healthResult = { reachable: false, modelInstalled: false };
  const server = await listen(app);
  try {
    const result = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
      cloudConsent: true,
    });
    assert.equal(result.body.error, "cloud_quota_exhausted");
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(result.body).includes("test-key"), false);
  } finally {
    await server.close();
  }
});

test("a full queue is rejected as busy", async () => {
  const { app, ollama } = appWith();
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  ollama.generate = () => blocked.then(() => ({
    content: JSON.stringify(sample),
    model: "qwen3-vl:4b-instruct",
    doneReason: "stop",
  }));
  const server = await listen(app);
  const body = JSON.stringify({
    image: png(2, 2).toString("base64"),
    mimeType: "image/png",
  });
  const send = () =>
    fetch(`${server.url}/api/extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  try {
    const first = send();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = send();
    const third = send();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const fourth = await send();
    const busy = await fourth.json();
    assert.equal(fourth.status, 429);
    assert.equal(busy.error, "server_busy");
    release();
    await Promise.all([first, second, third]);
  } finally {
    release();
    await server.close();
  }
});

test("closing the client aborts the model request and frees the queue", async () => {
  const { app, ollama } = appWith();
  let seen;
  const started = new Promise((resolve) => {
    ollama.generate = ({ signal }) =>
      new Promise((resolveGenerate, reject) => {
        seen = signal;
        resolve();
        const fail = () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        };
        if (signal?.aborted) {
          fail();
          return;
        }
        signal?.addEventListener("abort", fail, { once: true });
        setTimeout(() => {
          if (!signal?.aborted) {
            resolveGenerate({
              content: JSON.stringify(sample),
              model: "qwen3-vl:4b-instruct",
              doneReason: "stop",
            });
          }
        }, 4000);
      });
  });
  const server = await listen(app);
  const controller = new AbortController();
  const pending = fetch(`${server.url}/api/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    }),
    signal: controller.signal,
  });
  try {
    await started;
    controller.abort();
    await pending.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(seen.aborted, true);
    ollama.generate = async () => ({
      content: JSON.stringify(sample),
      model: "qwen3-vl:4b-instruct",
      doneReason: "stop",
    });
    const next = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
    });
    assert.equal(next.status, 200);
  } finally {
    controller.abort();
    await server.close();
  }
});

test("local extraction flags a wrapped comment and does not repair it", async () => {
  const broken =
    "// Calculate the final price including tax and\nshipping for the order before showing it.\nconst total = price + tax + shipping;\n";
  const { app, ollama } = appWith();
  ollama.payload = {
    code: broken,
    language: "JavaScript",
    visibleFilename: "price.js",
    confidence: "high",
    warnings: [],
  };
  const server = await listen(app);
  try {
    const result = await post(server.url, "/api/extract", {
      image: png(2, 2).toString("base64"),
      mimeType: "image/png",
      languageHint: "JavaScript",
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.code, broken);
    assert.equal(result.body.syntax.state, "invalid");
    assert.equal(result.body.syntax.reason, "comment-wrap");
    assert.equal(result.body.provider, "ollama");
    assert.equal(ollama.calls[0].system, EXTRACTION_SYSTEM);
    assert.match(ollama.calls[0].user, /Join visual wraps/);
  } finally {
    await server.close();
  }
});
