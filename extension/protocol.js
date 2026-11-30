const APPROVED_PATH = /^\/(?:CodeClip\/?)?$/;
const SENSITIVE = /token|key|auth|password|secret|session|sig|credential|code/i;

export function isApprovedPage(url, allowedOrigins) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!allowedOrigins.includes(parsed.origin)) return false;
  return APPROVED_PATH.test(parsed.pathname);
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
export const PENDING_TTL_MS = 2 * 60 * 1000;

export function pendingRecord(payload, now = Date.now()) {
  const message = captureMessage(payload);
  if (!message) return null;
  return { ...message.payload, expiresAt: now + PENDING_TTL_MS };
}

export function readPending(record, now = Date.now()) {
  if (!record || typeof record.expiresAt !== "number" || record.expiresAt < now) return null;
  return captureMessage(record)?.payload || null;
}
