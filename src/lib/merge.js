import { proposeMerge } from "./project.js";

const NEG = -1_000_000_000;
const MAX_CELLS = 1_500_000;

function normalize(text) {
  return String(text ?? "").replace(/\r\n/g, "\n");
}

function levenshtein(left, right) {
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = new Uint16Array(right.length + 1);
  let current = new Uint16Array(right.length + 1);
  for (let column = 0; column <= right.length; column++) previous[column] = column;
  for (let row = 1; row <= left.length; row++) {
    current[0] = row;
    const leftChar = left.charCodeAt(row - 1);
    for (let column = 1; column <= right.length; column++) {
      const cost = leftChar === right.charCodeAt(column - 1) ? 0 : 1;
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + cost,
      );
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

function similar(left, right) {
  if (left === right) return true;
  const a = left.trim();
  const b = right.trim();
  if (!a || !b || a.length > 240 || b.length > 240) return false;
  if (a === b) return true;
  return levenshtein(a, b) / Math.max(a.length, b.length) <= 0.4;
}

function countCopies(haystack, needle) {
  if (!needle.length || needle.length > haystack.length) return 0;
  let count = 0;
  outer: for (let start = 0; start <= haystack.length - needle.length; start++) {
    for (let offset = 0; offset < needle.length; offset++) {
      if (haystack[start + offset] !== needle[offset]) continue outer;
    }
    count++;
  }
  return count;
}

function distinctive(block) {
  const filled = block.filter((line) => line.trim());
  return filled.length >= 2 || (filled.length === 1 && filled[0].trim().length >= 20);
}

function hintRegions(existingLines, incomingLines) {
  const needle =
    incomingLines.find((line) => line.trim().length >= 8) ||
    incomingLines.find((line) => line.trim());
  if (!needle) return [];
  const regions = [];
  existingLines.forEach((line, index) => {
    if (line !== needle) return;
    const start = Math.max(0, index - 2);
    const end = Math.min(
      existingLines.length,
      index + Math.max(incomingLines.length, 1) + 2,
    );
    regions.push({
      startLine: start + 1,
      endLine: end,
      reason: "Possible alignment anchor",
    });
  });
  return regions.slice(0, 4);
}

function traceAlignment(existing, incoming) {
  const height = existing.length;
  const width = incoming.length;
  if (!height || !width || height * width > MAX_CELLS) return null;
  const scores = Array.from({ length: height + 1 }, () => new Int32Array(width + 1));
  const steps = Array.from({ length: height + 1 }, () => new Uint8Array(width + 1));
  for (let column = 1; column <= width; column++) scores[0][column] = NEG;
  for (let row = 1; row <= height; row++) {
    const current = existing[row - 1];
    for (let column = 1; column <= width; column++) {
      const next = incoming[column - 1];
      let diagonal;
      if (current === next) diagonal = scores[row - 1][column - 1] + (current.trim() ? 4 : 1);
      else if (similar(current, next)) diagonal = scores[row - 1][column - 1] + 2;
      else diagonal = scores[row - 1][column - 1] - 3;
      const removed = scores[row - 1][column] + (current.trim() ? -8 : -1);
      const inserted = scores[row][column - 1] - 1;
      let best = diagonal;
      let step = 1;
      if (removed > best) {
        best = removed;
        step = 2;
      }
      if (inserted > best) {
        best = inserted;
        step = 3;
      }
      scores[row][column] = best;
      steps[row][column] = step;
    }
  }
  let end = 0;
  let bestScore = NEG;
  for (let row = 0; row <= height; row++) {
    if (scores[row][width] > bestScore) {
      bestScore = scores[row][width];
      end = row;
    }
  }
  if (bestScore <= 0) return null;
  const ops = [];
  let row = end;
  let column = width;
  while (column > 0) {
    const step = steps[row][column];
    if (step === 1) {
      ops.push({ type: "align", existingIndex: row - 1, incomingIndex: column - 1 });
      row -= 1;
      column -= 1;
    } else if (step === 2) {
      ops.push({ type: "delete", existingIndex: row - 1 });
      row -= 1;
    } else if (step === 3) {
      ops.push({ type: "insert", incomingIndex: column - 1 });
      column -= 1;
    } else return null;
    if (row < 0) return null;
  }
  ops.reverse();
  return { score: bestScore, start: row, end, ops };
}

function alignmentStats(existing, incoming, traced) {
  let exact = 0;
  let deletions = 0;
  let dissimilarInserts = 0;
  let substitutions = 0;
  for (const op of traced.ops) {
    if (op.type === "delete" && existing[op.existingIndex].trim()) deletions += 1;
    if (op.type === "align" && existing[op.existingIndex] === incoming[op.incomingIndex]) {
      if (existing[op.existingIndex].trim()) exact += 1;
    } else if (op.type === "align") substitutions += 1;
    if (op.type === "insert" && incoming[op.incomingIndex].trim()) {
      const neighbors = [
        existing[traced.start - 1],
        existing[traced.end],
        ...traced.ops
          .filter((item) => item.type === "align")
          .map((item) => existing[item.existingIndex]),
      ].filter(Boolean);
      if (!neighbors.some((line) => similar(line, incoming[op.incomingIndex]))) {
        dissimilarInserts += 1;
      }
    }
  }
  return { exact, deletions, dissimilarInserts, substitutions };
}

function acceptable(existing, incoming, traced) {
  const stats = alignmentStats(existing, incoming, traced);
  if (stats.deletions > 0 || stats.exact < 1) return false;
  if (stats.exact >= 2) return true;
  const anchor = traced.ops.find(
    (op) =>
      op.type === "align" &&
      existing[op.existingIndex].trim() &&
      existing[op.existingIndex] === incoming[op.incomingIndex],
  );
  if (!anchor) return false;
  const anchorLine = existing[anchor.existingIndex];
  const unique =
    existing.filter((line) => line === anchorLine).length === 1;
  if (!unique) return false;
  if (stats.dissimilarInserts === 0 && stats.substitutions > 0) return true;
  return anchorLine.trim().length >= 24 && stats.dissimilarInserts <= 1;
}

function materialize(existing, incoming, traced) {
  const output = existing.slice(0, traced.start);
  for (const op of traced.ops) {
    if (op.type === "delete") output.push(existing[op.existingIndex]);
    else output.push(incoming[op.incomingIndex]);
  }
  output.push(...existing.slice(traced.end));
  return output.join("\n");
}

function boundaryRepeatsExisting(existingLines, original, merged) {
  const base = original.replace(/\n+$/, "");
  if (!merged.startsWith(base)) return false;
  let extra = merged.slice(base.length);
  if (extra.startsWith("\n")) extra = extra.slice(1);
  const lines = extra.split("\n");
  const start = lines.findIndex((line) => line.trim());
  if (start < 0) return false;
  let end = lines.length;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  const block = lines.slice(start, end);
  return countCopies(existingLines, block) > 0;
}

function overlaps(left, right) {
  const length = Math.min(left.end, right.end) - Math.max(left.start, right.start);
  const shorter = Math.max(1, Math.min(left.end - left.start, right.end - right.start));
  return length / shorter >= 0.5;
}

function align(existing, incoming) {
  const traced = traceAlignment(existing, incoming);
  if (!traced || !acceptable(existing, incoming, traced)) return null;
  const masked = existing.slice();
  for (let index = traced.start; index < traced.end; index++) masked[index] = `\u0000${index}`;
  const alternate = traceAlignment(masked, incoming);
  if (
    alternate &&
    acceptable(masked, incoming, alternate) &&
    alternate.score >= traced.score * 0.85 &&
    !overlaps(traced, alternate)
  ) {
    return null;
  }
  const changed = traced.ops.some((op) => op.type !== "align" || existing[op.existingIndex] !== incoming[op.incomingIndex]);
  return {
    code: materialize(existing, incoming, traced),
    changed,
    regions: [
      {
        startLine: traced.start + 1,
        endLine: Math.max(traced.start + 1, traced.end),
        reason: "Unique contextual alignment",
      },
    ],
    explanation: changed
      ? "The capture matches one place in the file. Only that section was updated, and the rest of the file was left as it was."
      : "The capture matches one place in the file, with no new changes.",
  };
}

export function planMerge(existing, incoming) {
  const original = normalize(existing);
  const addition = normalize(incoming);
  const legacy = proposeMerge(original, addition);
  const base = { appendCode: legacy.code, overlap: legacy.overlap };
  const existingLines = original === "" ? [] : original.split("\n");
  const incomingLines = addition === "" ? [] : addition.split("\n");
  if (!addition.trim()) {
    return {
      ...base,
      strategy: "empty-incoming",
      code: original,
      unchanged: true,
      ambiguous: false,
      explanation: "The capture is empty, so the file is unchanged.",
      regions: [],
    };
  }
  if (!original.trim()) {
    return {
      ...base,
      strategy: "empty-target",
      code: addition,
      unchanged: false,
      ambiguous: false,
      explanation: "The target file is empty, so the capture becomes the file.",
      regions: [],
    };
  }
  if (original === addition) {
    return {
      ...base,
      strategy: "identical",
      code: original,
      unchanged: true,
      ambiguous: false,
      explanation: "The capture matches the file exactly.",
      regions: [],
    };
  }
  if (countCopies(existingLines, incomingLines) === 1 && distinctive(incomingLines)) {
    return {
      ...base,
      strategy: "contained",
      code: original,
      unchanged: true,
      ambiguous: false,
      explanation: "This capture already appears once in the file, so nothing was added.",
      regions: [],
    };
  }
  if (legacy.overlap > 0 && (legacy.unchanged || legacy.code === original)) {
    return {
      ...base,
      strategy: "trailing-subset",
      code: original,
      unchanged: true,
      ambiguous: false,
      explanation: "The capture is already at the end of the file.",
      regions: [],
    };
  }
  if (legacy.overlap > 0 && boundaryRepeatsExisting(existingLines, original, legacy.code)) {
    return {
      ...base,
      strategy: "ambiguous",
      code: original,
      unchanged: true,
      ambiguous: true,
      explanation:
        "The lines after the overlap already appear in the file, so they were not copied again. Edit the preview or ask for an AI suggestion.",
      regions: hintRegions(existingLines, incomingLines),
    };
  }
  if (legacy.overlap > 0) {
    return {
      ...base,
      strategy: "boundary-overlap",
      code: legacy.code,
      unchanged: false,
      ambiguous: false,
      explanation: `${legacy.overlap} exact overlapping ${legacy.overlap === 1 ? "line was" : "lines were"} skipped at the boundary. The new lines were appended.`,
      regions: [],
    };
  }
  const aligned = align(existingLines, incomingLines);
  if (aligned) {
    return {
      ...base,
      strategy: "aligned",
      code: aligned.code,
      unchanged: !aligned.changed,
      ambiguous: false,
      explanation: aligned.explanation,
      regions: aligned.regions,
    };
  }
  return {
    ...base,
    strategy: "ambiguous",
    code: legacy.code,
    unchanged: legacy.unchanged,
    ambiguous: true,
    explanation:
      "The capture does not align with one place in the file. This preview is a manual append, not an automatic merge. Edit it, preview a full replacement, or ask for an AI suggestion.",
    regions: hintRegions(existingLines, incomingLines),
  };
}

function asLines(value) {
  return Array.isArray(value) ? value.map((line) => String(line)) : null;
}

export function applyPatchOperations(existing, incoming, operations) {
  const original = normalize(existing);
  const lines = original === "" ? [] : original.split("\n");
  const incomingKeys = new Set(
    normalize(incoming)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  if (!Array.isArray(operations) || !operations.length) {
    return { ok: false, reason: "The model did not propose a localized change." };
  }
  if (operations.length > 40) {
    return { ok: false, reason: "The model proposed too many edits." };
  }
  const normalized = [];
  for (const operation of operations) {
    if (!operation || typeof operation !== "object") {
      return { ok: false, reason: "The model returned an unreadable edit." };
    }
    if (operation.uncertain) {
      return { ok: false, reason: "The model marked an edit as uncertain." };
    }
    if (operation.type !== "replace" && operation.type !== "insert") {
      return { ok: false, reason: "Only replace and insert edits are accepted." };
    }
    const start = Number(operation.startLine);
    const end = operation.type === "insert" ? start : Number(operation.endLine);
    const limit = operation.type === "insert" ? lines.length + 1 : lines.length;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start ||
      end > limit
    ) {
      return { ok: false, reason: "An edit referred to a line that is not in the file." };
    }
    const expected = asLines(operation.expected) || [];
    const replacement = asLines(operation.lines);
    if (!replacement) {
      return { ok: false, reason: "An edit was missing its replacement lines." };
    }
    if (operation.type === "replace") {
      const slice = lines.slice(start - 1, end);
      if (
        slice.length !== expected.length ||
        slice.some((line, index) => line !== expected[index])
      ) {
        return {
          ok: false,
          reason: "The edit did not match the current file. Review it again.",
        };
      }
      const before = slice.filter((line) => line.trim()).length;
      const after = replacement.filter((line) => line.trim()).length;
      if (after < before) {
        return { ok: false, reason: "The edit would delete existing code." };
      }
    }
    for (const line of replacement) {
      if (!line.trim()) continue;
      const unchanged =
        operation.type === "replace" && expected.includes(line);
      if (!unchanged && !incomingKeys.has(line.trim())) {
        return {
          ok: false,
          reason: "The edit included code that is not in the capture.",
        };
      }
    }
    if (operation.type === "insert") {
      const block = replacement.filter((line) => line.trim());
      if (block.length >= 2 && countCopies(lines, block) > 0) {
        return {
          ok: false,
          reason: "The edit would duplicate a block that is already in the file.",
        };
      }
    }
    normalized.push({
      type: operation.type,
      startLine: start,
      endLine: end,
      expected,
      lines: replacement,
      reason: String(operation.reason || "").slice(0, 240),
    });
  }
  const ranges = normalized
    .map((operation) =>
      operation.type === "insert"
        ? [operation.startLine, operation.startLine]
        : [operation.startLine, operation.endLine],
    )
    .sort((left, right) => left[0] - right[0]);
  for (let index = 1; index < ranges.length; index++) {
    if (ranges[index][0] <= ranges[index - 1][1]) {
      return { ok: false, reason: "The edits overlap." };
    }
  }
  const next = lines.slice();
  for (const operation of [...normalized].sort((left, right) => right.startLine - left.startLine)) {
    if (operation.type === "insert") {
      next.splice(operation.startLine - 1, 0, ...operation.lines);
    } else {
      next.splice(
        operation.startLine - 1,
        operation.endLine - operation.startLine + 1,
        ...operation.lines,
      );
    }
  }
  return { ok: true, code: next.join("\n"), operations: normalized };
}

export function relevantSlice(code, regions, limit = 12000) {
  const lines = normalize(code).split("\n");
  if (lines.join("\n").length <= limit) {
    return lines.map((line, index) => `${index + 1}|${line}`).join("\n");
  }
  const spans = (regions || [])
    .map((region) => ({
      start: Math.max(1, Number(region.startLine) || 1),
      end: Math.min(lines.length, Number(region.endLine) || lines.length),
    }))
    .filter((region) => region.end >= region.start)
    .slice(0, 4);
  if (!spans.length) {
    return lines
      .slice(0, 200)
      .map((line, index) => `${index + 1}|${line}`)
      .join("\n");
  }
  const parts = [];
  for (const span of spans) {
    for (let line = span.start; line <= span.end; line++) {
      parts.push(`${line}|${lines[line - 1]}`);
    }
  }
  return parts.join("\n").slice(0, limit);
}
