import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const extension = new URL("../extension/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", extension), "utf8"));
const background = readFileSync(new URL("background.js", extension), "utf8");
const popup = readFileSync(new URL("popup.js", extension), "utf8");
const capturePanel = readFileSync(new URL("../src/components/CapturePanel.jsx", import.meta.url), "utf8");

test("the extension opens a global side panel from the toolbar click", () => {
  assert.equal(manifest.version, "1.2.0");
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

test("the screenshot hint names local and cloud extraction", () => {
  assert.match(
    capturePanel,
    /Extract code with the local Qwen model, a cloud model \(by enabling cloud processing in settings\), or transcribe it yourself\. The image preview stays in this session only\./,
  );
});
