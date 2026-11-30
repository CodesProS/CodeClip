// Non-secret limits and allowlists. Provider keys stay in Worker secrets.

export const FREE_TIER_MODELS = new Set([
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
]);

// Confirmed against the OnlineCompiler.io run-code documentation.
export const COMPILERS = Object.freeze({
  Java: "openjdk-25",
  C: "gcc-15",
  "C++": "g++-15",
});

export const LIMITS = Object.freeze({
  aiPerMinute: 2,
  compilePerMinute: 5,
  aiDaily: 40,
  compileDaily: 80,
  maxBodyBytes: 6_000_000,
  maxCodeChars: 100_000,
  maxStdinChars: 64 * 1024,
  maxFiles: 8,
  maxFileChars: 100_000,
  compilerTimeLimit: 8,
  compilerMemoryMb: 256,
  geminiTimeoutMs: 25_000,
  compilerTimeoutMs: 20_000,
});

export const TURNSTILE_HOSTS = new Set([
  "nihalcode.github.io",
  "codespros.github.io",
  "127.0.0.1",
  "localhost",
]);

export function allowedOrigins(env) {
  const configured = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return configured.length
    ? configured
    : [
        "https://nihalcode.github.io",
        "https://codespros.github.io",
        "http://127.0.0.1:8787",
        "http://localhost:8787",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
      ];
}

export function flagEnabled(value) {
  return String(value || "").toLowerCase() === "true";
}
