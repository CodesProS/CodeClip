import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveExtraction } from "../src/lib/language.js";
import {
  assessSyntax,
  INCOMPLETE_EXTRACTION_MESSAGE,
  INVALID_EXTRACTION_MESSAGE,
  reviewSaveGate,
} from "../src/lib/syntaxCheck.js";
import { EXTRACTION_SYSTEM, extractionUser } from "../server/prompts/extraction.js";

const snippets = JSON.parse(
  readFileSync(new URL("../eval/fixtures/snippets.json", import.meta.url), "utf8"),
);
const longComment =
  "// Calculate the final price including tax and shipping for the order before showing it.";

function snippet(id) {
  return snippets.find((item) => item.id === id);
}

function lines(code) {
  return String(code).replace(/\n$/, "").split("\n");
}

test("wrapped comment, string, and expression fixtures stay one source line", () => {
  const comment = lines(snippet("js-wrap-comment").code);
  const text = lines(snippet("js-wrap-string").code);
  const expression = lines(snippet("js-wrap-expr").code);
  const python = lines(snippet("py-wrap-comment").code);
  assert.deepEqual(comment, [
    longComment,
    "const total = price + tax + shipping;",
  ]);
  assert.equal(text.length, 1);
  assert.match(text[0], /^const label = ".*";$/);
  assert.equal(expression.length, 1);
  assert.match(expression[0], /^const total = price \* quantity/);
  assert.equal(python.length, 2);
  assert.match(python[0], /^# Calculate the final price including tax and shipping/);
  assert.match(python[1], /^total = /);
});

test("a cropped string fixture keeps the visible prefix and not a completed quote", () => {
  const clip = snippet("js-clip-string");
  const visible = clip.visibleCode.replace(/\n$/, "");
  assert.equal(clip.code.startsWith(visible), true);
  assert.equal(visible.endsWith('"'), false);
  assert.equal(clip.code.endsWith('";\n'), true);
  const result = resolveExtraction({
    code: clip.visibleCode,
    modelLanguage: "JavaScript",
  });
  assert.equal(result.code, clip.visibleCode);
  assert.equal(result.syntax.state, "incomplete");
  assert.equal(result.syntax.message, INCOMPLETE_EXTRACTION_MESSAGE);
  assert.notEqual(result.code, clip.code);
});

test("a wrapped javascript comment is flagged and left unchanged", () => {
  const broken = `${longComment.slice(0, 46)}\nshipping for the order before showing it.\nconst total = price + tax + shipping;\n`;
  const result = resolveExtraction({
    code: broken,
    modelLanguage: "JavaScript",
  });
  assert.equal(result.code, broken);
  assert.equal(result.syntax.state, "invalid");
  assert.equal(result.syntax.reason, "comment-wrap");
  assert.ok(result.warnings.includes(INVALID_EXTRACTION_MESSAGE));
  const kept = assessSyntax(`${longComment}\nconst total = price + tax + shipping;\n`, "JavaScript");
  assert.equal(kept.state, "ok");
});

test("a one-word comment tail is flagged without being joined", () => {
  const broken = `${longComment}\ncost\nconst total = price + cost;\n`;
  const result = resolveExtraction({
    code: broken,
    modelLanguage: "JavaScript",
  });
  assert.equal(result.code, broken);
  assert.equal(result.syntax.reason, "comment-wrap");
  assert.equal(result.code.includes("\ncost\n"), true);
});

test("a wrapped quote is flagged and a real newline inside an expression is not rewritten", () => {
  const broken = 'const label = "Calculate the final price\nincluding tax and shipping";\n';
  const quoted = resolveExtraction({ code: broken, modelLanguage: "JavaScript" });
  assert.equal(quoted.code, broken);
  assert.equal(quoted.syntax.reason, "string-wrap");
  const expression =
    "const total = price * quantity + tax * rate +\n  shipping * zones + discount * members;\n";
  const split = resolveExtraction({ code: expression, modelLanguage: "JavaScript" });
  assert.equal(split.code, expression);
  assert.equal(split.syntax.state, "ok");
});

test("editor line numbers are flagged and not stripped", () => {
  const numbered = "1  const total = price + tax + shipping;\n2  const tax = 1;\n";
  const result = resolveExtraction({
    code: numbered,
    modelLanguage: "JavaScript",
  });
  assert.equal(result.code, numbered);
  assert.equal(result.syntax.reason, "line-numbers");
  assert.match(result.code, /^1 {2}const/);
  const arithmetic = assessSyntax("1 + 1\n2 + 2\n", "JavaScript");
  assert.equal(arithmetic.state, "ok");
});

test("cropped javascript is not completed", () => {
  const cropped = "function greet(name) {\n  return `Hello, ${name}!`;\n";
  const result = resolveExtraction({
    code: cropped,
    modelLanguage: "JavaScript",
  });
  assert.equal(result.code, cropped);
  assert.equal(result.syntax.state, "incomplete");
  assert.equal(result.code.includes("}\n"), false);
  const open = 'message = "Calculate the final price including tax and ship\n';
  const python = resolveExtraction({ code: open, modelLanguage: "Python" });
  assert.equal(python.code, open);
  assert.equal(python.syntax.state, "incomplete");
  assert.equal(python.code.endsWith('"\n'), false);
});

test("python and java wraps are flagged without repairs", () => {
  const comment =
    "# Calculate the final price including tax and\nshipping for the order\ntotal = price + tax\n";
  const python = resolveExtraction({ code: comment, modelLanguage: "Python" });
  assert.equal(python.code, comment);
  assert.equal(python.syntax.reason, "comment-wrap");
  const java =
    'String label = "Calculate the final price\nincluding tax";\n';
  const wrapped = assessSyntax(java, "Java");
  assert.equal(wrapped.reason, "string-wrap");
  assert.equal(assessSyntax(java, "Java").message, INVALID_EXTRACTION_MESSAGE);
  const numbered = "1  int total = 1;\n2  int tax = 2;\n";
  assert.equal(assessSyntax(numbered, "C++").reason, "line-numbers");
  assert.equal(assessSyntax(numbered, "C++").message.length > 0, true);
  assert.match(numbered, /1 {2}int/);
});

test("real multiline strings are not treated as wrapped quotes", () => {
  const python = assessSyntax(
    'def price(total):\n    """final price including tax\nand shipping"""\n    return total\n',
    "Python",
  );
  assert.equal(python.state, "ok");
  const javascript = assessSyntax(
    "const label = `final price including tax\nand shipping`;\n",
    "JavaScript",
  );
  assert.equal(javascript.state, "ok");
  const continued = assessSyntax('const label = "hello \\\nworld";\n', "JavaScript");
  assert.equal(continued.state, "ok");
});

test("a clean program and prose are not flagged", () => {
  const program = assessSyntax(
    "function greet(name) {\n  return `Hello, ${name}!`;\n}\n",
    "JavaScript",
  );
  assert.equal(program.state, "ok");
  assert.equal(assessSyntax("Remember to save the file.\n", "Text").state, "unchecked");
  assert.equal(
    assessSyntax('print("hi")\n', "Python").state,
    "ok",
  );
});

test("invalid extractions are not saved as clean on the first attempt", () => {
  const syntax = { state: "invalid", message: INVALID_EXTRACTION_MESSAGE };
  const blocked = reviewSaveGate({ syntax, acknowledged: false });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /Save again to keep it anyway/);
  assert.equal(reviewSaveGate({ syntax, acknowledged: true }).ok, true);
  assert.equal(
    reviewSaveGate({
      syntax: { state: "incomplete", message: INCOMPLETE_EXTRACTION_MESSAGE },
      acknowledged: false,
    }).ok,
    true,
  );
  assert.equal(reviewSaveGate({ syntax: { state: "ok", message: "" } }).ok, true);
});

test("qwen and gemini share the wrap instructions", () => {
  assert.match(EXTRACTION_SYSTEM, /wrapped single-line comment/);
  assert.match(EXTRACTION_SYSTEM, /Editor line numbers are not source/);
  assert.match(EXTRACTION_SYSTEM, /wrapped string/);
  assert.match(EXTRACTION_SYSTEM, /wrapped expression/);
  assert.match(EXTRACTION_SYSTEM, /Cropped or cut-off text stays cropped/);
  assert.match(extractionUser({}), /Join visual wraps of comments, strings, and expressions/);
  assert.match(extractionUser({}), /Do not invent cropped characters/);
  const inference = readFileSync(new URL("../server/services/inference.js", import.meta.url), "utf8");
  const cloud = readFileSync(new URL("../cloud/src/index.js", import.meta.url), "utf8");
  const review = readFileSync(new URL("../src/components/ReviewDialog.jsx", import.meta.url), "utf8");
  const workspace = readFileSync(new URL("../src/components/Workspace.jsx", import.meta.url), "utf8");
  assert.match(inference, /system: EXTRACTION_SYSTEM/);
  assert.match(cloud, /system: EXTRACTION_SYSTEM/);
  assert.match(review, /reviewSaveGate/);
  assert.match(workspace, /syntaxFlagged/);
  assert.match(workspace, /was not repaired/);
});
