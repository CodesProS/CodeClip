import {
  PENDING_KEY,
  chooseTransferTarget,
  classifyPending,
  handshakePhase,
  originsForDiscovery,
  pagesPermissionPatterns,
  pendingRecord,
  refreshPending,
  shouldDiscardPending,
  transferFailure,
} from "./protocol.js";

const BLOCKED_PHASES = new Set(["logged-out", "no-project", "document-loading", "tab-missing"]);

async function storedSettings() {
  const stored = await chrome.storage.local.get(["origins", "paths", "lastDestination", "codeclipUrl"]);
  return {
    origins: Array.isArray(stored.origins) ? stored.origins : [],
    paths: Array.isArray(stored.paths) ? stored.paths : [],
    lastUrl: stored.lastDestination || stored.codeclipUrl || "",
  };
}

async function ensurePagesScript() {
  const granted = [];
  for (const origin of pagesPermissionPatterns()) {
    if (await chrome.permissions.contains({ origins: [origin] })) granted.push(origin);
  }
  if (!granted.length) return;
  const existing = await chrome.scripting.getRegisteredContentScripts();
  const current = existing.find((script) => script.id === "codeclip-pages");
  const same =
    current &&
    granted.length === (current.matches || []).length &&
    granted.every((origin) => current.matches.includes(origin));
  if (same) return;
  if (current) await chrome.scripting.unregisterContentScripts({ ids: ["codeclip-pages"] });
  await chrome.scripting.registerContentScripts([
    {
      id: "codeclip-pages",
      matches: granted,
      js: ["content.js"],
      runAt: "document_idle",
    },
  ]);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendToTab(tabId, message) {
  let injected = false;
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (error) {
      lastError = error?.message || String(error);
      const decision = transferFailure(lastError, injected);
      if (decision.action !== "inject") {
        return { ok: false, phase: "content-script-missing", reason: decision.reason, chromeError: lastError };
      }
      try {
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ["content.js"],
        });
      } catch (injectError) {
        const injectMessage = injectError?.message || String(injectError);
        return {
          ok: false,
          phase: "content-script-missing",
          reason: `The capture helper could not start in that tab (${injectMessage}).`,
          chromeError: injectMessage,
        };
      }
      injected = true;
      await delay(200);
    }
  }
  return {
    ok: false,
    phase: "content-script-missing",
    reason: `CodeClip is open, but the page was not ready (${lastError}). Reload the extension at chrome://extensions, then refresh the CodeClip tab.`,
    chromeError: lastError,
  };
}

async function probeTab(tab) {
  if (tab.status && tab.status !== "complete") {
    const state = handshakePhase({ tab, contentScript: false, ping: null });
    return { ...tab, ready: false, phase: state.phase, reason: state.reason };
  }
  const ping = await sendToTab(tab.id, { type: "codeclip-ping" });
  if (!ping || ping.phase === "content-script-missing" || ping.chromeError) {
    const state = handshakePhase({ tab, contentScript: false, ping: null });
    return {
      ...tab,
      ready: false,
      phase: ping?.phase || state.phase,
      reason: ping?.reason || state.reason,
    };
  }
  const state = handshakePhase({ tab, contentScript: true, ping });
  return { ...tab, ready: state.ready, phase: state.phase, reason: state.reason };
}

async function candidateTabs(selectedUrl) {
  await ensurePagesScript().catch(() => {});
  const settings = await storedSettings();
  const open = await chrome.tabs.query({});
  const origins = originsForDiscovery(settings.origins, open);
  const interesting = open.filter((tab) => {
    if (!Number.isInteger(tab?.id) || !tab.url) return false;
    let parsed;
    try {
      parsed = new URL(tab.url);
    } catch {
      return false;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (selectedUrl) {
      try {
        return parsed.origin === new URL(selectedUrl).origin;
      } catch {
        return false;
      }
    }
    return origins.includes(parsed.origin);
  });
  const rank = (url) => {
    if (url?.includes(":8787") && url.includes("/CodeClip")) return 0;
    if (url?.includes("/CodeClip")) return 1;
    return 2;
  };
  const limited = interesting.sort((left, right) => rank(left.url) - rank(right.url)).slice(0, 8);
  const probed = await Promise.all(limited.map((tab) => probeTab(tab)));
  return { settings, origins, probed };
}

async function discover(selectedUrl = "") {
  const { settings, origins, probed } = await candidateTabs(selectedUrl);
  const target = chooseTransferTarget(probed, {
    allowedOrigins: origins,
    extraPaths: settings.paths,
    selectedUrl,
    lastUrl: selectedUrl ? "" : settings.lastUrl,
  });
  return {
    ok: Boolean(target.tab),
    status: target.status,
    url: target.tab ? target.tab.url : "",
    reason: target.reason || "",
    phase: target.tab?.phase || target.status,
  };
}

async function deliverCapture(payload, target) {
  const response = await sendToTab(target.id, { type: "codeclip-deliver", payload });
  if (response?.ok === true && response.phase === "accepted") {
    return { ok: true, phase: "accepted" };
  }
  return {
    ok: false,
    phase: response?.phase || "rejected",
    reason: response?.reason || "CodeClip did not confirm the capture.",
  };
}

let delivering = null;

async function deliver(request = {}) {
  if (delivering) return delivering;
  delivering = deliverOnce(request).finally(() => {
    delivering = null;
  });
  return delivering;
}

async function deliverOnce(request) {
  const stored = await chrome.storage.session.get(PENDING_KEY);
  const record = stored[PENDING_KEY];
  const found = classifyPending(record);
  if (found.state === "expired") {
    await chrome.storage.session.remove(PENDING_KEY);
    return { ok: false, code: "expired", reason: "The capture expired. Capture the page again." };
  }
  if (found.state !== "ready") {
    return {
      ok: false,
      code: found.state,
      reason: "The preview is still here, but the capture was not stored. Send it again.",
    };
  }
  const selectedUrl = typeof request.selectedUrl === "string" ? request.selectedUrl : "";
  const { settings, origins, probed } = await candidateTabs(selectedUrl);
  const target = chooseTransferTarget(probed, {
    allowedOrigins: origins,
    extraPaths: settings.paths,
    selectedUrl,
    lastUrl: selectedUrl ? "" : settings.lastUrl,
  });
  if (!target.tab) {
    return { ok: false, code: target.status, phase: target.status, reason: target.reason };
  }
  if (target.tab.phase && BLOCKED_PHASES.has(target.tab.phase)) {
    return { ok: false, code: target.tab.phase, phase: target.tab.phase, reason: target.tab.reason };
  }
  const result = await deliverCapture(found.payload, target.tab);
  if (!result.ok) return { ...result, code: result.phase || "rejected" };
  await chrome.storage.session.remove(PENDING_KEY);
  await chrome.storage.local.set({ lastDestination: target.tab.url });
  await chrome.tabs.update(target.tab.id, { active: true }).catch(() => {});
  if (Number.isInteger(target.tab.windowId)) {
    await chrome.windows.update(target.tab.windowId, { focused: true }).catch(() => {});
  }
  return { ok: true, phase: "accepted", url: target.tab.url };
}

function onRuntimeMessage(message, sender, sendResponse) {
  if (sender.id !== chrome.runtime.id) return undefined;
  if (message?.type === "codeclip-save-pending") {
    chrome.storage.session.get(PENDING_KEY).then(async (stored) => {
      const refreshed = refreshPending(stored?.[PENDING_KEY], message.payload);
      const record = refreshed || pendingRecord(message.payload);
      if (!record || classifyPending(record).state !== "ready") {
        sendResponse({ ok: false, reason: "That capture is empty or too large." });
        return;
      }
      try {
        await chrome.storage.session.set({ [PENDING_KEY]: record });
        sendResponse({ ok: true, expiresAt: record.expiresAt });
      } catch {
        sendResponse({ ok: false, reason: "The capture could not be held for transfer." });
      }
    }, () => sendResponse({ ok: false, reason: "The capture could not be held for transfer." }));
    return true;
  }
  if (message?.type === "codeclip-deliver") {
    deliver(message).then(sendResponse);
    return true;
  }
  if (message?.type === "codeclip-discover") {
    discover(message.selectedUrl || "").then(sendResponse);
    return true;
  }
  if (message?.type === "codeclip-cancel") {
    chrome.storage.session.remove(PENDING_KEY).then(() => sendResponse({ ok: true }));
    return true;
  }
  return undefined;
}

if (!globalThis.__codeclipBackgroundReady) {
  globalThis.__codeclipBackgroundReady = true;
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
}

ensurePagesScript().catch(() => {});
chrome.storage.session.get(PENDING_KEY).then((stored) => {
  const record = stored?.[PENDING_KEY];
  if (shouldDiscardPending(classifyPending(record).state)) {
    chrome.storage.session.remove(PENDING_KEY);
  }
}).catch(() => {});
