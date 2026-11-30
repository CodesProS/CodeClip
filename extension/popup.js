import {
  DEFAULT_DESTINATION,
  PENDING_KEY,
  classifyPending,
  destinationUrl,
  isCapturablePage,
  isLocalProductionPage,
  isOfficialCodeClipUrl,
  isPublicCodeClipUrl,
  migrateDestination,
  pagesPermissionPatterns,
  sanitizePageUrl,
} from "./protocol.js";

const status = document.querySelector("#status");
const preview = document.querySelector("#preview");
const captureButton = document.querySelector("#capture");
const sendButton = document.querySelector("#send");
const cancelButton = document.querySelector("#cancel");
const originInput = document.querySelector("#origin");
const cropHint = document.querySelector("#crop-hint");
const versionLabel = document.querySelector("#version");
versionLabel.textContent = chrome.runtime.getManifest().version;

let source = null;
let drag = null;
let captureMeta = null;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.className = isError ? "hint error" : "hint";
}

function rememberAddress(value) {
  originInput.value = value;
  originInput.dataset.explicit = "";
}

function choiceForAddress(address) {
  if (isOfficialCodeClipUrl(address.href)) return "official";
  if (isPublicCodeClipUrl(address.href)) return "public";
  if (address.hostname === "127.0.0.1" || address.hostname === "localhost") return "local";
  return "custom";
}

async function loadOrigin() {
  const stored = await chrome.storage.local.get(["codeclipUrl", "lastDestination", "destinationChoice"]);
  const migrated = migrateDestination(stored);
  if (migrated.migrated) {
    await chrome.storage.local.set({
      codeclipUrl: migrated.url,
      lastDestination: migrated.url,
      destinationChoice: migrated.choice,
    });
  }
  rememberAddress(migrated.url || DEFAULT_DESTINATION);
  if (migrated.choice === "local" || migrated.choice === "custom" || migrated.choice === "public") {
    originInput.dataset.explicit = "1";
  }
}

async function restorePending() {
  const stored = await chrome.storage.session.get(PENDING_KEY);
  const raw = stored?.[PENDING_KEY];
  const found = classifyPending(raw);
  if (found.state === "expired") {
    setStatus("This capture expired. Capture the page again.", true);
    return;
  }
  if (found.state !== "ready") return;
  const payload = found.payload;
  const image = new Image();
  image.src = `data:${payload.mimeType};base64,${payload.image}`;
  await image.decode();
  draw(image);
  captureMeta = {
    pageUrl: raw.pageUrl || payload.pageUrl,
    sourceType: raw.sourceType || payload.sourceType,
    currentTime: raw.currentTime ?? payload.currentTime,
    originalImage: raw.originalImage || payload.image,
    createdAt: raw.createdAt,
    videoId: raw.videoId || "",
    crop: raw.crop || null,
    status: raw.status || "pending",
  };
  window.__codeclipCapture = captureMeta;
  const when = Number.isFinite(captureMeta.currentTime) ? ` at ${Math.floor(captureMeta.currentTime)}s` : "";
  setStatus(
    captureMeta.status === "failed"
      ? `The last capture is still here${when}, including its crop. Send it again.`
      : `The last capture is still here${when}. Send it again when CodeClip is ready.`,
  );
}

originInput.addEventListener("input", () => {
  originInput.dataset.explicit = "1";
});

originInput.addEventListener("change", async () => {
  originInput.dataset.explicit = "1";
  try {
    const address = new URL(originInput.value.trim());
    if (!["http:", "https:"].includes(address.protocol)) return;
    await chrome.storage.local.set({
      codeclipUrl: destinationUrl(address.href) || DEFAULT_DESTINATION,
      lastDestination: address.href,
      destinationChoice: choiceForAddress(address),
    });
  } catch {
    /* Keep the field as typed until it is a complete address. */
  }
});

function isCodeClipPage(url) {
  try {
    if (isPublicCodeClipUrl(url) || isLocalProductionPage(url)) return true;
    const parsed = new URL(url);
    if (!["127.0.0.1", "localhost"].includes(parsed.hostname) || parsed.port !== "5173") return false;
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return path === "/" || path === "/CodeClip";
  } catch {
    return false;
  }
}

async function persistCapture(image, meta, crop, replace) {
  const canvas = image instanceof HTMLCanvasElement ? image : cropImage(image, {
    x: 0, y: 0, width: image.width, height: image.height,
  });
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  if (blob.size > 7_500_000) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  }
  const encoded = await blobToBase64(blob);
  const saved = await chrome.runtime.sendMessage({
    type: "codeclip-save-pending",
    payload: {
      image: encoded,
      originalImage: meta.originalImage || encoded,
      mimeType: blob.type,
      filename: blob.type === "image/jpeg" ? "capture.jpg" : "capture.png",
      pageUrl: sanitizePageUrl(meta.pageUrl || ""),
      sourceType: meta.sourceType || "image",
      currentTime: meta.currentTime ?? null,
      videoId: meta.videoId || "",
      crop: crop || null,
      createdAt: meta.createdAt,
      status: meta.status || "pending",
      replace: Boolean(replace),
    },
  });
  return saved;
}

function previewLimit(image) {
  const available = Math.max(220, document.body.clientWidth - 28);
  return Math.max(1, Math.min(image.width, available));
}

function draw(image) {
  const maxWidth = previewLimit(image);
  const scale = Math.min(1, maxWidth / image.width);
  preview.width = Math.max(1, Math.round(image.width * scale));
  preview.height = Math.max(1, Math.round(image.height * scale));
  preview.getContext("2d").drawImage(image, 0, 0, preview.width, preview.height);
  preview.hidden = false;
  cropHint.hidden = false;
  source = image;
  sendButton.disabled = false;
}

function cropImage(image, rectangle) {
  const width = Math.max(1, Math.round(rectangle.width));
  const height = Math.max(1, Math.round(rectangle.height));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d").drawImage(
    image,
    rectangle.x,
    rectangle.y,
    rectangle.width,
    rectangle.height,
    0,
    0,
    width,
    height,
  );
  return canvas;
}

function videoCrop(image, info) {
  if (!info?.rect || !info.viewport?.w || !info.viewport?.h) return null;
  const scaleX = image.width / info.viewport.w;
  const scaleY = image.height / info.viewport.h;
  const left = Math.max(0, info.rect.x);
  const top = Math.max(0, info.rect.y);
  const right = Math.min(info.viewport.w, info.rect.x + info.rect.width);
  const bottom = Math.min(info.viewport.h, info.rect.y + info.rect.height);
  if (right - left < 40 || bottom - top < 40) return null;
  return cropImage(image, {
    x: left * scaleX,
    y: top * scaleY,
    width: (right - left) * scaleX,
    height: (bottom - top) * scaleY,
  });
}

async function pageInfo(tabId) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const video = document.querySelector("video");
        const host = location.hostname.replace(/^www\./, "");
        const youTube = host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be";
        const rect = video?.getBoundingClientRect();
        return {
          pageUrl: location.href,
          isYouTube: youTube,
          currentTime: video && Number.isFinite(video.currentTime) ? video.currentTime : null,
          viewport: { w: window.innerWidth, h: window.innerHeight },
          rect: rect
            ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
            : null,
        };
      },
    });
    return result?.result || null;
  } catch {
    return null;
  }
}

captureButton.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !isCapturablePage(tab.url || "")) {
    setStatus("This page cannot be captured. Open a normal http or https tab. The screenshot you already have is still here.", true);
    if (source) sendButton.disabled = false;
    return;
  }
  if (isCodeClipPage(tab.url || "")) {
    setStatus("This tab is CodeClip, the destination. Switch back to the video or page you want to capture. The screenshot you already have is still here.", true);
    if (source) sendButton.disabled = false;
    return;
  }
  setStatus("Capturing the visible page…");
  try {
    const info = await pageInfo(tab.id);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    let crop = null;
    let shown = image;
    if (info?.isYouTube) {
      const video = videoCrop(image, info);
      if (video && info.rect && info.viewport?.w && info.viewport?.h) {
        const scaleX = image.width / info.viewport.w;
        const scaleY = image.height / info.viewport.h;
        crop = {
          x: Math.max(0, info.rect.x) * scaleX,
          y: Math.max(0, info.rect.y) * scaleY,
          width: Math.min(info.viewport.w, info.rect.width) * scaleX,
          height: Math.min(info.viewport.h, info.rect.height) * scaleY,
        };
        shown = video;
      }
    }
    const originalCanvas = cropImage(image, { x: 0, y: 0, width: image.width, height: image.height });
    const originalBlob = await new Promise((resolve) => originalCanvas.toBlob(resolve, "image/png"));
    captureMeta = {
      pageUrl: info?.pageUrl || tab.url,
      sourceType: info?.isYouTube ? "youtube" : "image",
      currentTime: info?.isYouTube ? info.currentTime : null,
      originalImage: await blobToBase64(originalBlob),
      createdAt: Date.now(),
      crop,
      status: "pending",
    };
    window.__codeclipCapture = captureMeta;
    draw(shown);
    await persistCapture(shown, captureMeta, crop, true);
    setStatus(
      crop
        ? "Cropped to the visible video. Adjust the rectangle if the code is only part of the frame."
        : "Drag around the code you want, or send the whole visible page.",
    );
  } catch (error) {
    const text = error?.message || "";
    if (/activeTab|all_urls|permission|invoked|cannot capture/i.test(text)) {
      setStatus("Click the CodeClip icon while this tab is active, then choose Capture again. The screenshot you already have is still here.", true);
    } else {
      setStatus("The browser blocked this capture. Leave fullscreen or protected pages and try again. The screenshot you already have is still here.", true);
    }
    if (source) sendButton.disabled = false;
  }
});

preview.addEventListener("pointerdown", (event) => {
  if (!source) return;
  const bounds = preview.getBoundingClientRect();
  drag = {
    x: event.clientX - bounds.left,
    y: event.clientY - bounds.top,
  };
  preview.setPointerCapture(event.pointerId);
});

preview.addEventListener("pointerup", async (event) => {
  if (!drag || !source) return;
  const bounds = preview.getBoundingClientRect();
  const endX = event.clientX - bounds.left;
  const endY = event.clientY - bounds.top;
  const scaleX = source.width / preview.width;
  const scaleY = source.height / preview.height;
  const rectangle = {
    x: Math.min(drag.x, endX) * scaleX,
    y: Math.min(drag.y, endY) * scaleY,
    width: Math.abs(endX - drag.x) * scaleX,
    height: Math.abs(endY - drag.y) * scaleY,
  };
  drag = null;
  if (rectangle.width < 8 || rectangle.height < 8) return;
  const cropped = cropImage(source, rectangle);
  draw(cropped);
  if (captureMeta) {
    captureMeta.crop = rectangle;
    captureMeta.status = "pending";
    await persistCapture(cropped, captureMeta, rectangle, false);
  }
  setStatus("Crop ready. Send it when the preview looks right.");
});

async function blobToBase64(blob) {
  const dataUrl = await new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
  return String(dataUrl).split(",")[1];
}

sendButton.addEventListener("click", async () => {
  if (!source) return;
  sendButton.disabled = true;
  let address;
  try {
    address = new URL(originInput.value.trim());
  } catch {
    setStatus("Enter the CodeClip address, such as https://codespros.github.io/CodeClip/.", true);
    sendButton.disabled = false;
    return;
  }
  if (!["http:", "https:"].includes(address.protocol)) {
    setStatus("CodeClip must be an http or https address.", true);
    sendButton.disabled = false;
    return;
  }
  const loopback = address.hostname === "127.0.0.1" || address.hostname === "localhost";
  if (loopback && address.port !== "5173" && address.port !== "8787") {
    setStatus("On this computer, open CodeClip at port 5173 or 8787.", true);
    sendButton.disabled = false;
    return;
  }
  const optionalPattern = `${address.origin}/CodeClip/*`;
  const needsOptional = pagesPermissionPatterns().includes(optionalPattern);
  const permissionRequest = needsOptional
    ? chrome.permissions.request({ origins: [optionalPattern] })
    : null;
  if ((address.hostname.endsWith(".github.io") || address.hostname === "github.io") && !isPublicCodeClipUrl(address.href)) {
    setStatus("Use https://codespros.github.io/CodeClip/ or https://nihalcode.github.io/CodeClip/.", true);
    sendButton.disabled = false;
    return;
  }
  if ((address.hostname.endsWith(".github.io") || address.hostname === "github.io") && !isOfficialCodeClipUrl(address.href) && !needsOptional) {
    setStatus("That GitHub Pages site is not an approved CodeClip destination.", true);
    sendButton.disabled = false;
    return;
  }
  const canvas = source instanceof HTMLCanvasElement ? source : cropImage(source, {
    x: 0,
    y: 0,
    width: source.width,
    height: source.height,
  });
  let blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob.size > 7_500_000) {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  }
  await chrome.storage.local.set({
    codeclipUrl: destinationUrl(address.href) || DEFAULT_DESTINATION,
    lastDestination: address.href,
    destinationChoice: choiceForAddress(address),
    origins: [address.origin],
    paths: [address.pathname],
  });
  const saved = await chrome.runtime.sendMessage({
    type: "codeclip-save-pending",
    payload: {
      image: await blobToBase64(blob),
      mimeType: blob.type,
      filename: blob.type === "image/jpeg" ? "capture.jpg" : "capture.png",
      pageUrl: sanitizePageUrl(captureMeta?.pageUrl || window.__codeclipCapture?.pageUrl || ""),
      sourceType: captureMeta?.sourceType || window.__codeclipCapture?.sourceType || "image",
      currentTime: captureMeta?.currentTime ?? window.__codeclipCapture?.currentTime ?? null,
      originalImage: captureMeta?.originalImage || "",
      crop: captureMeta?.crop || null,
      createdAt: captureMeta?.createdAt,
      videoId: captureMeta?.videoId || "",
      status: "pending",
    },
  });
  if (!saved?.ok) {
    setStatus(saved?.reason || "The capture could not be prepared.", true);
    sendButton.disabled = false;
    return;
  }
  if (permissionRequest) {
    const granted = await permissionRequest;
    if (!granted) {
      setStatus("Allow the CodeClip extension on that site, then send this same capture again.", true);
      sendButton.disabled = false;
      return;
    }
  }
  const delivered = await chrome.runtime.sendMessage({
    type: "codeclip-deliver",
    selectedUrl: address.href,
  });
  if (!delivered?.ok) {
    if (delivered?.code === "expired") {
      source = null;
      preview.hidden = true;
      cropHint.hidden = true;
      sendButton.disabled = true;
    } else {
      sendButton.disabled = false;
      if (captureMeta) {
        captureMeta.status = "failed";
        await persistCapture(source, captureMeta, captureMeta.crop, false);
      }
    }
    setStatus(delivered?.reason || "CodeClip did not receive the capture. The screenshot and crop are still here.", true);
    return;
  }
  source = null;
  captureMeta = null;
  preview.hidden = true;
  cropHint.hidden = true;
  setStatus("Sent to CodeClip. Extract the code from the screenshot tab.");
});

cancelButton.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "codeclip-cancel" });
  source = null;
  preview.hidden = true;
  cropHint.hidden = true;
  captureMeta = null;
  sendButton.disabled = true;
  setStatus("Capture cancelled. The panel stays open.");
});

window.addEventListener("resize", () => {
  if (source) draw(source);
});

chrome.storage.session.onChanged.addListener((changes) => {
  const grant = changes["codeclip-capture-grant"];
  if (!grant?.newValue) return;
  setStatus(
    source
      ? "Chrome can capture this tab now. The screenshot you already have stays until you capture again."
      : "This tab can be captured. Choose Capture visible page when the code is on screen.",
  );
});

loadOrigin().then(restorePending).catch(() => {});
