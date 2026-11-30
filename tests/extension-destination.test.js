import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DESTINATION,
  chooseTransferTarget,
  classifyPending,
  handshakePhase,
  isLocalProductionPage,
  isObsoleteAutomaticDefault,
  isTransferCandidate,
  migrateDestination,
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
  "https://codespros.github.io",
];

test("automatic transfer prefers the official site and does not take localhost", () => {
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
  const official = {
    id: 11,
    url: "https://codespros.github.io/CodeClip/#project/js",
    ready: true,
    phase: "ready",
  };
  assert.equal(DEFAULT_DESTINATION, "https://codespros.github.io/CodeClip/");
  assert.equal(isLocalProductionPage(production.url), true);
  assert.equal(isLocalProductionPage("http://127.0.0.1:8787/"), false);
  assert.equal(isTransferCandidate(random.url, origins), false);
  assert.equal(isTransferCandidate("http://127.0.0.1:3000/", origins), false);
  const chosen = chooseTransferTarget([random, dev, pages, production, official], { allowedOrigins: origins });
  assert.equal(chosen.status, "official");
  assert.equal(chosen.tab.id, 11);

  const several = chooseTransferTarget(
    [
      { id: 1, url: "http://127.0.0.1:8787/CodeClip/", ready: true },
      { id: 2, url: "http://localhost:8787/CodeClip/", ready: true },
    ],
    { allowedOrigins: origins },
  );
  assert.equal(several.status, "manual");
  assert.equal(several.tab, null);

  const explicitLocal = chooseTransferTarget(
    [
      { id: 1, url: "http://127.0.0.1:8787/CodeClip/", ready: true, active: false },
      { id: 2, url: "http://127.0.0.1:8787/CodeClip/#project/2", ready: true, active: true },
      { id: 11, url: "https://codespros.github.io/CodeClip/", ready: true },
    ],
    { allowedOrigins: origins, selectedUrl: "http://127.0.0.1:8787/CodeClip/" },
  );
  assert.equal(explicitLocal.status, "selected");
  assert.equal(explicitLocal.tab.id, 2);

  const explicitOfficial = chooseTransferTarget(
    [
      { id: 2, url: "http://127.0.0.1:8787/CodeClip/", ready: true },
      { id: 11, url: "https://codespros.github.io/CodeClip/#project/1", ready: true },
    ],
    { allowedOrigins: origins, selectedUrl: "https://codespros.github.io/CodeClip/" },
  );
  assert.equal(explicitOfficial.tab.id, 11);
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

  const intentionalLocal = chooseTransferTarget(
    [
      { id: 2, url: "http://127.0.0.1:8787/CodeClip/#project/9", ready: true },
      { id: 11, url: "https://codespros.github.io/CodeClip/", ready: true },
    ],
    {
      allowedOrigins: origins,
      lastUrl: "http://127.0.0.1:8787/CodeClip/#project/9",
      destinationChoice: "local",
    },
  );
  assert.equal(intentionalLocal.tab.id, 2);
  assert.equal(isObsoleteAutomaticDefault("http://127.0.0.1:8787/CodeClip/"), true);
  assert.deepEqual(migrateDestination({ codeclipUrl: "http://127.0.0.1:8787/CodeClip/" }), {
    url: "https://codespros.github.io/CodeClip/",
    choice: "official",
    migrated: true,
  });
  assert.equal(
    migrateDestination({
      lastDestination: "http://127.0.0.1:8787/CodeClip/#project/9",
    }).choice,
    "local",
  );
  assert.equal(
    migrateDestination({ destinationChoice: "local", codeclipUrl: "http://127.0.0.1:8787/CodeClip/" }).url,
    "http://127.0.0.1:8787/CodeClip/",
  );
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
  assert.equal(transferFailure(chromeError, true).action, "inject");
  assert.match(transferFailure(chromeError, true).reason, /Receiving end does not exist/);
  assert.equal(transferFailure("Extension context invalidated.").action, "inject");
  assert.equal(transferFailure("The tab was closed.", true).action, "stop");
});

test("a crop keeps a live capture, and only real expiration is discarded", () => {
  const saved = pendingRecord(
    { image: "abc", mimeType: "image/png", pageUrl: "https://www.youtube.com/watch?v=abcdefghijk", currentTime: 12 },
    5_000,
  );
  const cropped = refreshPending(saved, {
    ...saved,
    image: "cropped",
    originalImage: saved.image,
    crop: { x: 1, y: 2, width: 30, height: 40 },
    pageUrl: "https://www.youtube.com/watch?v=abcdefghijk",
  }, 5_000 + 60_000);
  assert.equal(cropped.image, "cropped");
  assert.equal(cropped.id, saved.id);
  assert.equal(cropped.expiresAt, saved.expiresAt);
  assert.equal(classifyPending(cropped, 5_000 + 60_000).state, "ready");
  assert.equal(refreshPending(saved, saved, saved.expiresAt + 1), null);
  assert.equal(shouldDiscardPending("missing"), false);
  assert.equal(shouldDiscardPending("invalid"), false);
  assert.equal(shouldDiscardPending("ready"), false);
  assert.equal(shouldDiscardPending("expired"), true);
  assert.equal(cropped.originalImage, saved.originalImage);
  assert.equal(cropped.createdAt, saved.createdAt);
  assert.equal(cropped.videoId, "abcdefghijk");
  assert.deepEqual(cropped.crop, { x: 1, y: 2, width: 30, height: 40 });
  const replaced = refreshPending(saved, { image: "new", mimeType: "image/png", replace: true }, 5_000 + 1000);
  assert.notEqual(replaced.id, saved.id);
  assert.equal(replaced.expiresAt > saved.expiresAt, true);
  assert.equal(classifyPending(null).state, "missing");
  assert.equal(classifyPending({ expiresAt: saved.expiresAt, image: "" }, 5_000).state, "invalid");
});
