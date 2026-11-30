import { existsSync, readFileSync } from "node:fs";
import { FREE_TIER_MODELS } from "./services/providers/gemini.js";

export function loadEnvFile(file = ".env") {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator < 1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function publicBase(env = process.env) {
  let raw = String(env.CODECLIP_BASE || "/CodeClip/").trim();
  if (!raw.startsWith("/")) raw = `/${raw}`;
  if (!raw.endsWith("/")) raw = `${raw}/`;
  if (!/^\/(?:[A-Za-z0-9._-]+\/)?$/.test(raw)) return "/CodeClip/";
  return raw;
}

function exactOrigin(value) {
  try {
    const url = new URL(value);
    return (
      url.origin === value &&
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username
    );
  } catch {
    return false;
  }
}

export function loadConfig(env = process.env) {
  const port = Number(env.PORT || 8787);
  const geminiModel = env.GEMINI_MODEL || "gemini-3.8-flash";
  const cloudEnabled = env.CLOUD_FALLBACK_ENABLED === "true";
  const geminiKey = env.GEMINI_API_KEY || "";
  return {
    host: env.HOST || "127.0.0.1",
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 8787,
    ollamaBaseUrl: env.OLLAMA_BASE_URL || "http://127.0.0.1:11434",
    ollamaModel: env.OLLAMA_MODEL || "qwen3-vl:4b-instruct",
    cloudEnabled,
    geminiKey,
    geminiModel,
    cloudConfigured:
      cloudEnabled && Boolean(geminiKey) && FREE_TIER_MODELS.has(geminiModel),
    allowedOrigins: String(env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((item) => item.trim())
      .filter(exactOrigin),
    maxImageBytes: 8 * 1024 * 1024,
    maxDimension: 8192,
    maxPixels: 12_000_000,
    maxCodeChars: bounded(env.MAX_CODE_CHARS, 100_000, 20_000, 100_000),
    maxGeneratedChars: bounded(env.MAX_GENERATED_CHARS, 100_000, 4_000, 100_000),
    timeoutMs: bounded(env.INFERENCE_TIMEOUT_MS, 90_000, 5_000, 180_000),
    maxQueue: 2,
    temperature: 0.1,
    numCtx: bounded(env.OLLAMA_NUM_CTX, 4096, 2048, 8192),
    numPredict: 4096,
    publicBase: publicBase(env),
    keepAlive: env.OLLAMA_KEEP_ALIVE || "30m",
  };
}

function bounded(value, fallback, min, max) {
  const number = Number(value ?? fallback);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}
