import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const snippets = JSON.parse(readFileSync(join(root, "fixtures", "snippets.json"), "utf8"));
const imageDir = join(root, "fixtures", "images");
const htmlDir = join(tmpdir(), "codeclip-fixture-html");
const profile = join(tmpdir(), "codeclip-fixture-browser");

const browsers = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function plan(snippet, index) {
  const wrap = ["js-wrap-comment", "js-wrap-string", "js-wrap-expr", "py-wrap-comment"].includes(snippet.id);
  const clip = snippet.id === "js-clip-string";
  const cropped = ["js-5", "py-3", "c-4"].includes(snippet.id) || clip;
  const lineNumbers =
    ["js-2", "py-4", "java-3", "c-2", "cpp-4", "text-1"].includes(snippet.id) ||
    ["js-wrap-comment", "js-wrap-string", "py-wrap-comment", "js-clip-string"].includes(snippet.id);
  const small = ["js-4", "py-5", "java-1", "cpp-1"].includes(snippet.id);
  const clutter = ["java-5", "cpp-2", "text-2"].includes(snippet.id);
  const source = snippet.visibleCode || snippet.code;
  const lines = source.replace(/\n$/, "").split("\n");
  const visibleLines = cropped && !snippet.visibleCode ? lines.slice(0, Math.max(1, lines.length - 1)) : lines;
  return {
    id: snippet.id,
    language: snippet.language,
    filename: snippet.filename,
    referenceCode: snippet.code,
    visibleCode: `${visibleLines.join("\n")}\n`,
    dark: index % 2 === 0,
    lineNumbers,
    small,
    clutter,
    cropped,
    wrap,
    clip,
    width: wrap || clip ? 760 : small ? 980 : 1100,
    height: cropped ? 390 : clutter ? 760 : 560,
  };
}

function page(item) {
  const dark = item.dark;
  const background = dark ? "#1e1e1e" : "#ffffff";
  const foreground = dark ? "#d4d4d4" : "#24292f";
  const chrome = dark ? "#252526" : "#f3f3f3";
  const muted = dark ? "#858585" : "#6e7781";
  const gutter = dark ? "#313131" : "#f6f8fa";
  const size = item.small ? "11px" : "18px";
  const rows = item.visibleCode.replace(/\n$/, "").split("\n");
  const body = rows
    .map((line, index) => {
      const number = item.lineNumbers
        ? `<span class="num">${index + 1}</span>`
        : "";
      const codeClass = item.wrap ? "code wrap" : "code";
      const rowClass = item.wrap ? "row wrap" : "row";
      return `<div class="${rowClass}">${number}<span class="${codeClass}">${escapeHtml(line) || " "}</span></div>`;
    })
    .join("");
  const sidebar = item.clutter
    ? `<aside class="side"><strong>Explorer</strong><p>${escapeHtml(item.filename)}</p><p>README.md</p><button>Run</button></aside>`
    : "";
  const terminal = item.clutter
    ? `<footer class="term">Terminal — not source<br>PS demo&gt; ready</footer>`
    : "";
  const cropNote = item.cropped ? `<div class="fold">Lines below the fold are not visible</div>` : "";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(item.filename)}</title>
<style>
  html, body { margin: 0; background: ${chrome}; color: ${foreground}; font-family: "Segoe UI", sans-serif; }
  .window { margin: 18px; border: 1px solid ${dark ? "#111" : "#d0d7de"}; background: ${background}; }
  .title { padding: 8px 12px; background: ${chrome}; font-size: 13px; }
  .body { display: flex; }
  .side { width: 180px; padding: 12px; background: ${gutter}; font-size: 13px; }
  .side button { margin-top: 12px; }
  .editor { flex: 1; padding: 12px 0; font-family: Consolas, "Courier New", monospace; font-size: ${size}; line-height: 1.45; }
  .row { display: flex; white-space: pre; }
  .row.wrap { align-items: flex-start; }
  .num { width: 46px; text-align: right; padding-right: 12px; color: ${muted}; background: ${gutter}; }
  .code { white-space: pre; }
  .code.wrap { white-space: pre-wrap; overflow-wrap: anywhere; display: inline-block; max-width: 280px; }
  .fold, .term { padding: 8px 12px; background: ${chrome}; color: ${muted}; font-size: 12px; }
</style>
</head>
<body>
  <div class="window">
    <div class="title">${escapeHtml(item.filename)} — editor</div>
    <div class="body">${sidebar}<div class="editor">${body}</div></div>
    ${cropNote}${terminal}
  </div>
</body>
</html>`;
}

const browser = browsers.find((candidate) => existsSync(candidate));
if (!browser) {
  console.error("No local Edge or Chrome executable was found. Screenshots were not rendered.");
  process.exit(1);
}

rmSync(htmlDir, { recursive: true, force: true });
rmSync(profile, { recursive: true, force: true });
mkdirSync(htmlDir, { recursive: true });
mkdirSync(imageDir, { recursive: true });
mkdirSync(profile, { recursive: true });

const only = process.env.ONLY
  ? new Set(process.env.ONLY.split(",").map((item) => item.trim()).filter(Boolean))
  : null;
const manifestPath = join(root, "fixtures", "manifest.json");
const manifest =
  only && existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, "utf8")).filter((item) => !only.has(item.id))
    : [];
for (const [index, snippet] of snippets.entries()) {
  if (only && !only.has(snippet.id)) continue;
  const item = plan(snippet, index);
  const htmlPath = join(htmlDir, `${item.id}.html`);
  const imagePath = join(imageDir, `${item.id}.png`);
  writeFileSync(htmlPath, page(item));
  rmSync(imagePath, { force: true });
  const shot = spawnSync(browser, [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--allow-file-access-from-files",
    "--force-device-scale-factor=1",
    `--user-data-dir=${profile}`,
    `--window-size=${item.width},${item.height}`,
    `--screenshot=${imagePath}`,
    pathToFileURL(htmlPath).href,
  ], { timeout: 30000, encoding: "utf8" });
  if (!existsSync(imagePath)) {
    console.error(`Screenshot failed for ${item.id}.`);
    console.error(shot.stderr || shot.stdout || shot.error || "no output");
    process.exit(1);
  }
  manifest.push({
    id: item.id,
    language: item.language,
    filename: item.filename,
    image: `images/${item.id}.png`,
    visibleCode: item.visibleCode,
    dark: item.dark,
    lineNumbers: item.lineNumbers,
    small: item.small,
    clutter: item.clutter,
    cropped: item.cropped,
    wrapped: item.wrap,
    clipped: item.clip,
    clear: !item.lineNumbers && !item.cropped && !item.wrap,
  });
  console.log(`rendered ${item.id}`);
}

writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
rmSync(htmlDir, { recursive: true, force: true });
rmSync(profile, { recursive: true, force: true });
console.log(`Rendered ${manifest.length} screenshots with ${browser}.`);
