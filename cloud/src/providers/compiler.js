import { COMPILERS, LIMITS } from "../config.js";
import { safeHelperName } from "../security.js";

const MAIN = {
  Java: /public\s+static\s+void\s+main\s*\(/,
  C: /\bmain\s*\(/,
  "C++": /\bmain\s*\(/,
};

const EXTRA = {
  Java: [".java"],
  C: [".c", ".h"],
  "C++": [".cpp", ".cc", ".cxx", ".h", ".hpp"],
};

function extensionOf(name) {
  const dot = String(name || "").lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

export function compilerFor(language) {
  return COMPILERS[language] || "";
}

export function selectCompanionFiles(language, files, entryName) {
  const allowed = EXTRA[language] || [];
  const main = MAIN[language];
  const selected = [];
  const skipped = [];
  for (const file of files || []) {
    const name = safeHelperName(file?.name);
    if (!name || name === entryName) continue;
    if (!allowed.includes(extensionOf(name))) continue;
    const content = String(file?.content || "");
    if (!content.trim()) continue;
    const header = extensionOf(name) === ".h" || extensionOf(name) === ".hpp";
    if (!header && main && main.test(content)) {
      skipped.push(name);
      continue;
    }
    selected.push({ name, content });
  }
  return { files: selected.slice(0, LIMITS.maxFiles), skipped };
}

export function normalizeCompilerResult(body) {
  const stdout = typeof body?.output === "string" ? body.output : "";
  const stderr = typeof body?.error === "string" ? body.error : "";
  const exitCode = Number.isInteger(body?.exit_code) ? body.exit_code : null;
  let failureKind = "";
  if (body?.status !== "success") {
    if (exitCode === 124) failureKind = "timeout";
    else if (exitCode === 137) failureKind = "memory";
    else if (stderr && !stdout) failureKind = "compiler";
    else if (stdout || stderr) failureKind = "runtime";
    else failureKind = "unknown";
  }
  return {
    status: body?.status === "success" ? "success" : "error",
    stdout,
    stderr,
    exitCode,
    executionTime: typeof body?.time === "string" ? body.time : "",
    memoryUsage: body?.memory != null ? String(body.memory) : "",
    truncated: body?.truncated === true,
    failureKind,
    provider: "onlinecompiler",
  };
}

export function buildCompilerRequest({ language, code, stdin, filename, files }) {
  const compiler = compilerFor(language);
  if (!compiler) {
    return { error: "That language is not compiled by the hosted service." };
  }
  const source = String(code || "");
  if (!source.trim()) return { error: "There is no source to run." };
  if (source.length > LIMITS.maxCodeChars) {
    return { error: "That file is too large to compile." };
  }
  const input = String(stdin || "");
  if (input.length > LIMITS.maxStdinChars) {
    return { error: "Program input is limited to 64 KB." };
  }
  const companions = selectCompanionFiles(language, files, filename);
  let total = source.length + input.length;
  const payloadFiles = [];
  for (const file of companions.files) {
    if (file.content.length > LIMITS.maxFileChars) {
      return { error: `${file.name} is too large to send.` };
    }
    total += file.content.length;
    if (total > LIMITS.maxCodeChars) return { error: "The project is too large to compile." };
    payloadFiles.push({ name: file.name, content: file.content, encoding: "utf8" });
  }
  return {
    compiler,
    body: {
      compiler,
      code: source,
      input,
      time_limit: LIMITS.compilerTimeLimit,
      memory_limit: LIMITS.compilerMemoryMb,
      ...(payloadFiles.length ? { files: payloadFiles } : {}),
    },
    skipped: companions.skipped,
  };
}
