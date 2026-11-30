import { describeCaptureSource } from "./sourceUrl.js";

const MAX_IMAGE_CHARS = 12_000_000;

export function acceptDelivery(payload) {
  if (!payload || typeof payload !== "object") return null;
  const image = typeof payload.image === "string" ? payload.image : "";
  const mimeType = payload.mimeType;
  if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) return null;
  if (!image || image.length > MAX_IMAGE_CHARS) return null;
  const source = describeCaptureSource({
    pageUrl: payload.pageUrl,
    currentTime: payload.currentTime,
    isYouTube: payload.sourceType === "youtube",
  });
  return {
    id: typeof payload.id === "string" ? payload.id.slice(0, 80) : "",
    image,
    mimeType,
    filename: typeof payload.filename === "string" ? payload.filename.slice(0, 120) : "capture.png",
    sourceType: source.sourceType,
    reference: source.reference,
  };
}

export function installExtensionBridge({ getStatus, onCapture }) {
  function onMessage(event) {
    if (event.origin !== window.location.origin || event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "codeclip-extension") return;
    if (data.type === "ping") {
      const status = getStatus() || {
        ready: false,
        phase: "react-missing",
        reason: "Open a project first.",
      };
      window.postMessage(
        {
          source: "codeclip-page",
          type: "ready",
          requestId: data.requestId,
          ready: Boolean(status.ready),
          phase: status.phase || (status.ready ? "ready" : "no-project"),
          reason: status.reason || "",
        },
        window.location.origin,
      );
      return;
    }
    if (data.type !== "deliver") return;
    const delivery = acceptDelivery(data.payload);
    if (!delivery) {
      window.postMessage(
        {
          source: "codeclip-page",
          type: "rejected",
          requestId: data.requestId,
          reason: "CodeClip could not accept that capture.",
        },
        window.location.origin,
      );
      return;
    }
    const status = getStatus() || { ready: false, phase: "no-project" };
    if (!status.ready) {
      window.postMessage(
        {
          source: "codeclip-page",
          type: "rejected",
          requestId: data.requestId,
          phase: status.phase || "no-project",
          reason: status.reason || "Open a project before importing.",
        },
        window.location.origin,
      );
      return;
    }
    try {
      onCapture(delivery);
    } catch {
      window.postMessage(
        {
          source: "codeclip-page",
          type: "rejected",
          requestId: data.requestId,
          phase: "rejected",
          reason: "CodeClip could not accept that capture.",
        },
        window.location.origin,
      );
      return;
    }
    window.postMessage(
      { source: "codeclip-page", type: "accepted", phase: "accepted", requestId: data.requestId },
      window.location.origin,
    );
  }
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}
