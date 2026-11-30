import {
  PENDING_KEY,
  isApprovedPage,
  pendingRecord,
  readPending,
} from "./protocol.js";

async function origins() {
  const stored = await chrome.storage.local.get("origins");
  const extra = Array.isArray(stored.origins) ? stored.origins : [];
  return [
    ...new Set([
      "http://127.0.0.1:5173",
      "http://localhost:5173",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
      ...extra,
    ]),
  ];
}

async function ensurePagesScript() {
  const granted = await chrome.permissions.contains({
    origins: ["https://*.github.io/*"],
  });
  if (!granted) return;
  const existing = await chrome.scripting.getRegisteredContentScripts();
  if (existing.some((script) => script.id === "codeclip-pages")) return;
  await chrome.scripting.registerContentScripts([
    {
      id: "codeclip-pages",
      matches: ["https://*.github.io/*"],
      js: ["content.js"],
      runAt: "document_idle",
    },
  ]);
}

async function deliver() {
  await ensurePagesScript().catch(() => {});
  const stored = await chrome.storage.session.get(PENDING_KEY);
  const payload = readPending(stored[PENDING_KEY]);
  if (!payload) {
    await chrome.storage.session.remove(PENDING_KEY);
    return { ok: false, reason: "The capture expired. Capture the page again." };
  }
  const allowed = await origins();
  const tabs = await chrome.tabs.query({});
  const target = tabs.find((tab) => tab.id && isApprovedPage(tab.url || "", allowed));
  if (!target) {
    return {
      ok: false,
      reason: "Open CodeClip and a project first, then send the capture again.",
    };
  }
  try {
    const response = await chrome.tabs.sendMessage(target.id, {
      type: "codeclip-deliver",
      payload,
    });
    if (!response?.ok) {
      return { ok: false, reason: response?.reason || "CodeClip did not accept the capture." };
    }
    await chrome.storage.session.remove(PENDING_KEY);
    await chrome.tabs.update(target.id, { active: true });
    return { ok: true };
  } catch {
    return {
      ok: false,
      reason: "CodeClip is open, but the page was not ready. Reload it and try again.",
    };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return undefined;
  if (message?.type === "codeclip-save-pending") {
    const record = pendingRecord(message.payload);
    if (!record) {
      sendResponse({ ok: false, reason: "That capture is empty or too large." });
      return undefined;
    }
    chrome.storage.session.set({ [PENDING_KEY]: record }).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false, reason: "The capture could not be held for transfer." }),
    );
    return true;
  }
  if (message?.type === "codeclip-deliver") {
    deliver().then(sendResponse);
    return true;
  }
  if (message?.type === "codeclip-cancel") {
    chrome.storage.session.remove(PENDING_KEY).then(() => sendResponse({ ok: true }));
    return true;
  }
  return undefined;
});

ensurePagesScript().catch(() => {});
