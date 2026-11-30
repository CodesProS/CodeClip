const COMPANION_KEY = "codeclip.companion.v1";
let pairingToken = "";

export function setPairingToken(value) {
  pairingToken = String(value || "").trim();
}

export function clearInferenceSession() {
  pairingToken = "";
}

export function defaultApiBase() {
  if (import.meta.env?.DEV) return "";
  if (typeof location !== "undefined") {
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1") return "";
  }
  return "http://127.0.0.1:8787";
}

export function loadCompanionBase(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage?.getItem(COMPANION_KEY) || "null");
    if (typeof saved?.apiBase === "string") return saved.apiBase;
  } catch {
    // Ignore unreadable companion settings and use the default.
  }
  return defaultApiBase();
}

export function validateCompanionBase(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Use a loopback address such as http://127.0.0.1:8787.");
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "http:" || !loopback || url.username || url.pathname !== "/") {
    throw new Error("The companion address must be http://127.0.0.1 or http://localhost.");
  }
  return url.origin;
}

export function saveCompanionBase(apiBase, storage = globalThis.localStorage) {
  const safe = validateCompanionBase(apiBase);
  storage?.setItem(COMPANION_KEY, JSON.stringify({ apiBase: safe }));
  return safe;
}

export async function apiRequest(base, path, { method = "GET", body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (base && pairingToken) headers["X-CodeClip-Pairing"] = pairingToken;
  let response;
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const failed = new Error(
      "The local companion is not reachable. Start it with npm run server, or transcribe manually.",
    );
    failed.code = "ollama_unavailable";
    throw failed;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failed = new Error(
      payload.message || "The companion could not complete that request.",
    );
    failed.code = payload.error || "server_error";
    throw failed;
  }
  return payload;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || "");
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("The screenshot could not be read."));
    reader.readAsDataURL(file);
  });
}

export function connectionLabel(health) {
  if (health?.localInferenceAvailable) return "Local inference connected";
  if (health?.cloudFallbackConfigured) return "Cloud fallback available";
  if (health) return "Manual mode";
  return "Companion unavailable";
}
