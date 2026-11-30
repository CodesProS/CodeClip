# Demonstration sequence

Use a machine with Ollama and `qwen3-vl:4b-instruct`. Leave cloud fallback off. The steps below call the live model. Do not paste an old transcript in place of a new extraction.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Open `http://127.0.0.1:8787/CodeClip/`. Register a local account and create a JavaScript project.

1. Screenshot extraction. On the Screenshot tab, choose `eval/fixtures/images/js-1.png` and Extract code. The review should show JavaScript and a `.js` filename before you save. `eval/fixtures/images/py-1.png` should come back as Python.
2. Language and filename. The title bar of each fixture image shows the reference filename. Correct the suggestion if the model misses it. Nothing is saved until you accept the review.
3. Deterministic merge. Save `showcase/examples/price.js` as `price.js`. Extract or paste `showcase/examples/price-updated.js` and choose Update existing file. The return change should replace the old return and leave the function once.
4. Ambiguous merge. Add `showcase/examples/ambiguous.py` to a Python project. Review a capture whose only line is `    return 1`. The preview stays ambiguous. Suggest merge with local AI may propose a patch, or it may refuse. Accept proposed changes is the only write.
5. Reordered capture. If a capture repeats a function that is already earlier in the file, CodeClip does not append a second copy. Ask for an AI suggestion or edit the preview.
6. Chrome webpage. Load `extension/` unpacked at `chrome://extensions`. Open the project, open a documentation page, Capture visible page, crop the code, and Send to CodeClip. The Screenshot tab receives the image and waits for Extract code.
7. YouTube frame. Pause a programming video you are allowed to view, in normal or theatre mode. Capture it. When the player is visible, the extension crops to that frame and keeps `video.currentTime` in the watch URL. If the crop misses, drag a rectangle. The saved capture keeps the timestamped reference.
8. Run code. Open a JavaScript or Python file and run it from the editor. Java, C, and C++ stay editable and are not executed.
9. ZIP export. Download the project ZIP from the workspace and confirm each file is inside it.
10. Pages with and without the companion. Stop the companion and refresh `http://127.0.0.1:8787/CodeClip/` only after starting it again, or open the published `https://<user>.github.io/CodeClip/` site. Registration, editing, manual transcription, JavaScript, Python, and ZIP export work with no companion. Extraction needs the companion on loopback and, from Pages, the pairing token plus the local-network permission. If the browser blocks loopback, use the local `/CodeClip/` app. Do not expose ports 8787 or 11434.
