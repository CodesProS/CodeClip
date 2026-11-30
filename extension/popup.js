import {
  DEFAULT_DESTINATION,
  destinationUrl,
  isCapturablePage,
  isLegacyDevDefault,
  isPublicCodeClipUrl,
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

let source = null;
let drag = null;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.className = isError ? "hint error" : "hint";
}

function rememberAddress(value) {
  originInput.value = value;
  originInput.dataset.explicit = "";
}

async function loadOrigin() {
  const stored = await chrome.storage.local.get(["codeclipUrl", "lastDestination"]);
  const saved = stored.lastDestination || stored.codeclipUrl;
  if (typeof saved === "string" && isPublicCodeClipUrl(saved)) {
    rememberAddress(destinationUrl(saved));
    originInput.dataset.explicit = "1";
    return;
  }
  const discovered = await chrome.runtime.sendMessage({ type: "codeclip-discover" }).catch(() => null);
  if (discovered?.url && discovered.status !== "ambiguous" && discovered.status !== "manual") {
    rememberAddress(destinationUrl(discovered.url) || DEFAULT_DESTINATION);
    return;
  }
  if (typeof saved === "string" && saved && !isLegacyDevDefault(saved)) {
    rememberAddress(destinationUrl(saved) || DEFAULT_DESTINATION);
  } else {
    rememberAddress(DEFAULT_DESTINATION);
  }
  if (discovered?.status === "ambiguous") setStatus(discovered.reason, true);
}

originInput.addEventListener("input", () => {
  originInput.dataset.explicit = "1";
});

function draw(image) {
  const maxWidth = 292;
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
  setStatus("Capturing the visible page…");
  sendButton.disabled = true;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !isCapturablePage(tab.url || "")) {
    setStatus("This page cannot be captured. Open a normal http or https tab.", true);
    return;
  }
  try {
    const info = await pageInfo(tab.id);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const cropped = info?.isYouTube ? videoCrop(image, info) : null;
    draw(cropped || image);
    window.__codeclipCapture = {
      pageUrl: info?.pageUrl || tab.url,
      sourceType: info?.isYouTube ? "youtube" : "image",
      currentTime: info?.isYouTube ? info.currentTime : null,
    };
    setStatus(
      cropped
        ? "Cropped to the visible video. Adjust the rectangle if the code is only part of the frame."
        : "Drag around the code you want, or send the whole visible page.",
    );
  } catch {
    setStatus("The browser blocked this capture. Leave fullscreen or protected pages and try again.", true);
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

preview.addEventListener("pointerup", (event) => {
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
  draw(cropImage(source, rectangle));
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
  const explicit = originInput.dataset.explicit === "1";
  const stickyPublic = isPublicCodeClipUrl(originInput.value);
  if (!explicit && !stickyPublic) {
    const discovered = await chrome.runtime.sendMessage({ type: "codeclip-discover" }).catch(() => null);
    if (discovered?.status === "ambiguous") {
      setStatus(discovered.reason, true);
      sendButton.disabled = false;
      return;
    }
    if (discovered?.url && discovered.status !== "manual") {
      rememberAddress(destinationUrl(discovered.url) || DEFAULT_DESTINATION);
    }
  }
  let address;
  try {
    address = new URL(originInput.value.trim());
  } catch {
    setStatus("Enter the CodeClip address, such as http://127.0.0.1:8787/CodeClip/.", true);
    sendButton.disabled = false;
    return;
  }
  if (!["http:", "https:"].includes(address.protocol)) {
    setStatus("CodeClip must be an http or https address.", true);
    sendButton.disabled = false;
    return;
  }
  await chrome.storage.local.set({
    codeclipUrl: destinationUrl(address.href) || DEFAULT_DESTINATION,
    origins: [address.origin],
    paths: [address.pathname],
  });
  if (address.hostname.endsWith(".github.io") || address.hostname === "github.io") {
    if (!isPublicCodeClipUrl(address.href)) {
      setStatus("Use https://nihalcode.github.io/CodeClip/ or https://codespros.github.io/CodeClip/.", true);
      sendButton.disabled = false;
      return;
    }
    const pattern = `${address.origin}/*`;
    if (!pagesPermissionPatterns().includes(pattern)) {
      setStatus("That GitHub Pages site is not an approved CodeClip destination.", true);
      sendButton.disabled = false;
      return;
    }
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      setStatus("Allow the CodeClip extension on that GitHub Pages site, then send again.", true);
      sendButton.disabled = false;
      return;
    }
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
  const saved = await chrome.runtime.sendMessage({
    type: "codeclip-save-pending",
    payload: {
      image: await blobToBase64(blob),
      mimeType: blob.type,
      filename: blob.type === "image/jpeg" ? "capture.jpg" : "capture.png",
      pageUrl: sanitizePageUrl(window.__codeclipCapture?.pageUrl || ""),
      sourceType: window.__codeclipCapture?.sourceType || "image",
      currentTime: window.__codeclipCapture?.currentTime ?? null,
    },
  });
  if (!saved?.ok) {
    setStatus(saved?.reason || "The capture could not be prepared.", true);
    sendButton.disabled = false;
    return;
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
    }
    setStatus(delivered?.reason || "CodeClip did not receive the capture.", true);
    return;
  }
  source = null;
  preview.hidden = true;
  cropHint.hidden = true;
  setStatus("Sent to CodeClip. Extract the code from the screenshot tab.");
});

cancelButton.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "codeclip-cancel" });
  source = null;
  preview.hidden = true;
  cropHint.hidden = true;
  sendButton.disabled = true;
  setStatus("Capture cancelled.");
  window.close();
});

loadOrigin();
