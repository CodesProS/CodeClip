function reply(requestId, payload) {
  window.postMessage(
    { source: "codeclip-extension", requestId, ...payload },
    window.location.origin,
  );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return undefined;
  if (message?.type !== "codeclip-deliver" || !message.payload) return undefined;
  const requestId = crypto.randomUUID();
  const timer = setTimeout(() => {
    window.removeEventListener("message", onReply);
    sendResponse({ ok: false, reason: "CodeClip did not answer. Open a project and try again." });
  }, 4000);
  function onReply(event) {
    if (event.origin !== window.location.origin || event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "codeclip-page" || data.requestId !== requestId) return;
    clearTimeout(timer);
    window.removeEventListener("message", onReply);
    if (data.type === "accepted") sendResponse({ ok: true });
    else sendResponse({ ok: false, reason: data.reason || "CodeClip rejected the capture." });
  }
  window.addEventListener("message", onReply);
  reply(requestId, { type: "deliver", payload: message.payload });
  return true;
});
