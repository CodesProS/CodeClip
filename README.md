# CodeClip

CodeClip turns code from tutorial screenshots into editable project files. The React app is unchanged in layout and styling. Screenshot extraction, language identification, filename suggestions, and ambiguous-merge suggestions run through a local Express companion and Ollama. Qwen3-VL 4B Instruct (`qwen3-vl:4b-instruct`) is the only local model. Manual transcription, samples, projects, and the browser runner still work when that model is unavailable.

The visual frontend is the existing one. `src/index.css` is unchanged.

## What works

- Browser-local accounts and project storage.
- Project and file management, editor tabs, undo/redo, find, copy, download, and ZIP export.
- JavaScript and Python execution in the browser. Java, C, C++, and Text are editing and extraction languages only.
- Preset samples and manual screenshot transcription.
- Local Qwen extraction of PNG, JPEG, and WebP screenshots, with a suggested language and filename that you can override.
- Deterministic merging for exact overlap, contained captures, and unambiguous edits. Ambiguous merges can request a local Qwen suggestion. Files change only when you accept the preview.
- A Chrome extension that sends the visible page, or a visible YouTube frame and timestamp, into the open project.
- Optional Gemini Flash fallback, disabled unless you configure a free-tier key and approve a request.
- GitHub Pages for the static app. The public site does not run Ollama.

## Requirements

- Node.js 22.12 or newer.
- Ollama, only if you want AI extraction. The model is several gigabytes and stays on your machine.
- Google Chrome, only for the unpacked extension.
- No paid API, cloud GPU, or public tunnel is required.

Intended local hardware for the vision model is an NVIDIA RTX 4070 Laptop with 16 GB of RAM. This repository does not claim measured speed or accuracy for that machine.

## Architecture

```
React app (Vite, /CodeClip/ in production)
        |
        |  same-origin /api, or http://127.0.0.1:8787 with a pairing token
        v
Express companion (loopback only)
        |
        +-- Ollama qwen3-vl:4b-instruct
        +-- optional free-tier Gemini, off by default
```

Accounts, projects, files, and capture history stay in `localStorage`. Screenshot bytes and the pairing token are not stored. The extension does not use a cloud relay.

## Install Ollama and the model

Install Ollama from its own site, then in PowerShell:

```powershell
ollama pull qwen3-vl:4b-instruct
ollama list
```

`ollama list` should include `qwen3-vl:4b-instruct`. The model accepts images through Ollama's chat API. CodeClip calls that API over HTTP. It does not launch the Ollama CLI for each screenshot.

Check the server:

```powershell
curl http://127.0.0.1:11434/api/tags
```

If nothing answers, start the Ollama app or run `ollama serve`. Do not start a second server if one is already listening on port 11434. Stop CodeClip with Ctrl+C in each terminal you started. Stop a manually started Ollama process from that terminal as well. Quitting the Ollama tray app stops the desktop server.

## Local development

From this directory, in PowerShell:

```powershell
npm.cmd ci
npm.cmd run server
```

In a second terminal:

```powershell
npm.cmd run dev
```

Open the URL Vite prints. The dev server proxies `/api` to `http://127.0.0.1:8787`. Leave the companion address in Settings empty for this mode. The companion prints a pairing token. Local development does not need it. A public GitHub Pages origin does.

## Local production

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

`scripts\start-codeclip.cmd` runs those checks without changing PowerShell's execution policy. `scripts\start-codeclip.ps1` is the same script if your policy already allows it. Neither file downloads Ollama or a model. If CodeClip is already answering on port 8787, the launcher opens the app and leaves that process running. If Ollama is stopped, the script starts `ollama serve` only when port 11434 is closed.

Open `http://127.0.0.1:8787/CodeClip/`. `http://127.0.0.1:8787/` redirects there. This serves the same production build as GitHub Pages, plus the API on the same origin. The app listens only on loopback. The local model uses a 4096-token context unless `OLLAMA_NUM_CTX` sets a value from 2048 to 8192.

## Extraction

1. Open a project and the Screenshot tab.
2. Drop a PNG, JPG, or WebP image up to 8 MB.
3. Choose Extract code. Cancel stays available, and replacing the image cancels the old request.
4. Review the code, language, and filename. Save a new file or update an existing one.
5. If extraction fails, the image stays. Use Transcribe manually, or retry. Preset samples are never substituted for a failed image.

The model is told to transcribe only what is visible. Cropped, incomplete programs stay incomplete.

## Merging

Exact copies, empty captures, boundary overlap, and a uniquely contained capture are handled in the browser. A single unambiguous edit, such as a changed `return` or a line inserted between stable neighbors, updates that region and leaves the rest of the file alone. If the fragment matches more than one place, the preview is labeled as a manual append and you can request Suggest merge with local AI. Accept proposed changes is the only action that writes the file. If the target file changes while the preview is open, CodeClip asks you to review it again.

## YouTube and the extension

The YouTube reference tab still accepts a video URL and a timestamp such as `03:42`.

To capture a frame, install `extension/` unpacked (see `extension/README.md`):

1. `chrome://extensions`, Developer mode, Load unpacked, choose `extension`.
2. Open a CodeClip project.
3. Pause a YouTube lesson or open a normal webpage.
4. Capture visible page, crop if needed, and Send to CodeClip.
5. Extract the screenshot from the Screenshot tab as usual.

The extension uses `captureVisibleTab` once per click. It does not download the video. If the player region cannot be read, crop the code yourself. Fullscreen and protected video may fail. That is a browser limit, not a bypass.

## GitHub Pages

The workflow `.github/workflows/deploy.yml` runs `npm test` and `npm run build`, then deploys `dist` to GitHub Pages. The site base path is `/CodeClip/`. That path is correct for any GitHub repository named CodeClip, including a personal fork and the official repository. A differently named repository can set `CODECLIP_BASE` to one path segment, such as `/Notes/`, before `npm run build` and `npm start`. No application source edit is required. Pages cannot run Express or Ollama. Without a local companion you can still register, edit, run JavaScript and Python, transcribe manually, and export files.

To use your laptop's model from the public site:

1. Run `npm.cmd run server` on the laptop. Leave Ollama on loopback.
2. Add each exact Pages origin, such as `https://your-name.github.io` and the official organization origin, to `ALLOWED_ORIGINS` in `.env`. Separate origins with commas. Do not use a wildcard.
3. In CodeClip Settings, set the companion address to `http://127.0.0.1:8787` and paste the pairing token printed by the companion. The token is kept in tab memory only.
4. Allow Chrome's local-network permission if it asks. Do not disable browser security.
5. If the browser will not reach loopback, open `http://127.0.0.1:8787/CodeClip/` on the same machine instead.

Do not publish port 11434 or 8787 to the internet.

## Optional cloud fallback

Copy `.env.example` to `.env` if you want local overrides. Cloud fallback stays off when `CLOUD_FALLBACK_ENABLED` is not `true`. A key is never put in the frontend, the extension, or git.

The only accepted model IDs are free-tier Flash models: `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, and `gemini-3.1-flash-lite`. The default is `gemini-3.8-flash`. Other IDs are refused so a paid model cannot be selected by configuration. Use a Google AI Studio key from a project that has no billing account. A billed project can incur charges even for a model that also has a free tier. CodeClip cannot detect that for you. Leave the feature off unless you have confirmed the key is unbilled. Each cloud attempt still requires the Try cloud fallback or Suggest merge with cloud fallback button. Quota errors are not retried.

Google may use free-tier prompts to improve its products. Do not send screenshots you cannot share.

## Privacy

Stored keys are `codeclip.student.v2`, `codeclip.settings.v2`, `codeclip.users`, `codeclip.session`, plus `codeclip.companion.v1` for the companion address only. Passwords remain salted PBKDF2 hashes. Projects stay under the account-specific key. Raw screenshots, model requests, and API keys are not written to project storage. Image object URLs are revoked when the review closes.

## Tests and build

```powershell
npm.cmd test
npm.cmd run build
```

Tests use Node's built-in runner and mock the model. They do not prove extraction accuracy.

Vision and merge evaluation scripts live in `eval/`. `node eval/render-fixtures.mjs` renders the 30 snippet screenshots in a local browser. `node eval/run-extraction.mjs` scores them through `POST /api/extract` when the companion and Qwen are running. `node eval/run-merge.mjs` scores deterministic merges. `node eval/run-merge-ai.mjs` sends ambiguous merges to Qwen. None of these scripts invent numbers when the model or the screenshots are missing.

## Troubleshooting

- Ollama is not running: start it, then Check connection in Settings. The Screenshot tab stays on manual transcription.
- The model is missing: `ollama pull qwen3-vl:4b-instruct`.
- The GPU is out of memory: close other GPU apps and keep a single loaded model. CodeClip does not switch to the cloud on its own.
- Port 8787 is in use: set `PORT` in `.env` and use that port in Settings.
- Chrome blocks the public site from calling 127.0.0.1: allow the local-network prompt, or open the local `/CodeClip/` app.
- The pairing token is rejected: copy the current token from the companion terminal. It changes every time the companion starts.
- Extraction is slow or the screenshot is unreadable: the first request loads the model. Crop to the code and retry, or transcribe manually.
- The extension does not deliver: CodeClip must be logged in with a project open, on an approved address. Reload that tab after installing the extension.
- Cloud fallback is unavailable: it is off unless `.env` enables it with a free-tier key and an allowlisted model.
- GitHub Pages cannot find assets: the site must be served under `/CodeClip/`.

## Known limits

Java, C, and C++ are not executed. Python needs a first-run Pyodide download. Images larger than 8 MB, 8192 pixels on a side, or 12 million pixels are rejected instead of being resampled. One local inference runs at a time, with a short queue. There is no hosted inference backend.
