# Demonstration sequence

These examples are original. Precomputed text in the repository is not a live model response. On a machine with Ollama and `qwen3-vl:4b-instruct`, warm the model once before the demo:

```powershell
curl http://127.0.0.1:11434/api/tags
```

Then run `npm.cmd run server` and `npm.cmd run dev`, open a project, and extract one small screenshot so the model is loaded. Do not depend on the cloud fallback.

1. AI extraction. Paste `examples/price.js` into an editor, screenshot that window, and use Extract code. Review the language and filename before saving.
2. Intelligent merge. Save `examples/price.js`, then extract `examples/price-updated.js`. The return change should update the existing function. `examples/ambiguous.py` should stay ambiguous when a file already contains two identical `return 1` lines.
3. Chrome extension. Load `extension/` unpacked, open a project, capture a normal documentation page, crop the code, and send it. The Screenshot tab should show the image without extracting until you ask.
4. YouTube. Pause a video you are allowed to view, capture it with the extension, and confirm the review keeps the timestamped watch URL. The manual YouTube reference tab still works without the extension.
5. Existing app. Create an account, duplicate a project, edit a file, run the JavaScript sample, and download a ZIP. This path does not need Ollama.
6. Public build. `npm.cmd run build` then `npm.cmd start`, and open `http://127.0.0.1:8787/CodeClip/`. Stop the companion and confirm manual transcription still opens. GitHub Pages uses the same static build and also works without the companion.

No benchmark numbers are included here because a live Qwen extraction was not run in the environment that assembled this tree.
