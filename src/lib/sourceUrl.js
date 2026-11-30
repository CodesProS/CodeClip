const SENSITIVE = /token|key|auth|password|secret|session|sig|credential|code/i;

export function sanitizePageUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (SENSITIVE.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    return "";
  }
}

function videoId(value) {
  try {
    const url = new URL(String(value || ""));
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!["youtube.com", "m.youtube.com", "youtu.be"].includes(host)) return "";
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1)
        : url.searchParams.get("v") ||
          url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    return /^[\w-]{11}$/.test(id || "") ? id : "";
  } catch {
    return "";
  }
}

export function filenameHintForCapture(reference) {
  const value = typeof reference === "string" ? reference.trim() : "";
  if (!value || /^https?:\/\//i.test(value)) return "";
  return value.slice(0, 120);
}

export function describeCaptureSource({ pageUrl = "", currentTime = null, isYouTube = false } = {}) {
  const id = videoId(pageUrl);
  const seconds =
    Number.isFinite(currentTime) && currentTime >= 0 ? Math.floor(currentTime) : null;
  if (isYouTube && id) {
    return {
      sourceType: "youtube",
      reference:
        seconds === null
          ? `https://www.youtube.com/watch?v=${id}`
          : `https://www.youtube.com/watch?v=${id}&t=${seconds}s`,
    };
  }
  return { sourceType: "image", reference: sanitizePageUrl(pageUrl) };
}
