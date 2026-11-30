import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import JSZip from "jszip";

const extension = new URL("../extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", extension), "utf8"));
const background = readFileSync(new URL("background.js", extension), "utf8");
const popup = readFileSync(new URL("popup.js", extension), "utf8");
const capturePanel = readFileSync(new URL("../src/components/CapturePanel.jsx", import.meta.url), "utf8");

test("the extension opens a global side panel from the toolbar click", () => {
  assert.equal(manifest.version, "1.2.1");
  assert.deepEqual(manifest.host_permissions, [
    "https://codespros.github.io/CodeClip/*",
    "http://127.0.0.1:8787/*",
    "http://localhost:8787/*",
    "http://127.0.0.1:5173/*",
    "http://localhost:5173/*",
  ]);
  assert.doesNotMatch(background, /chrome\.tabs\.query\(\{\}\)/);
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.equal(manifest.side_panel.default_path, "popup.html");
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.action.default_title, "CodeClip Capture");
  assert.match(background, /openPanelOnActionClick:\s*false/);
  assert.doesNotMatch(background, /openPanelOnActionClick:\s*true/);
  assert.match(background, /chrome\.action\.onClicked\.addListener\(openCapturePanel\)/);
  assert.match(background, /chrome\.sidePanel\.open\(/);
  assert.match(popup, /codeclip-capture-grant/);
  assert.match(popup, /The screenshot you already have is still here/);
});

test("the extension ships the CodeClip mark at the Chrome Web Store sizes", async () => {
  for (const size of [16, 32, 48, 128]) {
    const path = `icons/icon${size}.png`;
    assert.equal(manifest.icons[String(size)], path);
    assert.equal(manifest.action.default_icon[String(size)], path);
    const png = readFileSync(new URL(path, extension));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  const packed = await JSZip.loadAsync(readFileSync(new URL("codeclip-capture.zip", extension)));
  const packedManifest = JSON.parse(await packed.file("manifest.json").async("string"));
  assert.equal(packedManifest.icons["128"], "icons/icon128.png");
  for (const size of [16, 32, 48, 128]) {
    const entry = packed.file(`icons/icon${size}.png`);
    const bytes = await entry.async("nodebuffer");
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
});

test("the public privacy policy includes the Limited Use statement", () => {
  const policy = readFileSync(new URL("../public/privacy/index.html", import.meta.url), "utf8");
  assert.match(policy, /https:\/\/codespros\.github\.io\/CodeClip\/privacy\//);
  assert.match(
    policy,
    /The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements\./,
  );
  assert.match(policy, /Gemini/);
  assert.match(policy, /Cloudflare/);
  assert.match(policy, /OnlineCompiler\.io/);
  const panel = readFileSync(new URL("popup.html", extension), "utf8");
  assert.match(panel, /Privacy policy/);
  assert.match(panel, /that page/);
});

test("the screenshot hint names local and cloud extraction", () => {
  assert.match(
    capturePanel,
    /Extract code with the local Qwen model, a cloud model \(by enabling cloud processing in settings\), or transcribe it yourself\. The image preview stays in this session only\./,
  );
});
