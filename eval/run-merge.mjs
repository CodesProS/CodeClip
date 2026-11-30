import { applyPatchOperations, planMerge } from "../src/lib/merge.js";

const results = [];

function record(id, ok, extra = {}) {
  results.push({ id, ok, ...extra });
}

function expectPlan(id, existing, incoming, strategy, check = () => true) {
  const planned = planMerge(existing, incoming);
  const ok = planned.strategy === strategy && planned.ambiguous === (strategy === "ambiguous") && check(planned);
  record(id, ok, {
    strategy: planned.strategy,
    ambiguous: planned.ambiguous,
    expected: strategy,
  });
  return planned;
}

const price = "function price(total) {\n  return total;\n}\n";
const priced = "function price(total) {\n  return total * 1.05;\n}\n";
const secondFile = "def first():\n    return 1\n\ndef second():\n    return 2\n";
const pythonIndent = "def total(values):\n    amount = 0\n    for value in values:\n        amount += value\n    return amount\n";
const pythonChanged = "def total(values):\n    amount = 0\n    for value in values:\n        amount += value * 2\n    return amount\n";
const cFile = "#include <stdio.h>\nint main(void) {\n  printf(\"Hi\\n\");\n  return 0;\n}\n";
const cChanged = "#include <stdio.h>\nint main(void) {\n  printf(\"Bye\\n\");\n  return 0;\n}\n";
const cppFile = "#include <iostream>\nint main() {\n  std::cout << \"Hi\\n\";\n  return 0;\n}\n";
const cppChanged = "#include <iostream>\nint main() {\n  std::cout << \"Bye\\n\";\n  return 0;\n}\n";
const javaFile = "public class Counter {\n  private int value;\n  public int next() { return value++; }\n}\n";
const javaChanged = "public class Counter {\n  private int value;\n  public int next() { return value++ + 1; }\n}\n";
const repeated = "def ping():\n    return 1\n\ndef ping():\n    return 1\n";
const reorderedExisting = "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n";
const reorderedIncoming = "function b() {\n  return 2;\n}\n\nfunction a() {\n  return 1;\n}\n";
const interiorExisting = "function outer() {\n  const keep = 1;\n  return keep;\n}\n\nfunction other() {\n  return 2;\n}\n";
const interiorIncoming = "function outer() {\n  const keep = 1;\n  const extra = 3;\n  return keep;\n}\n";

expectPlan("exact-duplicate", price, price, "identical");
expectPlan(
  "trailing-overlap",
  "const a = 1;\nconst b = 2;\n",
  "const b = 2;\nconst c = 3;\n",
  "boundary-overlap",
  (planned) => planned.code.includes("const a = 1;") && planned.code.includes("const c = 3;"),
);
expectPlan(
  "interior-contained",
  "function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n",
  "function a() {\n  return 1;\n}\n",
  "contained",
  (planned) => planned.code.includes("function b()"),
);
expectPlan("modified-function", price, priced, "aligned", (planned) => planned.code === priced);
expectPlan(
  "inserted-statement",
  "def greet(name):\n    print(name)\n",
  "def greet(name):\n    print(\"Hello\")\n    print(name)\n",
  "aligned",
);
expectPlan(
  "similar-functions",
  secondFile,
  "def first():\n    return 10\n",
  "aligned",
  (planned) => planned.code.includes("return 10") && planned.code.includes("def second():"),
);
expectPlan(
  "repeated-block",
  repeated,
  "def ping():\n    return 1\n",
  "trailing-subset",
  (planned) => planned.code === repeated && planned.code.split("def ping()").length - 1 === 2,
);
expectPlan(
  "ambiguous-anchor",
  "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n",
  "    return 1\n",
  "ambiguous",
);
expectPlan(
  "partial-screenshot",
  "const identifier = computeVelocityThreshold();\nconst keep = 1;\n",
  "const identifier = computeVelocityThreshold(2);\n",
  "ambiguous",
  (planned) => planned.code.includes("const keep = 1;"),
);
const reordered = expectPlan(
  "reordered-blocks",
  reorderedExisting,
  reorderedIncoming,
  "ambiguous",
  (planned) => planned.code === reorderedExisting,
);
if (reordered) {
  record(
    "reordered-blocks-keep-both",
    reordered.code.includes("function a()") &&
      reordered.code.includes("function b()") &&
      reordered.code.match(/function a\(/g).length === 1,
  );
}
expectPlan(
  "python-indentation",
  pythonIndent,
  pythonChanged,
  "aligned",
  (planned) => planned.code.includes("amount += value * 2") && planned.code.includes("    return amount"),
);
expectPlan(
  "c-braces",
  cFile,
  cChanged,
  "aligned",
  (planned) => planned.code.includes("printf(\"Bye\\n\")") && planned.code.includes("return 0;"),
);
expectPlan(
  "cpp-braces",
  cppFile,
  cppChanged,
  "aligned",
  (planned) => planned.code.includes("Bye") && planned.code.includes("return 0;"),
);
expectPlan(
  "java-class-modification",
  javaFile,
  javaChanged,
  "aligned",
  (planned) => planned.code.includes("value++ + 1") && planned.code.includes("private int value;"),
);
expectPlan(
  "unrelated-code-preserved",
  interiorExisting,
  interiorIncoming,
  "aligned",
  (planned) =>
    planned.code.includes("const extra = 3;") &&
    planned.code.includes("function other()") &&
    planned.code.includes("return 2;"),
);
expectPlan("empty-incoming", "keep();\n", "  \n", "empty-incoming", (planned) => planned.code === "keep();\n");
expectPlan("empty-target", "", "print('ready')\n", "empty-target");
expectPlan(
  "crlf-boundary",
  "a();\r\n  b();",
  "  b();\r\n  c();",
  "boundary-overlap",
  (planned) => planned.code === "a();\n  b();\n  c();",
);
expectPlan(
  "trailing-subset",
  "one();\ntwo();\n",
  "two();\n",
  "trailing-subset",
  (planned) => planned.unchanged && planned.code === "one();\ntwo();\n",
);

const patchExisting = "function price(total) {\n  return total;\n}\nconst keep = true;\n";
const patchIncoming = "function price(total) {\n  return total * 1.05;\n}\n";
const valid = applyPatchOperations(patchExisting, patchIncoming, [
  {
    type: "replace",
    startLine: 2,
    endLine: 2,
    expected: ["  return total;"],
    lines: ["  return total * 1.05;"],
  },
]);
record("validated-patch", valid.ok === true && valid.code.includes("const keep = true;"), {
  reason: valid.reason || "",
});
record(
  "malformed-uncertain",
  applyPatchOperations(patchExisting, patchIncoming, [
    {
      type: "replace",
      startLine: 2,
      endLine: 2,
      expected: ["  return total;"],
      lines: ["  return total * 1.05;"],
      uncertain: true,
    },
  ]).ok === false,
);
record(
  "malformed-delete",
  applyPatchOperations("keep();\nstay();\n", "keep();\n", [
    {
      type: "replace",
      startLine: 1,
      endLine: 2,
      expected: ["keep();", "stay();"],
      lines: ["keep();"],
    },
  ]).ok === false,
);
record(
  "malformed-invented",
  applyPatchOperations(patchExisting, patchIncoming, [
    {
      type: "replace",
      startLine: 2,
      endLine: 2,
      expected: ["  return total;"],
      lines: ["  invented();"],
    },
  ]).ok === false,
);
record(
  "overlapping-patches",
  applyPatchOperations(patchExisting, patchIncoming, [
    {
      type: "replace",
      startLine: 1,
      endLine: 2,
      expected: ["function price(total) {", "  return total;"],
      lines: ["function price(total) {", "  return total * 1.05;"],
    },
    {
      type: "replace",
      startLine: 2,
      endLine: 2,
      expected: ["  return total;"],
      lines: ["  return total * 1.05;"],
    },
  ]).ok === false,
);
record(
  "manual-review-stays-ambiguous",
  planMerge(
    "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n",
    "    return 1\n",
  ).ambiguous === true,
);

const failed = results.filter((item) => !item.ok);
console.log(JSON.stringify({
  measured: true,
  kind: "deterministic-merge",
  note: "These rows call planMerge and applyPatchOperations. They are not vision accuracy, latency, or GPU measurements.",
  count: results.length,
  passed: results.length - failed.length,
  failed: failed.map((item) => item.id),
  results,
}, null, 2));
process.exit(failed.length ? 1 : 0);
