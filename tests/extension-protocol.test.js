import test from "node:test";
import assert from "node:assert/strict";
import {
  approvedTargets,
  captureMessage,
  isApprovedPage,
  isCapturablePage,
  pendingRecord,
  readPending,
  sanitizePageUrl,
} from "../extension/protocol.js";
import { describeCaptureSource, filenameHintForCapture, sanitizePageUrl as sanitizeAppUrl } from "../src/lib/sourceUrl.js";
import { validateCompanionBase } from "../src/lib/api.js";

const origins = ["http://127.0.0.1:5173", "https://ada.github.io"];

test("only approved CodeClip origins and paths are transfer targets", () => {
  assert.equal(isApprovedPage("http://127.0.0.1:5173/", origins), true);
  assert.equal(isApprovedPage("http://127.0.0.1:5173/CodeClip/", origins), true);
  assert.equal(isApprovedPage("https://ada.github.io/CodeClip", origins), true);
  assert.equal(isApprovedPage("https://ada.github.io/CodeClip/index.html", origins), true);
  assert.equal(isApprovedPage("https://ada.github.io/other", origins), false);
  assert.equal(isApprovedPage("https://ada.github.io/Notes/", origins, ["/Notes/"]), true);
  assert.equal(isApprovedPage("https://evil.example/CodeClip/", origins), false);
  assert.equal(isApprovedPage("https://evil.example/Notes/", origins, ["/Notes/"]), false);
  const tabs = approvedTargets(
    [
      { id: 1, url: "https://ada.github.io/" },
      { id: 2, url: "https://ada.github.io/CodeClip/" },
      { id: 3, url: "https://ada.github.io/Notes/" },
      { url: "https://ada.github.io/CodeClip/" },
    ],
    origins,
    ["/Notes"],
  );
  assert.deepEqual(tabs.map((tab) => tab.id), [1, 2, 3]);
  assert.equal(isCapturablePage("chrome://settings"), false);
  assert.equal(isCapturablePage("https://www.youtube.com/watch?v=abcdefghijk"), true);
});

test("capture messages drop secrets and reject oversized payloads", () => {
  const message = captureMessage({
    image: "abc",
    mimeType: "image/png",
    pageUrl: "https://example.com/lesson?token=secret&v=1#auth",
    sourceType: "image",
  });
  assert.equal(message.payload.pageUrl.includes("token"), false);
  assert.equal(message.payload.pageUrl.includes("auth"), false);
  assert.equal(message.payload.pageUrl.includes("v=1"), true);
  assert.equal(captureMessage({ image: "x".repeat(12_000_001), mimeType: "image/png" }), null);
  const record = pendingRecord({ image: "abc", mimeType: "image/png", pageUrl: "https://example.com" }, 1_000);
  assert.equal(readPending(record, 1_000 + 60_000)?.image, "abc");
  assert.equal(readPending(record, 1_000 + 130_000)?.image, "abc");
  assert.equal(readPending(record, 1_000 + 10 * 60 * 1000 - 1)?.image, "abc");
  assert.equal(readPending(record, 1_000 + 10 * 60 * 1000 + 1), null);
});

test("youtube metadata keeps an observed timestamp and does not invent one", () => {
  const timed = describeCaptureSource({
    pageUrl: "https://www.youtube.com/watch?v=abcdefghijk&list=secret",
    currentTime: 42.2,
    isYouTube: true,
  });
  assert.equal(timed.sourceType, "youtube");
  assert.equal(timed.reference, "https://www.youtube.com/watch?v=abcdefghijk&t=42s");
  assert.equal(filenameHintForCapture(timed.reference), "");
  assert.equal(filenameHintForCapture("capture.png"), "capture.png");
  const untimed = describeCaptureSource({
    pageUrl: "https://youtu.be/abcdefghijk",
    currentTime: null,
    isYouTube: true,
  });
  assert.equal(untimed.reference.includes("t="), false);
  const page = describeCaptureSource({
    pageUrl: "https://notes.example/a?token=1&page=2#frag",
    isYouTube: false,
  });
  assert.equal(page.sourceType, "image");
  assert.equal(page.reference.includes("token"), false);
  assert.equal(page.reference.includes("frag"), false);
  assert.equal(sanitizeAppUrl("https://notes.example/a?token=1"), sanitizePageUrl("https://notes.example/a?token=1"));
});

test("the companion address stays on loopback", () => {
  assert.equal(validateCompanionBase("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  assert.equal(validateCompanionBase(""), "");
  assert.throws(() => validateCompanionBase("https://example.com"), /loopback|localhost/);
  assert.throws(() => validateCompanionBase("http://127.0.0.1:8787/other"), /localhost/);
});
