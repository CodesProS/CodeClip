import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseTransferTarget,
  classifyPending,
  handshakePhase,
  isLocalProductionPage,
  isTransferCandidate,
  missingContentScriptError,
  originsForDiscovery,
  pendingRecord,
  refreshPending,
  shouldDiscardPending,
  transferFailure,
} from "../extension/protocol.js";

const origins = [
  "http://127.0.0.1:8787",
  "http://localhost:8787",
  "http://127.0.0.1:5173",
  "https://nihalcode.github.io",
];

test("automatic transfer prefers one ready local production tab and does not guess", () => {
  const production = {
    id: 7,
    url: "http://127.0.0.1:8787/CodeClip/#project/1",
    ready: true,
    phase: "ready",
  };
  const dev = { id: 3, url: "http://127.0.0.1:5173/", ready: true, phase: "ready" };
  const random = { id: 9, url: "http://127.0.0.1:8787/other", ready: true, phase: "ready" };
  const pages = {
    id: 4,
    url: "https://nihalcode.github.io/CodeClip/",
    ready: true,
    phase: "ready",
  };
  assert.equal(isLocalProductionPage(production.url), true);
  assert.equal(isLocalProductionPage("http://127.0.0.1:8787/"), false);
  assert.equal(isTransferCandidate(random.url, origins), false);
  assert.equal(isTransferCandidate("http://127.0.0.1:3000/", origins), false);
  const chosen = chooseTransferTarget([random, dev, pages, production], { allowedOrigins: origins });
  assert.equal(chosen.status, "local-production");
  assert.equal(chosen.tab.id, 7);

  const several = chooseTransferTarget(
    [
      { id: 1, url: "http://127.0.0.1:8787/CodeClip/", ready: true },
      { id: 2, url: "http://localhost:8787/CodeClip/", ready: true },
    ],
    { allowedOrigins: origins },
  );
  assert.equal(several.status, "ambiguous");
  assert.equal(several.tab, null);

  const active = chooseTransferTarget(
    [
      { id: 1, url: "http://127.0.0.1:8787/CodeClip/", ready: true, active: false },
      { id: 2, url: "http://127.0.0.1:8787/CodeClip/#project/2", ready: true, active: true },
    ],
    { allowedOrigins: origins },
  );
  assert.equal(active.status, "selected");
  assert.equal(active.tab.id, 2);
});

test("an explicit address is used, then the last valid destination, never a random localhost page", () => {
  const tabs = [
    { id: 1, url: "http://127.0.0.1:5173/", ready: true },
    { id: 2, url: "http://127.0.0.1:8787/CodeClip/", ready: true },
    { id: 3, url: "http://127.0.0.1:3000/", ready: true },
  ];
  const selected = chooseTransferTarget(tabs, {
    allowedOrigins: origins,
    selectedUrl: "http://127.0.0.1:5173/",
  });
  assert.equal(selected.status, "selected");
  assert.equal(selected.tab.id, 1);

  const missing = chooseTransferTarget(tabs, {
    allowedOrigins: origins,
    selectedUrl: "http://127.0.0.1:8787/",
  });
  assert.equal(missing.status, "manual");
  assert.equal(missing.tab, null);

  const last = chooseTransferTarget(
    [{ id: 8, url: "https://nihalcode.github.io/CodeClip/", ready: false, status: "complete" }],
    {
      allowedOrigins: origins,
      lastUrl: "https://nihalcode.github.io/CodeClip/",
    },
  );
  assert.equal(last.status, "last");
  assert.equal(last.tab.id, 8);
  const publicOverLocal = chooseTransferTarget(
    [
      { id: 2, url: "http://127.0.0.1:8787/CodeClip/", ready: true },
      { id: 9, url: "https://nihalcode.github.io/CodeClip/", ready: true },
    ],
    {
      allowedOrigins: origins,
      lastUrl: "https://nihalcode.github.io/CodeClip/",
    },
  );
  assert.equal(publicOverLocal.status, "last");
  assert.equal(publicOverLocal.tab.id, 9);

  const ignoredDevDefault = chooseTransferTarget(
    [{ id: 3, url: "http://127.0.0.1:5173/", ready: false }],
    { allowedOrigins: origins, lastUrl: "http://127.0.0.1:5173/" },
  );
  assert.equal(ignoredDevDefault.status, "manual");
});

test("discovery includes an open GitHub Pages project and not an unrelated port", () => {
  const found = originsForDiscovery(["http://127.0.0.1:8787"], [
    { url: "https://nihalcode.github.io/CodeClip/" },
    { url: "https://nihalcode.github.io/about" },
    { url: "http://127.0.0.1:3000/" },
  ]);
  assert.equal(found.includes("https://nihalcode.github.io"), true);
  assert.equal(found.includes("http://127.0.0.1:3000"), false);
});

test("handshake states stay distinct and the Chrome receiver error is read", () => {
  assert.equal(handshakePhase().phase, "tab-missing");
  assert.equal(
    handshakePhase({ tab: { id: 1, status: "loading" }, contentScript: true }).phase,
    "document-loading",
  );
  assert.equal(
    handshakePhase({ tab: { id: 1, status: "complete" }, contentScript: false }).phase,
    "content-script-missing",
  );
  assert.equal(
    handshakePhase({ tab: { id: 1, status: "complete" }, contentScript: true, ping: null }).phase,
    "react-missing",
  );
  assert.equal(
    handshakePhase({
      tab: { id: 1, status: "complete" },
      contentScript: true,
      ping: { phase: "logged-out", ready: false, reason: "Log in to CodeClip, then send again." },
    }).phase,
    "logged-out",
  );
  assert.equal(
    handshakePhase({
      tab: { id: 1, status: "complete" },
      contentScript: true,
      ping: { phase: "no-project", ready: false },
    }).phase,
    "no-project",
  );
  assert.equal(
    handshakePhase({
      tab: { id: 1, status: "complete" },
      contentScript: true,
      ping: { phase: "ready", ready: true },
    }).ready,
    true,
  );
  const chromeError = "Could not establish connection. Receiving end does not exist.";
  assert.equal(missingContentScriptError(chromeError), true);
  assert.equal(transferFailure(chromeError, false).action, "inject");
  assert.match(transferFailure(chromeError, true).reason, /Receiving end does not exist/);
  assert.equal(transferFailure("The tab was closed.", true).action, "stop");
});

test("a crop keeps a live capture, and only real expiration is discarded", () => {
  const saved = pendingRecord(
    { image: "abc", mimeType: "image/png", pageUrl: "https://www.youtube.com/watch?v=abcdefghijk", currentTime: 12 },
    5_000,
  );
  const cropped = refreshPending(saved, { ...saved, image: "cropped" }, 5_000 + 60_000);
  assert.equal(cropped.image, "cropped");
  assert.equal(cropped.id, saved.id);
  assert.equal(cropped.expiresAt, saved.expiresAt);
  assert.equal(classifyPending(cropped, 5_000 + 60_000).state, "ready");
  assert.equal(refreshPending(saved, saved, saved.expiresAt + 1), null);
  assert.equal(shouldDiscardPending("missing"), false);
  assert.equal(shouldDiscardPending("invalid"), false);
  assert.equal(shouldDiscardPending("ready"), false);
  assert.equal(shouldDiscardPending("expired"), true);
  assert.equal(classifyPending(null).state, "missing");
  assert.equal(classifyPending({ expiresAt: saved.expiresAt, image: "" }, 5_000).state, "invalid");
});
