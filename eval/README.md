# Evaluation

`fixtures/snippets.json` holds 30 original short snippets — five each for JavaScript, Python, Java, C, C++, and text or ambiguous fragments — plus wrapped-comment, wrapped-string, long-expression, and cropped-string regressions. A wrapped fixture's source stays one logical line. The cropped string records the visible prefix only.

`render-fixtures.mjs` turns those snippets into PNG screenshots with Edge or Chrome. It uses a local browser, not an image model. The pictures mix dark and light editor themes, line numbers, a smaller font, cropped code, and a few non-code panels. `fixtures/manifest.json` records what is actually visible. `fixtures/images/<id>.png` are the rendered files.

`run-extraction.mjs` posts each screenshot to the companion at `POST /api/extract`. It scores character error rate, exact lines, indentation, language, filename, latency, failures, and GPU memory when `nvidia-smi` works. The first fixture is the cold start. If the companion or the model is down, it says the run was not measured.

`run-merge.mjs` runs at least 20 deterministic merge cases. That output is not a vision benchmark.

`run-merge-ai.mjs` sends one deterministic merge and two ambiguous merges to the live companion. It prints the companion's actual response.

```powershell
node eval/render-fixtures.mjs
npm.cmd run server
node eval/run-merge.mjs
node eval/run-extraction.mjs
node eval/run-merge-ai.mjs
```
