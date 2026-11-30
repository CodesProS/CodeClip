# Evaluation

`fixtures/snippets.json` holds 30 original short snippets: five each for JavaScript, Python, Java, C, C++, and text or ambiguous fragments. They are not screenshots yet.

`run-extraction.mjs` scores character error rate, exact line match, and latency only when Ollama is running, `qwen3-vl:4b-instruct` is installed, and `IMAGE_DIR` points at `<id>.png` files you rendered yourself. If the model is absent it prints that the evaluation was not executed and does not invent numbers.

`run-merge.mjs` runs the deterministic merger on four small triples. That output is not a vision benchmark.

```powershell
node eval/run-merge.mjs
node eval/run-extraction.mjs
```
