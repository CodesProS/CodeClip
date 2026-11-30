import { ApiError } from "../../server/errors.js";
import { createGeminiProvider } from "../../server/services/providers/gemini.js";
import { resolveExtraction } from "../../src/lib/language.js";
import { applyPatchOperations } from "../../src/lib/merge.js";
import {
  EXTRACTION_SYSTEM,
  extractionSchema,
  extractionUser,
} from "../../server/prompts/extraction.js";
import { MERGE_SYSTEM, mergeSchema, mergeUser } from "../../server/prompts/merge.js";
import {
  FREE_TIER_MODELS,
  LIMITS,
  allowedOrigins,
  flagEnabled,
} from "./config.js";
import { reserveQuota } from "./quota.js";
import {
  checkTurnstile,
  clientIp,
  corsHeaders,
  jsonResponse,
  requestHostname,
  safeHelperName,
  tokenHash,
} from "./security.js";
import { buildCompilerRequest, normalizeCompilerResult } from "./providers/compiler.js";

const COMPILER_URL = "https://api.onlinecompiler.io/api/run-code-sync/";

function failure(error) {
  if (error instanceof ApiError) {
    return { status: error.status, error: error.code, message: error.message };
  }
  return {
    status: 500,
    error: "server_error",
    message: "The hosted service could not complete that request.",
  };
}

async function readBody(request) {
  const declared = Number(request.headers.get("Content-Length") || 0);
  if (declared > LIMITS.maxBodyBytes) {
    throw new ApiError(413, "request_too_large", "That request is too large.");
  }
  const text = await request.text();
  if (text.length > LIMITS.maxBodyBytes) {
    throw new ApiError(413, "request_too_large", "That request is too large.");
  }
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new ApiError(400, "invalid_request", "The request was not valid JSON.");
  }
}

async function verifyHuman(request, env, body, action, deps) {
  const token = String(body?.turnstileToken || "");
  if (!token || !env.TURNSTILE_SECRET_KEY) {
    throw new ApiError(
      403,
      "turnstile_invalid",
      "Complete the human check before using hosted AI or compilation.",
    );
  }
  const form = new URLSearchParams();
  form.set("secret", env.TURNSTILE_SECRET_KEY);
  form.set("response", token);
  const ip = clientIp(request);
  if (ip !== "unknown") form.set("remoteip", ip);
  let payload;
  try {
    const response = await deps.siteverify(form);
    payload = JSON.parse(await response.text());
  } catch {
    throw new ApiError(
      503,
      "turnstile_unavailable",
      "The human check could not be verified. Try again shortly.",
    );
  }
  const verdict = checkTurnstile(payload, {
    hostname: requestHostname(request),
    action,
    now: deps.now(),
  });
  if (!verdict.ok) throw new ApiError(403, verdict.code, verdict.message);
  return tokenHash(token);
}

async function reserve(env, deps, payload) {
  if (deps.reserve) return deps.reserve(payload);
  if (!env.QUOTA) {
    throw new ApiError(
      503,
      "quota_unavailable",
      "Hosted requests are paused because usage limits are not available.",
    );
  }
  const id = env.QUOTA.idFromName("codeclip-quota");
  const stub = env.QUOTA.get(id);
  const response = await stub.fetch("https://quota.internal/reserve", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return response.json();
}

function quotaError(decision, kind) {
  if (decision.code === "turnstile_replay") {
    return new ApiError(403, "turnstile_replay", "That human check was already used. Try again.");
  }
  if (decision.code === "rate_limited") {
    return new ApiError(
      429,
      kind === "ai" ? "cloud_rate_limited" : "compiler_rate_limited",
      kind === "ai"
        ? "Too many AI requests from this network. Wait a minute and try again, or transcribe manually."
        : "Too many compile requests from this network. Wait a minute and try again.",
    );
  }
  return new ApiError(
    429,
    kind === "ai" ? "cloud_quota_exhausted" : "compiler_quota_exhausted",
    kind === "ai"
      ? "Today's hosted AI limit has been reached. Transcribe manually or try again tomorrow."
      : "Today's hosted compiler limit has been reached. Try again tomorrow.",
  );
}

async function extract(body, env, deps) {
  if (!flagEnabled(env.CLOUD_INFERENCE_ENABLED)) {
    throw new ApiError(
      503,
      "cloud_disabled",
      "Hosted AI is turned off. Use local Qwen or transcribe the screenshot manually.",
    );
  }
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  if (!FREE_TIER_MODELS.has(model) || !env.GEMINI_API_KEY) {
    throw new ApiError(
      503,
      "cloud_provider_unavailable",
      "Hosted AI is not configured with a free-tier model.",
    );
  }
  const image = String(body.image || "");
  if (!image || image.length > 8_000_000) {
    throw new ApiError(413, "image_too_large", "That screenshot is still too large. Crop it and try again.");
  }
  const mime = ["image/png", "image/jpeg", "image/webp"].includes(body.mimeType)
    ? body.mimeType
    : "";
  if (!mime) throw new ApiError(400, "invalid_image", "Use a PNG, JPG, or WebP screenshot.");
  const provider = createGeminiProvider({
    apiKey: env.GEMINI_API_KEY,
    model,
    enabled: true,
    fetchImpl: deps.fetch,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.geminiTimeoutMs);
  try {
    const generated = await provider.generate({
      system: EXTRACTION_SYSTEM,
      user: extractionUser({
        languageHint: String(body.languageHint || "").slice(0, 40),
        filenameHint: String(body.filenameHint || "").slice(0, 120),
      }),
      images: [image],
      mimeType: mime,
      schema: extractionSchema,
      signal: controller.signal,
    });
    const raw = JSON.parse(generated.content);
    const code = String(raw.code || "");
    if (!code.trim()) {
      throw new ApiError(
        422,
        "no_readable_code",
        "No readable code was found in that screenshot. You can transcribe it manually.",
      );
    }
    const resolved = resolveExtraction({
      code,
      visibleFilename: String(raw.visibleFilename || "").slice(0, 120),
      originalFilename: String(body.filenameHint || "").slice(0, 120),
      modelLanguage: String(raw.language || "").slice(0, 40),
      modelWarnings: Array.isArray(raw.warnings) ? raw.warnings.slice(0, 8) : [],
      projectLanguage: String(body.languageHint || "").slice(0, 40),
      existingNames: Array.isArray(body.existingNames) ? body.existingNames.slice(0, 50) : [],
    });
    return {
      ...resolved,
      provider: "gemini",
      model: generated.model,
    };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new ApiError(
        504,
        "cloud_timeout",
        "Hosted AI took too long. Try again, or transcribe the screenshot manually.",
      );
    }
    if (error instanceof ApiError) throw error;
    if (error instanceof SyntaxError) {
      throw new ApiError(
        502,
        "invalid_model_response",
        "Hosted AI returned an unreadable result. Try again or transcribe manually.",
      );
    }
    throw new ApiError(
      503,
      "cloud_provider_unavailable",
      "Hosted AI is unavailable. Try again later or transcribe manually.",
    );
  } finally {
    clearTimeout(timer);
  }
}

async function merge(body, env, deps) {
  if (!flagEnabled(env.CLOUD_INFERENCE_ENABLED)) {
    throw new ApiError(503, "cloud_disabled", "Hosted AI is turned off. Edit the merge manually.");
  }
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  if (!FREE_TIER_MODELS.has(model) || !env.GEMINI_API_KEY) {
    throw new ApiError(503, "cloud_provider_unavailable", "Hosted AI is not configured.");
  }
  const existing = String(body.existingCode || "");
  const incoming = String(body.incomingCode || "");
  if (existing.length > LIMITS.maxCodeChars || incoming.length > LIMITS.maxCodeChars) {
    throw new ApiError(413, "invalid_request", "That file is too large to merge in one request.");
  }
  const provider = createGeminiProvider({
    apiKey: env.GEMINI_API_KEY,
    model,
    enabled: true,
    fetchImpl: deps.fetch,
  });
  const numbered = existing
    .split("\n")
    .map((line, index) => `${index + 1}|${line}`)
    .join("\n")
    .slice(0, 20_000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.geminiTimeoutMs);
  try {
    const generated = await provider.generate({
      system: MERGE_SYSTEM,
      user: mergeUser({
        filename: String(body.filename || "").slice(0, 80),
        language: String(body.language || "").slice(0, 40),
        existing: numbered,
        incoming: incoming.slice(0, 20_000),
        regions: Array.isArray(body.regions) ? body.regions.slice(0, 4) : [],
      }),
      schema: mergeSchema,
      signal: controller.signal,
    });
    const raw = JSON.parse(generated.content);
    const applied = applyPatchOperations(existing, incoming, raw.operations || []);
    if (!applied.ok) {
      throw new ApiError(
        422,
        "ambiguous_merge",
        applied.reason || "The merge is still ambiguous. Edit the preview manually.",
      );
    }
    return {
      code: applied.code,
      strategy: "ai",
      explanation: String(raw.explanation || "").slice(0, 500),
      operations: applied.operations,
      ambiguous: false,
      provider: "gemini",
      model: generated.model,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === "AbortError") {
      throw new ApiError(504, "cloud_timeout", "Hosted AI took too long. Edit the merge manually.");
    }
    throw new ApiError(502, "invalid_model_response", "Hosted AI could not suggest a safe merge.");
  } finally {
    clearTimeout(timer);
  }
}

async function execute(body, env, deps) {
  if (!flagEnabled(env.CLOUD_COMPILE_ENABLED)) {
    throw new ApiError(503, "compiler_disabled", "Hosted compilation is turned off.");
  }
  if (!env.ONLINECOMPILER_API_KEY) {
    throw new ApiError(503, "compiler_unavailable", "Hosted compilation is not configured.");
  }
  const helpers = [];
  for (const file of Array.isArray(body.files) ? body.files.slice(0, LIMITS.maxFiles) : []) {
    const name = safeHelperName(file?.name);
    if (!name) throw new ApiError(400, "invalid_filename", "A helper file name is not allowed.");
    helpers.push({ name, content: String(file?.content || "") });
  }
  const built = buildCompilerRequest({
    language: body.language,
    code: body.code,
    stdin: body.stdin,
    filename: safeHelperName(body.filename) || "Main",
    files: helpers,
  });
  if (built.error) throw new ApiError(400, "invalid_request", built.error);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.compilerTimeoutMs);
  try {
    const response = await deps.fetch(COMPILER_URL, {
      method: "POST",
      headers: {
        Authorization: env.ONLINECOMPILER_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(built.body),
      signal: controller.signal,
    });
    if (response.status === 429) {
      throw new ApiError(
        429,
        "compiler_quota_exhausted",
        "The compiler service is rate limiting requests. Wait before trying again.",
      );
    }
    if (!response.ok) {
      throw new ApiError(
        502,
        "compiler_unavailable",
        "The compiler service rejected the program. Check the source and try again.",
      );
    }
    const payload = await response.json();
    return {
      ...normalizeCompilerResult(payload),
      compiler: built.compiler,
      skippedFiles: built.skipped,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === "AbortError") {
      throw new ApiError(
        504,
        "execution_timeout",
        "The compiler took too long. The remote run may still finish; its result was discarded.",
      );
    }
    throw new ApiError(502, "compiler_unavailable", "The compiler service could not be reached.");
  } finally {
    clearTimeout(timer);
  }
}

export async function handle(request, env, deps = {}) {
  const origin = request.headers.get("Origin") || "";
  const allowed = allowedOrigins(env);
  const url = new URL(request.url);
  const fetchImpl = deps.fetch || ((url, init) => fetch(url, init));
  const dependencies = {
    fetch: fetchImpl,
    siteverify:
      deps.siteverify ||
      ((form) =>
        fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: String(form),
        })),
    reserve: deps.reserve,
    now: deps.now || (() => Date.now()),
  };
  if (request.method === "OPTIONS") {
    if (!allowed.includes(origin)) return jsonResponse({ error: "forbidden_origin" }, 403, "", allowed);
    return new Response(null, { status: 204, headers: corsHeaders(origin, allowed) });
  }
  if (origin && !allowed.includes(origin)) {
    return jsonResponse(
      { error: "forbidden_origin", message: "This site is not allowed to call the hosted API." },
      403,
      "",
      allowed,
    );
  }
  try {
    if (request.method === "GET" && url.pathname === "/api/health") {
      const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      return jsonResponse(
        {
          ok: true,
          cloudInferenceAvailable:
            flagEnabled(env.CLOUD_INFERENCE_ENABLED) &&
            Boolean(env.GEMINI_API_KEY) &&
            FREE_TIER_MODELS.has(model),
          compilerAvailable:
            flagEnabled(env.CLOUD_COMPILE_ENABLED) && Boolean(env.ONLINECOMPILER_API_KEY),
          supportedExecutionLanguages: ["Java", "C", "C++"],
          compilers: { Java: "openjdk-25", C: "gcc-15", "C++": "g++-15" },
          model: FREE_TIER_MODELS.has(model) ? model : "",
          cloudQuotaAvailable: Boolean(env.QUOTA) || Boolean(deps.reserve),
        },
        200,
        origin,
        allowed,
      );
    }
    const routes = {
      "/api/extract": { kind: "ai", action: "extract", run: extract },
      "/api/merge": { kind: "ai", action: "merge", run: merge },
      "/api/execute": { kind: "compile", action: "execute", run: execute },
    };
    const route = routes[url.pathname];
    if (request.method !== "POST" || !route) {
      return jsonResponse(
        { error: "not_found", message: "That hosted endpoint does not exist." },
        404,
        origin,
        allowed,
      );
    }
    const body = await readBody(request);
    const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
    if (route.kind === "ai" && !flagEnabled(env.CLOUD_INFERENCE_ENABLED)) {
      throw new ApiError(503, "cloud_disabled", "Hosted AI is turned off. Use local Qwen or continue manually.");
    }
    if (route.kind === "compile" && !flagEnabled(env.CLOUD_COMPILE_ENABLED)) {
      throw new ApiError(503, "compiler_disabled", "Hosted compilation is turned off.");
    }
    if (route.kind === "ai" && (!env.GEMINI_API_KEY || !FREE_TIER_MODELS.has(model))) {
      throw new ApiError(503, "cloud_provider_unavailable", "Hosted AI is not configured with a free-tier model.");
    }
    if (route.kind === "compile" && !env.ONLINECOMPILER_API_KEY) {
      throw new ApiError(503, "compiler_unavailable", "Hosted compilation is not configured.");
    }
    const hash = await verifyHuman(request, env, body, route.action, dependencies);
    const decision = await reserve(env, dependencies, {
      bucket: route.kind,
      ip: clientIp(request),
      tokenHash: hash,
      now: dependencies.now(),
      perMinute: route.kind === "ai" ? LIMITS.aiPerMinute : LIMITS.compilePerMinute,
      daily: route.kind === "ai" ? LIMITS.aiDaily : LIMITS.compileDaily,
    });
    if (!decision?.ok) throw quotaError(decision || { code: "quota" }, route.kind);
    const result = await route.run(body, env, dependencies);
    return jsonResponse(result, 200, origin, allowed);
  } catch (error) {
    const problem = failure(error);
    return jsonResponse(
      { error: problem.error, message: problem.message },
      problem.status,
      origin,
      allowed,
    );
  }
}

export class QuotaCounter {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const payload = await request.json();
    const result = await this.ctx.blockConcurrencyWhile(async () => {
      const store = {
        get: (key) => this.ctx.storage.get(key),
        set: (key, value) =>
          this.ctx.storage.put(key, value, {
            expirationTtl: String(key).startsWith("replay:") ? 600 : 172800,
          }),
      };
      return reserveQuota(store, payload);
    });
    return Response.json(result);
  }
}

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
