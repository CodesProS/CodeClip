# CodeClip hosted API

This Worker is a small gateway in front of Gemini and OnlineCompiler.io. It does not store projects, accounts, or source.

## Endpoints

- `GET /api/health` reports whether hosted AI and compilation are configured. It does not call those providers.
- `POST /api/extract` transcribes a screenshot with a free-tier Gemini Flash model.
- `POST /api/merge` asks Gemini for a localized merge, then keeps the edit only if it passes the same patch checks as the local app.
- `POST /api/execute` compiles and runs Java (`openjdk-25`), C (`gcc-15`), or C++ (`g++-15`).

Each POST requires a Cloudflare Turnstile token. The Worker checks the token, the site hostname, the action, the age, and that the same token is not reused. Per-network and daily counters live in one Durable Object. The counters do not store code or images.

## Limits

- AI: 2 requests per minute per IP, 40 per day for the whole Worker.
- Compiler: 5 requests per minute per IP, 80 per day for the whole Worker.
- Compiler runs use an 8 second limit and 256 MB.
- Program input is capped at 64 KB.
- Failed upstream calls still count, because the provider may have charged the free quota.
- There is no automatic retry.

`CLOUD_INFERENCE_ENABLED` and `CLOUD_COMPILE_ENABLED` in `wrangler.jsonc` turn the expensive routes off without deleting secrets.

## Secrets

Set these with Wrangler from `cloud/`, and never put them in `wrangler.jsonc` or the frontend:

```powershell
npx.cmd wrangler secret put GEMINI_API_KEY --config cloud/wrangler.jsonc
npx.cmd wrangler secret put ONLINECOMPILER_API_KEY --config cloud/wrangler.jsonc
npx.cmd wrangler secret put TURNSTILE_SECRET_KEY --config cloud/wrangler.jsonc
```

Local development reads `cloud/.dev.vars`, which is gitignored. Copy `cloud/.dev.vars.example`.

The public site key and Worker URL belong in `public/cloud-config.json`. They are not secrets. Both GitHub Pages sites use the same Worker.

## Deploy

```powershell
npm.cmd run cloud:deploy
```

The account must stay on the Workers free plan. Do not enable billing, a custom domain, or a paid model.
