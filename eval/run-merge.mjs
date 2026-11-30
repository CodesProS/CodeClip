import { planMerge } from "../src/lib/merge.js";

const triples = [
  {
    id: "change-return",
    existing: "function price(total) {\n  return total;\n}\n",
    incoming: "function price(total) {\n  return total * 1.05;\n}\n",
    expect: "aligned",
  },
  {
    id: "insert-line",
    existing: "def greet(name):\n    print(name)\n",
    incoming: "def greet(name):\n    print(\"Hello\")\n    print(name)\n",
    expect: "aligned",
  },
  {
    id: "keep-second",
    existing: "def first():\n    return 1\n\ndef second():\n    return 2\n",
    incoming: "def first():\n    return 10\n",
    expect: "aligned",
  },
  {
    id: "ambiguous-anchor",
    existing: "def a():\n    return 1\n\ndef b():\n    return 1\n\ndef c():\n    return 2\n",
    incoming: "    return 1\n",
    expect: "ambiguous",
  },
];

const results = triples.map((triple) => {
  const planned = planMerge(triple.existing, triple.incoming);
  return {
    id: triple.id,
    strategy: planned.strategy,
    ambiguous: planned.ambiguous,
    matchedExpectation: planned.strategy === triple.expect || (triple.expect === "aligned" && planned.strategy === "aligned"),
  };
});
console.log(JSON.stringify({
  measured: true,
  kind: "deterministic-merge-only",
  note: "These rows exercise planMerge. They are not model accuracy, latency, or GPU measurements.",
  results,
}, null, 2));
