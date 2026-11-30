const SENSITIVE = /token|key|auth|password|secret|session|sig|credential|code/i;

export function normalizePath(pathname) {
  let path = String(pathname || "/");
  try {
    path = new URL(path, "http://local").pathname;
  } catch {
    path = "/";
  }
  if (path.length > 1) path = path.replace(/\/+$/, "");
  path = path.replace(/\/index\.html$/, "");
  return path || "/";
}

export function isApprovedPage(url, allowedOrigins, extraPaths = []) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!allowedOrigins.includes(parsed.origin)) return false;
  const path = normalizePath(parsed.pathname);
  if (path === "/" || path === "/CodeClip") return true;
  return extraPaths.some((item) => normalizePath(item) === path);
}

export function approvedTargets(tabs, allowedOrigins, extraPaths = []) {
  return (tabs || []).filter(
    (tab) =>
      tab &&
      Number.isInteger(tab.id) &&
      isApprovedPage(tab.url || "", allowedOrigins, extraPaths),
  );
}

export function isCapturablePage(url) {
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return false;
    const blocked = ["chrome.google.com"];
    return !blocked.includes(parsed.hostname);
  } catch {
    return false;
  }
}

export function sanitizePageUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return "";
  }
}

export function captureMessage(payload) {
  if (!payload?.image || typeof payload.image !== "string") return null;
  if (payload.image.length > 12_000_000) return null;
  if (!["image/png", "image/jpeg", "image/webp"].includes(payload.mimeType)) return null;
  return {
    type: "codeclip-deliver",
    payload: {
      id: typeof payload.id === "string" ? payload.id.slice(0, 80) : "",
      image: payload.image,
      mimeType: payload.mimeType,
      filename: String(payload.filename || "capture.png").slice(0, 120),
      pageUrl: sanitizePageUrl(payload.pageUrl || ""),
      sourceType: payload.sourceType === "youtube" ? "youtube" : "image",
      currentTime: Number.isFinite(payload.currentTime) ? payload.currentTime : null,
    },
  };
}

export const PENDING_KEY = "codeclip-pending-capture";
export const PENDING_TTL_MS = 10 * 60 * 1000;
export const LOCAL_PRODUCTION_ORIGINS = Object.freeze([
  "http://127.0.0.1:8787",
  "http://localhost:8787",
]);
export const DEV_ORIGINS = Object.freeze([
  "http://127.0.0.1:5173",
  "http://localhost:5173",
]);
export const DEFAULT_DESTINATION = "http://127.0.0.1:8787/CodeClip/";
export const PUBLIC_PAGE_ORIGINS = Object.freeze([
  "https://nihalcode.github.io",
  "https://codespros.github.io",
]);

export function pagesPermissionPatterns() {
  return PUBLIC_PAGE_ORIGINS.map((origin) => `${origin}/*`);
}

export function isPublicCodeClipUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return (
      url.protocol === "https:" &&
      PUBLIC_PAGE_ORIGINS.includes(url.origin) &&
      normalizePath(url.pathname) === "/CodeClip"
    );
  } catch {
    return false;
  }
}

export function destinationUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    const path = normalizePath(url.pathname);
    return `${url.origin}${path === "/" ? "/" : `${path}/`}`;
  } catch {
    return "";
  }
}

export function sameDestination(left, right) {
  const a = destinationUrl(left);
  const b = destinationUrl(right);
  return Boolean(a) && a === b;
}

export function isLegacyDevDefault(value) {
  const destination = destinationUrl(value);
  return destination === "http://127.0.0.1:5173/" || destination === "http://localhost:5173/";
}

export function isLocalProductionPage(url) {
  try {
    const parsed = new URL(url);
    return (
      LOCAL_PRODUCTION_ORIGINS.includes(parsed.origin) &&
      normalizePath(parsed.pathname) === "/CodeClip"
    );
  } catch {
    return false;
  }
}

function pathAllowed(pathname, extraPaths) {
  const path = normalizePath(pathname);
  if (path === "/CodeClip") return true;
  return extraPaths.some((item) => normalizePath(item) === path);
}

export function isTransferCandidate(url, allowedOrigins, extraPaths = []) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!allowedOrigins.includes(parsed.origin)) return false;
  if (LOCAL_PRODUCTION_ORIGINS.includes(parsed.origin)) return isLocalProductionPage(url);
  if (DEV_ORIGINS.includes(parsed.origin)) {
    const path = normalizePath(parsed.pathname);
    return path === "/" || path === "/CodeClip";
  }
  return pathAllowed(parsed.pathname, extraPaths);
}

function matchesSelected(tab, selectedUrl) {
  if (!tab || !Number.isInteger(tab.id) || !sameDestination(tab.url, selectedUrl)) return false;
  try {
    const parsed = new URL(tab.url);
    if (LOCAL_PRODUCTION_ORIGINS.includes(parsed.origin)) return isLocalProductionPage(tab.url);
    return isApprovedPage(tab.url, [parsed.origin], [parsed.pathname]);
  } catch {
    return false;
  }
}

function uniqueActive(tabs) {
  const active = tabs.filter((tab) => tab.active);
  return active.length === 1 ? active[0] : null;
}

function choice(status, tab) {
  return { status, tab, tabs: tab ? [tab] : [], reason: "" };
}

function ambiguous(tabs, reason) {
  const active = uniqueActive(tabs);
  if (active) return choice("selected", active);
  return { status: "ambiguous", tab: null, tabs, reason };
}

export function chooseTransferTarget(tabs, options = {}) {
  const allowedOrigins = options.allowedOrigins || [];
  const extraPaths = options.extraPaths || [];
  const selectedUrl = options.selectedUrl || "";
  const selectedId = Number.isInteger(options.selectedId) ? options.selectedId : null;
  const lastUrl = options.lastUrl && !isLegacyDevDefault(options.lastUrl) ? options.lastUrl : "";
  const list = Array.isArray(tabs) ? tabs : [];
  const pool = list.filter(
    (tab) => tab && Number.isInteger(tab.id) && isTransferCandidate(tab.url || "", allowedOrigins, extraPaths),
  );

  if (selectedUrl || selectedId !== null) {
    const matched = list.filter((tab) => {
      if (selectedId !== null && selectedUrl) {
        return tab?.id === selectedId && matchesSelected(tab, selectedUrl);
      }
      if (selectedId !== null) return tab?.id === selectedId && isTransferCandidate(tab.url || "", allowedOrigins, extraPaths);
      return matchesSelected(tab, selectedUrl);
    });
    const ready = matched.filter((tab) => tab.ready === true);
    if (ready.length === 1) return choice("selected", ready[0]);
    if (ready.length > 1) {
      return ambiguous(ready, "Several open CodeClip tabs match that address. Activate the one you want, then send again.");
    }
    if (matched.length === 1) {
      return {
        status: "selected-not-ready",
        tab: matched[0],
        tabs: matched,
        reason: matched[0].reason || "That CodeClip tab is not ready for a capture yet.",
      };
    }
    if (matched.length > 1) {
      return ambiguous(matched, "Several open CodeClip tabs match that address. Activate the one you want, then send again.");
    }
    return {
      status: "manual",
      tab: null,
      tabs: [],
      reason: "That CodeClip address is not open. Open it, then send again.",
    };
  }

  // A remembered public site stays selected even when a local tab is also open.
  if (lastUrl && isPublicCodeClipUrl(lastUrl)) {
    const last = pool.filter((tab) => sameDestination(tab.url, lastUrl));
    const lastReady = last.filter((tab) => tab.ready === true);
    if (lastReady.length === 1) return choice("last", lastReady[0]);
    if (lastReady.length > 1) {
      return ambiguous(lastReady, "Several tabs match the last CodeClip address. Activate the one you want.");
    }
    if (last.length === 1) return choice("last", last[0]);
  }

  const ready = pool.filter((tab) => tab.ready === true);
  const localReady = ready.filter((tab) => isLocalProductionPage(tab.url));
  if (localReady.length === 1) return choice("local-production", localReady[0]);
  if (localReady.length > 1) {
    return ambiguous(localReady, "Several local CodeClip tabs are ready. Activate the one that should receive the capture.");
  }
  if (ready.length > 1) {
    return ambiguous(ready, "Several CodeClip tabs are ready. Enter the address of the one that should receive the capture.");
  }
  if (ready.length === 1) return choice("ready", ready[0]);

  if (lastUrl) {
    const last = pool.filter((tab) => sameDestination(tab.url, lastUrl));
    if (last.length === 1) return choice("last", last[0]);
    if (last.length > 1) {
      return ambiguous(last, "Several tabs match the last CodeClip address. Activate the one you want.");
    }
  }

  const localOpen = pool.filter((tab) => isLocalProductionPage(tab.url));
  if (localOpen.length === 1) return choice("local-production", localOpen[0]);
  if (localOpen.length > 1) {
    return ambiguous(localOpen, "Several local CodeClip tabs are open. Activate the one that should receive the capture.");
  }
  return {
    status: "manual",
    tab: null,
    tabs: [],
    reason: "Open CodeClip and a project first, then send the capture again.",
  };
}

export function originsForDiscovery(storedOrigins, tabs) {
  const origins = new Set([
    ...LOCAL_PRODUCTION_ORIGINS,
    ...DEV_ORIGINS,
    ...PUBLIC_PAGE_ORIGINS,
  ]);
  for (const origin of storedOrigins || []) {
    if (typeof origin === "string" && origin) origins.add(origin);
  }
  for (const tab of tabs || []) {
    try {
      const url = new URL(tab.url || "");
      const pages =
        url.protocol === "https:" &&
        (url.hostname === "github.io" || url.hostname.endsWith(".github.io"));
      if (pages && normalizePath(url.pathname) === "/CodeClip") origins.add(url.origin);
    } catch {
      /* skip unreadable tab urls */
    }
  }
  return [...origins];
}

export function handshakePhase({ tab = null, contentScript = false, ping = null } = {}) {
  if (!tab) {
    return {
      phase: "tab-missing",
      ready: false,
      reason: "Open CodeClip and a project first, then send the capture again.",
    };
  }
  if (tab.status && tab.status !== "complete") {
    return {
      phase: "document-loading",
      ready: false,
      reason: "The CodeClip tab is still loading. Wait until the page finishes, then send again.",
    };
  }
  if (!contentScript) {
    return {
      phase: "content-script-missing",
      ready: false,
      reason: "CodeClip is open, but the capture helper is not running in that tab yet.",
    };
  }
  if (!ping) {
    return {
      phase: "react-missing",
      ready: false,
      reason: "CodeClip is open, but the app has not finished loading. Reload the tab and try again.",
    };
  }
  const phase = ping.phase || (ping.ready ? "ready" : "no-project");
  if (phase === "logged-out") {
    return { phase, ready: false, reason: ping.reason || "Log in to CodeClip, then send again." };
  }
  if (phase === "no-project" || ping.ready === false) {
    return {
      phase: phase === "ready" ? "no-project" : phase,
      ready: false,
      reason: ping.reason || "Open a project before importing a capture.",
    };
  }
  if (phase === "ready" || phase === "accepted" || ping.ready === true) {
    return { phase: "ready", ready: true, reason: "" };
  }
  return {
    phase: "react-missing",
    ready: false,
    reason: "CodeClip is open, but the app has not finished loading. Reload the tab and try again.",
  };
}

export function missingContentScriptError(message) {
  return /Receiving end does not exist|Could not establish connection|message port closed before a response/i.test(
    String(message || ""),
  );
}

export function transferFailure(message, injected) {
  const text = String(message || "");
  if (missingContentScriptError(text) && !injected) {
    return { action: "inject", reason: "The capture helper is not running in that tab yet." };
  }
  if (missingContentScriptError(text)) {
    return {
      action: "stop",
      reason: `CodeClip is open, but the page was not ready (${text}). Reload the extension at chrome://extensions, then refresh the CodeClip tab.`,
    };
  }
  return { action: "stop", reason: text || "CodeClip did not accept the capture." };
}

function captureId(payload) {
  if (typeof payload?.id === "string" && payload.id) return payload.id.slice(0, 80);
  return globalThis.crypto?.randomUUID?.() || "";
}

export function pendingRecord(payload, now = Date.now()) {
  const message = captureMessage({ ...payload, id: captureId(payload) });
  if (!message) return null;
  return { ...message.payload, expiresAt: now + PENDING_TTL_MS };
}

export function classifyPending(record, now = Date.now()) {
  if (!record || typeof record !== "object") return { state: "missing" };
  if (typeof record.expiresAt !== "number" || !Number.isFinite(record.expiresAt)) {
    return { state: "invalid" };
  }
  if (record.expiresAt < now) return { state: "expired" };
  const payload = captureMessage(record)?.payload || null;
  if (!payload) return { state: "invalid" };
  return { state: "ready", payload, expiresAt: record.expiresAt };
}

export function readPending(record, now = Date.now()) {
  const found = classifyPending(record, now);
  return found.state === "ready" ? found.payload : null;
}

export function shouldDiscardPending(state) {
  return state === "expired";
}

export function refreshPending(record, payload, now = Date.now()) {
  const current = classifyPending(record, now);
  if (current.state === "expired") return null;
  const next = pendingRecord({ ...payload, id: record?.id || payload?.id }, now);
  if (!next) return null;
  if (current.state === "ready") next.expiresAt = record.expiresAt;
  return next;
}
