import test from "node:test";
import assert from "node:assert/strict";
import { proposeMerge } from "../src/lib/project.js";
import { applyPatchOperations, planMerge } from "../src/lib/merge.js";

const price = "function price(total) {\n  return total;\n}\n";
const priced = "function price(total) {\n  return total * 1.05;\n}\n";

test("a changed return updates that line instead of appending the function", () => {
  const result = planMerge(price, priced);
  assert.equal(result.ambiguous, false);
  assert.equal(result.code, priced);
  assert.equal(result.code.split("function price").length - 1, 1);
});

test("a new line is inserted beside its neighbors", () => {
  const current = "def greet(name):\n    print(name)\n";
  const incoming = "def greet(name):\n    print(\"Hello\")\n    print(name)\n";
  const result = planMerge(current, incoming);
  assert.equal(result.strategy, "aligned");
  assert.equal(result.code, incoming);
});

test("editing first keeps second", () => {
  const current = "def first():\n    return 1\n\ndef second():\n    return 2\n";
  const incoming = "def first():\n    return 10\n";
  const result = planMerge(current, incoming);
  assert.equal(result.ambiguous, false);
  assert.match(result.code, /return 10/);
  assert.match(result.code, /def second\(\):\n    return 2/);
  assert.equal(result.code.match(/def first/g).length, 1);
});

test("a reordered capture is not appended as a second copy", () => {
  const current = "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n";
  const incoming = "function b() {\n  return 2;\n}\n\nfunction a() {\n  return 1;\n}\n";
  const result = planMerge(current, incoming);
  assert.equal(result.ambiguous, true);
  assert.equal(result.code, current);
  assert.equal(result.code.match(/function a\(/g).length, 1);
});

test("a trailing subset with a final newline is not reported as a new append", () => {
  const current = "one();\ntwo();\n";
  const result = planMerge(current, "two();\n");
  assert.equal(result.strategy, "trailing-subset");
  assert.equal(result.code, current);
  assert.equal(result.unchanged, true);
});

test("a fragment that matches several sections is not chosen arbitrarily", () => {
  const current = "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n";
  const result = planMerge(current, "    return 1\n");
  assert.equal(result.ambiguous, true);
  assert.equal(result.strategy, "ambiguous");
  assert.equal(result.code, proposeMerge(current, "    return 1\n").code);
});

test("stage A still handles overlap, copies, emptiness, and CRLF", () => {
  const current = "function greet() {\n  return 1;\n}\nconsole.log(greet());";
  const incoming = "}\nconsole.log(greet());\n\nconst next = 2;";
  const merged = planMerge(current, incoming);
  assert.equal(merged.strategy, "boundary-overlap");
  assert.equal(merged.code, `${current}\n\nconst next = 2;`);
  assert.equal(planMerge(current, current).strategy, "identical");
  assert.equal(planMerge("keep();", "  ").unchanged, true);
  assert.equal(planMerge("", "  keep();").code, "  keep();");
  assert.equal(planMerge("one();\ntwo();", "two();").unchanged, true);
  assert.equal(
    planMerge("a();\r\n  b();", "  b();\r\n  c();").code,
    "a();\n  b();\n  c();",
  );
});

test("a distinctive capture already in the file is not appended", () => {
  const current = "alpha();\nbeta();\n\ngamma();\n";
  const result = planMerge(current, "alpha();\nbeta();\n");
  assert.equal(result.strategy, "contained");
  assert.equal(result.code, current);
});

test("repeated lines are not removed elsewhere in the file", () => {
  const current = "start();\nconsole.log(1);\nfinish();";
  const incoming = "console.log(1);\nnewStep();";
  const result = planMerge(current, incoming);
  assert.equal(result.ambiguous, true);
  assert.equal(result.code.match(/console.log\(1\)/g).length, 2);
  assert.equal(current, "start();\nconsole.log(1);\nfinish();");
});

test("a validated patch changes only the matched lines", () => {
  const existing = "function price(total) {\n  return total;\n}\n";
  const incoming = "function price(total) {\n  return total * 1.05;\n}\n";
  const applied = applyPatchOperations(existing, incoming, [
    {
      type: "replace",
      startLine: 2,
      endLine: 2,
      expected: ["  return total;"],
      lines: ["  return total * 1.05;"],
      reason: "The capture changes the return.",
    },
  ]);
  assert.equal(applied.ok, true);
  assert.equal(applied.code, incoming);
  assert.equal(existing.startsWith("function price"), true);
});

test("unsafe model edits are rejected and do not invent code", () => {
  const existing = "keep();\nstay();\n";
  const incoming = "keep();\nadded();\n";
  assert.equal(
    applyPatchOperations(existing, incoming, [
      {
        type: "replace",
        startLine: 1,
        endLine: 2,
        expected: ["keep();", "stay();"],
        lines: ["added();"],
      },
    ]).ok,
    false,
  );
  assert.equal(
    applyPatchOperations(existing, incoming, [
      {
        type: "replace",
        startLine: 2,
        endLine: 2,
        expected: ["stay();"],
        lines: ["invented();"],
      },
    ]).ok,
    false,
  );
  assert.equal(
    applyPatchOperations(existing, incoming, [
      { type: "delete", startLine: 2, endLine: 2, expected: ["stay();"], lines: [] },
    ]).ok,
    false,
  );
  assert.equal(existing, "keep();\nstay();\n");
});
