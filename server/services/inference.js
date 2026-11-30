import { ApiError } from "../errors.js";
import { resolveExtraction } from "../../src/lib/language.js";
import { applyPatchOperations, planMerge, relevantSlice } from "../../src/lib/merge.js";
import {
  EXTRACTION_SYSTEM,
  extractionSchema,
  extractionUser,
} from "../prompts/extraction.js";
import { MERGE_SYSTEM, mergeSchema, mergeUser } from "../prompts/merge.js";

export class InferenceGate {
  constructor(maxWaiting = 2) {
    this.maxWaiting = maxWaiting;
    this.active = false;
    this.waiting = [];
  }

  acquire(signal) {
    if (signal?.aborted) {
      return Promise.reject(
        new ApiError(499, "request_cancelled", "The request was cancelled."),
      );
    }
    if (this.active && this.waiting.length >= this.maxWaiting) {
      return Promise.reject(
        new ApiError(
          429,
          "server_busy",
          `The local model is busy (${this.waiting.length} already waiting, 1 running). Wait and try again. A screenshot is sent to hosted Gemini only after you allow cloud processing in Settings.`,
        ),
      );
    }
    return new Promise((resolve, reject) => {
      const job = { resolve, reject, signal };
      const abort = () => {
        this.waiting = this.waiting.filter((item) => item !== job);
        reject(new ApiError(499, "request_cancelled", "The request was cancelled."));
      };
      if (signal) {
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener("abort", abort, { once: true });
        job.clear = () => signal.removeEventListener("abort", abort);
      }
      this.waiting.push(job);
      this.#pump();
    });
  }

  #pump() {
    if (this.active || !this.waiting.length) return;
    const job = this.waiting.shift();
    job.clear?.();
    if (job.signal?.aborted) {
      job.reject(new ApiError(499, "request_cancelled", "The request was cancelled."));
      this.#pump();
      return;
    }
    this.active = true;
    job.resolve(() => {
      this.active = false;
      this.#pump();
    });
  }
}

function parseModelJson(text) {
  const trimmed = String(text || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "")
    .trim();
  return JSON.parse(trimmed);
}

async function generateValidated({ provider, request, signal, repair }) {
  const first = await provider.generate({ ...request, signal });
  try {
    return { raw: parseModelJson(first.content), ...first };
  } catch {
    const second = await provider.generate({
      system: request.system,
      user: repair(first.content),
      schema: request.schema,
      signal,
    });
    try {
      return { raw: parseModelJson(second.content), ...second };
    } catch {
      throw new ApiError(
        422,
        "invalid_model_response",
        "The model did not return usable structured data. You can transcribe the screenshot manually.",
      );
    }
  }
}

function boundedText(value, limit) {
  return String(value ?? "").slice(0, limit);
}

export async function selectProvider({
  preference,
  consent,
  ollama,
  gemini,
  config,
  signal,
}) {
  if (preference === "cloud") {
    if (!consent) {
      throw new ApiError(
        403,
        "unauthorized",
        "Cloud fallback needs explicit approval before a screenshot or source is sent.",
      );
    }
    if (!gemini.configured) {
      throw new ApiError(
        503,
        "cloud_provider_unavailable",
        "Cloud fallback is disabled. Use local Qwen or transcribe the screenshot manually.",
      );
    }
    return gemini;
  }
  const health = await ollama.health(signal);
  if (health.reachable && health.modelInstalled) return ollama;
  if (consent && config.cloudConfigured && gemini.configured) return gemini;
  if (!health.reachable) {
    throw new ApiError(
      503,
      "ollama_unavailable",
      "Ollama is not running. Start it, then try again, or transcribe the screenshot manually.",
    );
  }
  throw new ApiError(
    503,
    "model_missing",
    `The model ${ollama.model} is not installed. Run ollama pull ${ollama.model}, or transcribe manually.`,
  );
}

async function withSlot(gate, signal, work) {
  const release = await gate.acquire(signal);
  try {
    return await work();
  } finally {
    release();
  }
}

function linkedSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return { signal: combined, timeout };
}

function mapAbort(error, timeout) {
  if (error instanceof ApiError) throw error;
  if (timeout.aborted) {
    throw new ApiError(
      504,
      "model_timeout",
      "The model took too long. Try again, transcribe manually, or approve a cloud attempt if it is configured.",
    );
  }
  if (error?.name === "AbortError") {
    throw new ApiError(499, "request_cancelled", "The request was cancelled.");
  }
  throw error;
}

export async function runExtraction({
  config,
  ollama,
  gemini,
  gate,
  body,
  image,
  signal,
}) {
  const names = Array.isArray(body.existingNames)
    ? body.existingNames.filter((name) => typeof name === "string").slice(0, 200)
    : [];
  return withSlot(gate, signal, async () => {
    const provider = await selectProvider({
      preference: body.provider,
      consent: body.cloudConsent === true,
      ollama,
      gemini,
      config,
      signal,
    });
    const started = Date.now();
    const link = linkedSignal(signal, config.timeoutMs);
    let generated;
    try {
      generated = await generateValidated({
        provider,
        signal: link.signal,
        request: {
          system: EXTRACTION_SYSTEM,
          user: extractionUser({
            languageHint: boundedText(body.languageHint, 40),
            filenameHint: boundedText(body.filenameHint, 80),
          }),
          images: [image.toString("base64")],
          mimeType: body.mimeType,
          schema: extractionSchema,
        },
        repair: (content) =>
          `The previous reply was not valid JSON. Return only the JSON object for this transcription. Previous reply: ${boundedText(content, 1500)}`,
      });
    } catch (error) {
      mapAbort(error, link.timeout);
    }
    const raw = generated.raw || {};
    const code = boundedText(raw.code, config.maxGeneratedChars);
    if (!code.trim()) {
      throw new ApiError(
        422,
        "no_readable_code",
        "No readable code was found in that screenshot. You can transcribe it manually.",
      );
    }
    const resolved = resolveExtraction({
      code,
      visibleFilename: boundedText(raw.visibleFilename, 120),
      originalFilename: boundedText(body.filenameHint || body.filename, 120),
      modelLanguage: boundedText(raw.language, 40),
      modelWarnings: Array.isArray(raw.warnings) ? raw.warnings.slice(0, 8) : [],
      projectLanguage: boundedText(body.languageHint, 40),
      existingNames: names,
    });
    if (generated.doneReason === "length") {
      resolved.warnings.push("The model output was cut off at the length limit.");
    }
    const confidence = ["high", "medium", "low"].includes(resolved.confidence)
      ? resolved.confidence
      : "low";
    return {
      ...resolved,
      confidence,
      provider: provider.id,
      model: generated.model,
      durationMs: Date.now() - started,
    };
  });
}

export async function runMerge({ config, ollama, gemini, gate, body, signal }) {
  const existing = boundedText(body.existingCode, config.maxCodeChars);
  const incoming = boundedText(body.incomingCode, config.maxCodeChars);
  if (String(body.existingCode || "").length > config.maxCodeChars) {
    throw new ApiError(
      413,
      "invalid_request",
      "The target file is too large to merge in one request. Merge a smaller section manually.",
    );
  }
  const planned = planMerge(existing, incoming);
  if (!planned.ambiguous) {
    return {
      code: planned.code,
      strategy: planned.strategy,
      explanation: planned.explanation,
      operations: [],
      ambiguous: false,
      provider: "deterministic",
      model: "",
      durationMs: 0,
    };
  }
  return withSlot(gate, signal, async () => {
    const provider = await selectProvider({
      preference: body.provider,
      consent: body.cloudConsent === true,
      ollama,
      gemini,
      config,
      signal,
    });
    const started = Date.now();
    const regions = Array.isArray(body.regions) ? body.regions.slice(0, 4) : planned.regions;
    const link = linkedSignal(signal, config.timeoutMs);
    let generated;
    try {
      generated = await generateValidated({
        provider,
        signal: link.signal,
        request: {
          system: MERGE_SYSTEM,
          user: mergeUser({
            filename: boundedText(body.filename, 80),
            language: boundedText(body.language, 40),
            existing: relevantSlice(existing, regions),
            incoming: incoming.slice(0, 20_000),
            regions,
          }),
          schema: mergeSchema,
        },
        repair: (content) =>
          `Return only the JSON merge object. Previous reply: ${boundedText(content, 1500)}`,
      });
    } catch (error) {
      mapAbort(error, link.timeout);
    }
    const applied = applyPatchOperations(
      existing,
      incoming,
      generated.raw?.operations || [],
    );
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
      explanation: boundedText(generated.raw?.explanation, 500),
      operations: applied.operations,
      ambiguous: false,
      provider: provider.id,
      model: generated.model,
      durationMs: Date.now() - started,
    };
  });
}
