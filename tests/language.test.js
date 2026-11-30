import test from "node:test";
import assert from "node:assert/strict";
import { detectLanguage, resolveExtraction, suggestFilename } from "../src/lib/language.js";

test("python syntax beats a javascript project hint", () => {
  const result = detectLanguage({
    code: "def greet(name):\n    print(name)\n",
    projectLanguage: "JavaScript",
  });
  assert.equal(result.language, "Python");
  assert.notEqual(result.confidence, "low");
});

test("javascript markers are recognized", () => {
  const result = detectLanguage({
    code: "const value = items.filter(item => item);\nconsole.log(value);",
  });
  assert.equal(result.language, "JavaScript");
});

test("java class evidence is recognized", () => {
  const result = detectLanguage({
    code: "import java.util.List;\npublic class Hello {\n  public static void main(String[] args) {\n    System.out.println(\"Hi\");\n  }\n}",
    projectLanguage: "Python",
  });
  assert.equal(result.language, "Java");
});

test("stdio identifies C and iostream identifies C++", () => {
  assert.equal(
    detectLanguage({ code: "#include <stdio.h>\nint main(void) {\n  printf(\"Hi\");\n}" }).language,
    "C",
  );
  assert.equal(
    detectLanguage({ code: "#include <iostream>\nint main() {\n  std::cout << \"Hi\";\n}" }).language,
    "C++",
  );
});

test("an ambiguous C or C++ fragment stays Text", () => {
  const result = detectLanguage({
    code: "int value = 1;\nprintf(\"%d\", value);\nstd::cout << value;",
  });
  assert.equal(result.language, "Text");
  assert.ok(result.warnings.length);
});

test("prose and unsupported syntax stay Text", () => {
  const result = detectLanguage({ code: "Remember to save your work before leaving." });
  assert.equal(result.language, "Text");
  assert.ok(result.warnings.some((warning) => /Text/.test(warning)));
});

test("a visible filename is kept and a collision is only a merge hint", () => {
  const result = suggestFilename({
    visibleFilename: "Screenshot.png",
    code: "public class HelloWorld {\n}\n",
    language: "Java",
    existingNames: ["HelloWorld.java"],
  });
  assert.equal(result.filename, "HelloWorld.java");
  assert.equal(result.mergeTarget, "HelloWorld.java");
});

test("unsafe generated names fall back to a generic filename", () => {
  const result = suggestFilename({
    visibleFilename: "../secrets.js",
    code: "print('hello')",
    language: "Python",
  });
  assert.equal(result.filename, "capture.py");
  assert.equal(result.mergeTarget, null);
});

test("resolution uses the visible source name ahead of a class name", () => {
  const result = resolveExtraction({
    code: "public class Hello {\n  public static void main(String[] args) {}\n}",
    visibleFilename: "notes.java",
    modelLanguage: "Java",
    existingNames: [],
  });
  assert.equal(result.language, "Java");
  assert.equal(result.filename, "notes.java");
});
