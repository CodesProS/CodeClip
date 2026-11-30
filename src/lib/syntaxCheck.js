// Non-executing checks for screenshot transcription. Nothing here rewrites,
// completes, or returns replacement code. new Function is only a compiler:
// its result is never called. If this runtime disallows compiling strings,
// the structural checks still run.

export const INVALID_EXTRACTION_MESSAGE =
  "This extraction looks invalid. It was not repaired.";
export const INCOMPLETE_EXTRACTION_MESSAGE =
  "The visible fragment looks incomplete. Missing text was not invented.";

const KEYWORDS = new Set([
  "const",
  "let",
  "var",
  "function",
  "class",
  "return",
  "if",
  "else",
  "elif",
  "for",
  "while",
  "do",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "import",
  "export",
  "async",
  "await",
  "def",
  "from",
  "public",
  "private",
  "protected",
  "static",
  "void",
  "int",
  "char",
  "float",
  "double",
  "bool",
  "struct",
  "namespace",
  "template",
  "using",
  "print",
  "true",
  "false",
  "null",
  "none",
  "self",
  "package",
]);

function report(state, reason) {
  const message =
    state === "invalid"
      ? INVALID_EXTRACTION_MESSAGE
      : state === "incomplete"
        ? INCOMPLETE_EXTRACTION_MESSAGE
        : "";
  return { state, message, reason };
}

function gutterNumber(line) {
  const piped = line.match(/^\s*(\d{1,4})\s*[|:]\s+(\S.*)$/);
  if (piped) return Number(piped[1]);
  const spaced = line.match(/^\s*(\d{1,4})\s{2,}(\S.*)$/);
  if (spaced && /^[A-Za-z_#/"'(]/.test(spaced[2])) return Number(spaced[1]);
  const tight = line.match(
    /^\s*(\d{1,4})\s+(\/\/|#(?!include)|const|let|var|function|class|import|export|def|if|for|while|return|public|private|int|void|package|using|namespace|print|from)\b/,
  );
  if (tight) return Number(tight[1]);
  return null;
}

function hasEditorLineNumbers(code) {
  const lines = String(code)
    .split("\n")
    .filter((line) => line.trim());
  if (lines.length < 2) return false;
  const numbers = lines.map(gutterNumber);
  if (numbers.some((value) => value == null)) return false;
  for (let index = 1; index < numbers.length; index += 1) {
    if (numbers[index] !== numbers[index - 1] + 1) return false;
  }
  return true;
}

function isLineComment(line, language) {
  const text = line.trim();
  if (language === "Python") return text.startsWith("#") && !text.startsWith("#!");
  if (language === "JavaScript" || language === "Java" || language === "C" || language === "C++") {
    return text.startsWith("//");
  }
  return false;
}

function commentPayload(line, language) {
  const text = line.trim();
  if (language === "Python") return text.replace(/^#\s?/, "");
  return text.replace(/^\/\/\s?/, "");
}

function looksLikeProseTail(line) {
  const text = line.trim().replace(/[.!?,;:]+$/u, "");
  if (!text || /[^A-Za-z'’\s]/.test(text)) return false;
  const words = text.split(/\s+/);
  if (!words.length || KEYWORDS.has(words[0].toLowerCase())) return false;
  return words.every((word) => /^[A-Za-z][A-Za-z'’]*$/.test(word));
}

export function wrappedComment(code, language) {
  if (!["JavaScript", "Python", "Java", "C", "C++"].includes(language)) return false;
  const lines = String(code).split("\n");
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (!isLineComment(lines[index], language)) continue;
    const next = lines[index + 1];
    if (!looksLikeProseTail(next)) continue;
    const words = next.trim().split(/\s+/);
    const payload = commentPayload(lines[index], language);
    if (words.length >= 2) return true;
    const word = words[0];
    if (payload.length >= 40 && word[0] === word[0].toLowerCase()) return true;
  }
  return false;
}

function scanStructure(code, language) {
  const javascript = language === "JavaScript";
  const python = language === "Python";
  const java = language === "Java";
  const cFamily = language === "Java" || language === "C" || language === "C++";
  const text = String(code);
  let index = 0;
  let quote = "";
  let triple = false;
  let template = false;
  let escaped = false;
  let newlineInQuote = false;
  let closedAfterNewline = false;
  let depth = 0;

  while (index < text.length) {
    const character = text[index];
    if (quote) {
      if (escaped) {
        escaped = false;
        index += 1;
        continue;
      }
      if (character === "\\") {
        if (text[index + 1] === "\n") {
          index += 2;
          continue;
        }
        escaped = true;
        index += 1;
        continue;
      }
      if (character === "\n") {
        if (!(template || triple)) newlineInQuote = true;
        index += 1;
        continue;
      }
      if (triple && text.startsWith(quote.repeat(3), index)) {
        if (newlineInQuote) closedAfterNewline = true;
        quote = "";
        triple = false;
        newlineInQuote = false;
        index += 3;
        continue;
      }
      if (!triple && character === quote) {
        if (newlineInQuote) closedAfterNewline = true;
        quote = "";
        template = false;
        newlineInQuote = false;
        index += 1;
        continue;
      }
      index += 1;
      continue;
    }

    if (python && character === "#") {
      const newline = text.indexOf("\n", index);
      index = newline === -1 ? text.length : newline + 1;
      continue;
    }
    if ((javascript || cFamily) && character === "/" && text[index + 1] === "/") {
      const newline = text.indexOf("\n", index);
      index = newline === -1 ? text.length : newline + 1;
      continue;
    }
    if ((javascript || cFamily) && character === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    if ((javascript || cFamily || python) && (character === "'" || character === '"')) {
      if ((python || java) && text.startsWith(character.repeat(3), index)) {
        quote = character;
        triple = true;
        index += 3;
        continue;
      }
      quote = character;
      index += 1;
      continue;
    }
    if (javascript && character === "`") {
      quote = "`";
      template = true;
      index += 1;
      continue;
    }
    if (character === "(" || character === "[" || character === "{") depth += 1;
    else if (character === ")" || character === "]" || character === "}") {
      depth = Math.max(0, depth - 1);
    }
    index += 1;
  }

  return { closedAfterNewline, unclosed: Boolean(quote), depth };
}

function compileJavaScript(code) {
  try {
    // Never call this function. Compilation is the syntax check.
    new Function(code);
    return { available: true, ok: true, message: "" };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return { available: true, ok: false, message: error.message || "syntax" };
    }
    return { available: false, ok: false, message: "" };
  }
}

export function assessSyntax(code, language) {
  const text = String(code ?? "").replace(/\r\n/g, "\n");
  if (!text.trim() || !["JavaScript", "Python", "Java", "C", "C++"].includes(language)) {
    return report("unchecked", "unchecked");
  }
  if (hasEditorLineNumbers(text)) return report("invalid", "line-numbers");
  if (wrappedComment(text, language)) return report("invalid", "comment-wrap");
  const scan = scanStructure(text, language);
  if (scan.closedAfterNewline) return report("invalid", "string-wrap");
  if (language === "JavaScript") {
    const compiled = compileJavaScript(text);
    if (!compiled.available) {
      if (scan.unclosed || scan.depth > 0) return report("incomplete", "unclosed");
      return report("ok", "ok");
    }
    if (compiled.ok) return report("ok", "ok");
    if (
      /Cannot use import statement|Unexpected token 'export'|await is only valid|yield is only valid|import\.meta/.test(
        compiled.message,
      )
    ) {
      if (scan.unclosed || scan.depth > 0) return report("incomplete", "unclosed");
      return report("unchecked", "module");
    }
    if (scan.unclosed || scan.depth > 0) return report("incomplete", "unclosed");
    return report("invalid", "syntax");
  }
  if (scan.unclosed || scan.depth > 0) return report("incomplete", "unclosed");
  return report("ok", "ok");
}

export function reviewSaveGate({ syntax, acknowledged = false } = {}) {
  if (syntax?.state === "invalid" && acknowledged !== true) {
    return {
      ok: false,
      message: `${INVALID_EXTRACTION_MESSAGE} Save again to keep it anyway.`,
    };
  }
  return { ok: true, message: "" };
}
