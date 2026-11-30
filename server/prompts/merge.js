export const MERGE_SYSTEM = `You suggest a cautious code merge. Return localized edits, not a rewritten file.
Use only lines supported by the incoming capture. Do not invent helpers, imports, or repairs.
Do not delete existing lines just because the capture is cropped. Do not reorder or duplicate blocks.
If the change is unsafe or could match more than one place, return an empty operations list and explain why.
Each operation is replace or insert. startLine and endLine are 1-based and inclusive.
expected must repeat the current lines exactly. lines must be the replacement or inserted lines.
Set uncertain to true when you are not sure. Return JSON only.`;

export function mergeUser({ filename, language, existing, incoming, regions }) {
  return [
    `File: ${filename}`,
    `Language: ${language}`,
    "Existing lines are prefixed with their line number.",
    existing,
    "Incoming capture:",
    incoming,
    "Candidate regions:",
    JSON.stringify(regions || []),
  ].join("\n");
}

export const mergeSchema = {
  type: "object",
  properties: {
    explanation: { type: "string" },
    operations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string" },
          startLine: { type: "integer" },
          endLine: { type: "integer" },
          expected: { type: "array", items: { type: "string" } },
          lines: { type: "array", items: { type: "string" } },
          reason: { type: "string" },
          uncertain: { type: "boolean" },
        },
        required: ["type", "startLine", "lines"],
      },
    },
  },
  required: ["explanation", "operations"],
};
