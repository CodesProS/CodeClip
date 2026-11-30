import {
  PENDING_KEY,
  chooseTransferTarget,
  classifyPending,
  destinationUrl,
  handshakePhase,
  isLocalProductionPage,
  isOfficialCodeClipUrl,
  isPublicCodeClipUrl,
  migrateDestination,
  originsForDiscovery,
  pagesPermissionPatterns,
  pendingRecord,
  refreshPending,
  shouldDiscardPending,
  transferFailure,
} from "./protocol.js";

const BLOCKED_PHASES = new Set(["logged-out", "no-project", "document-loading", "tab-missing"]);
const ATTACH_PATTERNS = [
  "https://codespros.github.io/CodeClip/*",
  "https://nihalcode.github.io/CodeClip/*",
  "http://127.0.0.1:8787/CodeClip/*",
  "http://localhost:8787/CodeClip/*",
  "http://127.0.0.1:5173/*",
  "http://localhost:5173/*",
];

async function storedSettings() {
  const stored = await chrome.storage.local.get([
    "origins",
    "paths",
    "lastDestination",
    "codeclipUrl",
    "destinationChoice",
  ]);
  const migrated = migrateDestination(stored);
  if (migrated.migrated) {
    await chrome.storage.local.set({
      codeclipUrl: migrated.url,
      lastDestination: migrated.url,
      destinationChoice: migrated.choice,
    });
  }
  return {
    origins: Array.isArray(stored.origins) ? stored.origins : [],
    paths: Array.isArray(stored.paths) ? stored.paths : [],
    lastUrl: migrated.url,
    destinationChoice: migrated.choice,
  };
}

function hostPatternFor(url) {
  const parsed = new URL(url);
  if (parsed.origin === "https://codespros.github.io" || parsed.origin === "https://nihalcode.github.io") {
    return `${parsed.origin}/CodeClip/*`;
  }
  return `${parsed.origin}/*`;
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

function permissionDenied(message) {
  return /cannot access contents|manifest must request permission|permission to access|host permission/i.test(
    String(message || ""),
  );
}

async function injectContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"],
      injectImmediately: true,
    });
    return { ok: true };
  } catch (error) {
    const injectMessage = error?.message || String(error);
    if (permissionDenied(injectMessage)) {
      return {
        ok: false,
        reason: "CodeClip needs permission for that site. Allow it, then send the same capture again.",
        chromeError: "missing host permission",
      };
    }
    return {
      ok: false,
      reason: `The capture helper could not start in that tab (${injectMessage}). The capture is still here.`,
      chromeError: injectMessage,
    };
  }
}

async function sendToTab(tabId, message) {
  let lastError = "";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (error) {
      lastError = error?.message || String(error);
      const decision = transferFailure(lastError);
      if (decision.action !== "inject") {
        return { ok: false, phase: "content-script-missing", reason: decision.reason, chromeError: lastError };
      }
      const injected = await injectContentScript(tabId);
      if (!injected.ok) {
        return {
          ok: false,
          phase: injected.chromeError === "missing host permission" ? "permission-missing" : "content-script-missing",
          reason: injected.reason,
          chromeError: injected.chromeError,
        };
      }
      await delay(200 * (attempt + 1));
    }
  }
  return {
    ok: false,
    phase: "content-script-missing",
    reason: `The capture helper did not answer (${lastError}). The capture is still here. Refresh the CodeClip tab, then send again.`,
    chromeError: lastError,
  };
}

async function probeTab(tab) {
  if (tab.status && tab.status !== "complete") {
    const state = handshakePhase({ tab, contentScript: false, ping: null });
    return { ...tab, ready: false, phase: state.phase, reason: state.reason };
  }
  let ping = await sendToTab(tab.id, { type: "codeclip-ping" });
  for (let attempt = 0; attempt < 2 && ping?.phase === "react-missing"; attempt += 1) {
    await delay(400);
    ping = await sendToTab(tab.id, { type: "codeclip-ping" });
  }
  if (!ping || ping.phase === "content-script-missing" || ping.phase === "permission-missing") {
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

async function codeClipTabPatterns() {
  const patterns = [...ATTACH_PATTERNS];
  for (const origin of pagesPermissionPatterns()) {
    if (await chrome.permissions.contains({ origins: [origin] })) patterns.push(origin);
  }
  return patterns;
}

async function candidateTabs(selectedUrl) {
  await ensurePagesScript().catch(() => {});
  const settings = await storedSettings();
  const open = await chrome.tabs.query({ url: await codeClipTabPatterns() });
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
    if (isOfficialCodeClipUrl(url)) return 0;
    if (isPublicCodeClipUrl(url)) return 1;
    if (url?.includes("/CodeClip")) return 2;
    return 3;
  };
  const limited = interesting.sort((left, right) => rank(left.url) - rank(right.url)).slice(0, 8);
  const probed = await Promise.all(limited.map((tab) => probeTab(tab)));
  return { settings, origins, probed };
}

async function discover(selectedUrl = "") {
  await startupAttach;
  const { settings, origins, probed } = await candidateTabs(selectedUrl);
  const target = chooseTransferTarget(probed, {
    allowedOrigins: origins,
    extraPaths: settings.paths,
    selectedUrl,
    lastUrl: selectedUrl ? "" : settings.lastUrl,
    destinationChoice: selectedUrl ? "" : settings.destinationChoice,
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
  await startupAttach;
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
    destinationChoice: selectedUrl ? "" : settings.destinationChoice,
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
  const destinationChoice = isOfficialCodeClipUrl(target.tab.url)
    ? "official"
    : isPublicCodeClipUrl(target.tab.url)
      ? "public"
      : isLocalProductionPage(target.tab.url)
        ? "local"
        : "custom";
  await chrome.storage.local.set({
    lastDestination: target.tab.url,
    codeclipUrl: destinationUrl(target.tab.url),
    destinationChoice,
  });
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

async function attachOpenCodeClipTabs() {
  const tabs = await chrome.tabs.query({ url: ATTACH_PATTERNS });
  await Promise.all(tabs.map(async (tab) => {
    if (!Number.isInteger(tab.id) || !tab.url) return;
    let pattern = "";
    try {
      pattern = hostPatternFor(tab.url);
    } catch {
      return;
    }
    if (!(await chrome.permissions.contains({ origins: [pattern] }))) return;
    await injectContentScript(tab.id);
  }));
}

function shouldAttachUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.origin === "https://codespros.github.io" || parsed.origin === "https://nihalcode.github.io") {
      return parsed.pathname.startsWith("/CodeClip");
    }
    const loopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (!loopback) return false;
    return parsed.port === "5173" || parsed.pathname.startsWith("/CodeClip");
  } catch {
    return false;
  }
}

const CAPTURE_GRANT_KEY = "codeclip-capture-grant";

function openCapturePanel(tab) {
  if (tab && Number.isInteger(tab.id)) {
    chrome.storage.session.set({
      [CAPTURE_GRANT_KEY]: {
        tabId: tab.id,
        windowId: tab.windowId,
        at: Date.now(),
      },
    }).catch(() => {});
  }
  const windowId = tab && Number.isInteger(tab.windowId) ? tab.windowId : undefined;
  chrome.sidePanel.open(windowId === undefined ? {} : { windowId }).catch(() => {});
}

if (!globalThis.__codeclipBackgroundReady) {
  globalThis.__codeclipBackgroundReady = true;
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  chrome.runtime.onInstalled.addListener(() => {
    attachOpenCodeClipTabs().catch(() => {});
  });
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  chrome.action.onClicked.addListener(openCapturePanel);
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.status === "complete" && shouldAttachUrl(tab.url || "")) {
      injectContentScript(tabId).catch(() => {});
    }
  });
  chrome.permissions.onRemoved.addListener(() => {
    ensurePagesScript().catch(() => {});
  });
}

const startupAttach = attachOpenCodeClipTabs().catch(() => {});
ensurePagesScript().catch(() => {});
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
chrome.storage.session.get(PENDING_KEY).then((stored) => {
  const record = stored?.[PENDING_KEY];
  if (shouldDiscardPending(classifyPending(record).state)) {
    chrome.storage.session.remove(PENDING_KEY);
  }
}).catch(() => {});
