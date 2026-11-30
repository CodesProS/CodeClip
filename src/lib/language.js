import { EXTENSIONS, LANGUAGES, validateName } from "./project.js";
import { assessSyntax } from "./syntaxCheck.js";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);
const GENERIC = {
  JavaScript: "capture.js",
  Python: "capture.py",
  Java: "capture.java",
  C: "capture.c",
  "C++": "capture.cpp",
  Text: "capture.txt",
};

const RULES = [
  ["Python", /\bdef\s+[A-Za-z_]\w*\s*\(/, 3],
  ["Python", /\belif\b/, 3],
  ["Python", /^\s*print\s*\(/m, 2],
  ["Python", /\bself\b/, 2],
  ["JavaScript", /\b(?:const|let)\s+[A-Za-z_]/, 2],
  ["JavaScript", /=>/, 2],
  ["JavaScript", /\bconsole\.log\s*\(/, 3],
  ["JavaScript", /\bfunction\s+[A-Za-z_]\w*\s*\(/, 2],
  ["JavaScript", /\bdocument\./, 2],
  ["Java", /\bpublic\s+class\s+[A-Za-z_]\w*/, 4],
  ["Java", /\bSystem\.out\.println\s*\(/, 4],
  ["Java", /\bimport\s+java\./, 4],
  ["Java", /\bpublic\s+static\s+void\s+main\s*\(/, 3],
  ["C", /#include\s*<stdio\.h>/, 4],
  ["C", /#include\s*<stdlib\.h>/, 3],
  ["C", /\bmalloc\s*\(/, 3],
  ["C", /\bprintf\s*\(/, 2],
  ["C++", /#include\s*<iostream>/, 4],
  ["C++", /\bstd::/, 3],
  ["C++", /\btemplate\s*</, 3],
  ["C++", /\bnamespace\s+[A-Za-z_]\w*/, 3],
  ["C++", /\bcout\s*<</, 3],
];

export function languageFromFilename(filename) {
  const base = basename(filename);
  if (!base || !base.includes(".")) return "";
  const extension = base.split(".").pop().toLowerCase();
  if (["js", "jsx", "mjs"].includes(extension)) return "JavaScript";
  return (
    Object.keys(EXTENSIONS).find((language) => EXTENSIONS[language] === extension) ||
    ""
  );
}

export function sourceFilename(filename) {
  const raw = String(filename || "").trim();
  if (!raw || /[/\\]|\.\./.test(raw)) return "";
  const base = basename(raw);
  if (!base || base === "." || base === "..") return "";
  const extension = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  if (IMAGE_EXTENSIONS.has(extension)) return "";
  return base;
}

function basename(filename) {
  return String(filename || "")
    .trim()
    .split(/[/\\]/)
    .pop();
}

export function scoreLanguage(code) {
  const text = String(code || "");
  const scores = {
    JavaScript: 0,
    Python: 0,
    Java: 0,
    C: 0,
    "C++": 0,
  };
  for (const [language, pattern, weight] of RULES) {
    if (pattern.test(text)) scores[language] += weight;
  }
  if (/:\n[ \t]+\S/.test(text)) scores.Python += 2;
  return scores;
}

function ranked(scores) {
  return Object.entries(scores).sort((left, right) => right[1] - left[1]);
}

export function detectLanguage({
  code = "",
  filenameHint = "",
  modelLanguage = "",
  projectLanguage = "",
} = {}) {
  const syntax = scoreLanguage(code);
  const scores = { ...syntax };
  const warnings = [];
  const fromFile = languageFromFilename(filenameHint);
  if (fromFile) scores[fromFile] += 5;
  if (LANGUAGES.includes(modelLanguage) && modelLanguage !== "Text") {
    scores[modelLanguage] += 3;
  }
  const [best, runnerUp] = ranked(scores);
  const bestScore = best?.[1] || 0;
  const secondScore = runnerUp?.[1] || 0;
  const cFamily = syntax.C >= 2 && syntax["C++"] >= 2;

  let language = "Text";
  let confidence = "low";
  if (!String(code || "").trim()) {
    warnings.push("No readable code was found.");
  } else if (cFamily) {
    warnings.push(
      "This fragment looks like C or C++, but there is not enough evidence to choose one. It is marked as Text.",
    );
  } else if (bestScore >= 4 && bestScore >= secondScore + 2) {
    language = best[0];
    confidence = bestScore >= 7 ? "high" : "medium";
  } else if (bestScore >= 3 && bestScore > secondScore) {
    language = best[0];
    confidence = "low";
  } else if (fromFile) {
    language = fromFile;
    confidence = "medium";
  } else if (LANGUAGES.includes(projectLanguage) && projectLanguage !== "Text") {
    language = projectLanguage;
    confidence = "low";
    warnings.push(
      "No strong language evidence was found, so the project language was used as a hint.",
    );
  } else {
    warnings.push(
      "No supported language was clear in this capture. It is marked as Text.",
    );
  }

  if (fromFile && language !== fromFile && language !== "Text") {
    warnings.push(
      `The visible filename looks like ${fromFile}, but the code looks like ${language}.`,
    );
  }
  if (
    LANGUAGES.includes(modelLanguage) &&
    modelLanguage !== language &&
    modelLanguage !== "Text"
  ) {
    warnings.push(
      `The model suggested ${modelLanguage}. The language shown here follows the stronger evidence.`,
    );
    if (confidence === "high") confidence = "medium";
  }
  return { language, confidence, warnings, scores };
}

function declarationName(code, language) {
  const text = String(code || "");
  if (language === "Java") {
    const names = [
      ...text.matchAll(/\bpublic\s+class\s+([A-Za-z_]\w*)/g),
    ].map((match) => match[1]);
    return names.length === 1 ? names[0] : "";
  }
  const pattern =
    language === "Python"
      ? /\bdef\s+([A-Za-z_]\w*)\s*\(/g
      : language === "JavaScript"
        ? /\bfunction\s+([A-Za-z_]\w*)\s*\(/g
        : language === "C" || language === "C++"
          ? /\b([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/g
          : null;
  if (!pattern) return "";
  const names = [...new Set([...text.matchAll(pattern)].map((match) => match[1]))];
  const useful = names.filter((name) => name !== "if" && name !== "for" && name !== "while");
  return useful.length === 1 ? useful[0] : "";
}

export function suggestFilename({
  visibleFilename = "",
  code = "",
  language = "Text",
  existingNames = [],
} = {}) {
  const warnings = [];
  const lang = LANGUAGES.includes(language) ? language : "Text";
  const extension = EXTENSIONS[lang];
  const candidates = [];
  const visible = sourceFilename(visibleFilename);
  if (visible) candidates.push(visible);
  const declared = declarationName(code, lang);
  if (declared) candidates.push(`${declared}.${extension}`);
  candidates.push(GENERIC[lang]);

  let filename = "";
  for (const [index, candidate] of candidates.entries()) {
    const name = String(candidate || "").trim();
    if (!name || validateName(name, [], null, true)) {
      if (index === 0 && visible) {
        warnings.push(
          "The visible filename was not usable, so a safe name was chosen.",
        );
      }
      continue;
    }
    filename = name;
    break;
  }
  if (!filename) filename = GENERIC[lang];
  const match = existingNames.find(
    (name) => String(name).toLowerCase() === filename.toLowerCase(),
  );
  return {
    filename,
    mergeTarget: match || null,
    warnings,
  };
}

export function resolveExtraction({
  code = "",
  visibleFilename = "",
  originalFilename = "",
  modelLanguage = "",
  modelWarnings = [],
  projectLanguage = "",
  existingNames = [],
} = {}) {
  const hint =
    sourceFilename(visibleFilename) || sourceFilename(originalFilename);
  const detected = detectLanguage({
    code,
    filenameHint: hint,
    modelLanguage,
    projectLanguage,
  });
  const named = suggestFilename({
    visibleFilename: hint,
    code,
    language: detected.language,
    existingNames,
  });
  const normalized = String(code ?? "").replace(/\r\n/g, "\n");
  const syntax = assessSyntax(normalized, detected.language);
  const warnings = [
    ...detected.warnings,
    ...named.warnings,
    ...modelWarnings.filter((item) => typeof item === "string" && item.trim()),
  ];
  if (syntax.message) warnings.push(syntax.message);
  return {
    code: normalized,
    language: detected.language,
    filename: named.filename,
    mergeTarget: named.mergeTarget,
    confidence: detected.confidence,
    syntax,
    warnings: [...new Set(warnings)].slice(0, 12),
  };
}
