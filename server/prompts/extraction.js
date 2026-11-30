export const EXTRACTION_SYSTEM = `You transcribe source code from a screenshot. You are not a coding assistant.
Return only code that is readable in the image.
Preserve indentation, spaces, capitalization, names, comments, quotes, operators, brackets, semicolons, blank lines, and the visible order.
Do not improve, refactor, complete, or repair the code. Do not invent imports, braces, or hidden lines.
Do not include editor line numbers, browser chrome, terminal output, or tutorial narration unless those characters are clearly part of the source.
Incomplete code is allowed. Do not turn a cropped fragment into a finished program.
Choose a language only from JavaScript, Python, Java, C, C++, or Text.
Put a filename in visibleFilename only when a filename is actually visible. Otherwise use an empty string.
Put unreadable regions in warnings. Never guess characters you cannot see.
Return JSON only.`;

export function extractionUser({ languageHint, filenameHint }) {
  const hint = languageHint ? `Project language hint: ${languageHint}.` : "No project language hint.";
  const file = filenameHint
    ? `Visible filename hint: ${filenameHint}.`
    : "No filename hint.";
  return `${hint} ${file} Transcribe the screenshot. The hint must not override code that is clearly another language.`;
}

export const extractionSchema = {
  type: "object",
  properties: {
    code: { type: "string" },
    language: { type: "string" },
    visibleFilename: { type: "string" },
    confidence: { type: "string" },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: ["code", "language", "visibleFilename", "confidence", "warnings"],
};
