(function installCodeClipContent() {
  if (globalThis.__codeclipContentInstalled) return;
  globalThis.__codeclipContentInstalled = true;

  function postToPage(requestId, payload) {
    window.postMessage(
      { source: "codeclip-extension", requestId, ...payload },
      window.location.origin,
    );
  }

  function askPage(type, payload) {
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener("message", onReply);
        resolve(null);
      }, 4000);
      function onReply(event) {
        if (event.origin !== window.location.origin || event.source !== window) return;
        const data = event.data;
        if (!data || data.source !== "codeclip-page" || data.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener("message", onReply);
        resolve(data);
      }
      window.addEventListener("message", onReply);
      postToPage(requestId, { type, payload });
    });
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (message?.type === "codeclip-ping") {
      askPage("ping").then((data) => {
        if (!data) {
          sendResponse({
            ok: false,
            phase: "react-missing",
            ready: false,
            reason: "CodeClip is open, but the app has not finished loading. Reload the tab and try again.",
          });
          return;
        }
        sendResponse({
          ok: Boolean(data.ready),
          ready: Boolean(data.ready),
          phase: data.phase || (data.ready ? "ready" : "no-project"),
          reason: data.reason || "",
        });
      });
      return true;
    }
    if (message?.type !== "codeclip-deliver" || !message.payload) return undefined;
    askPage("deliver", message.payload).then((data) => {
      if (!data) {
        sendResponse({
          ok: false,
          phase: "react-missing",
          reason: "CodeClip did not answer. Reload the tab and try again.",
        });
        return;
      }
      if (data.type === "accepted") sendResponse({ ok: true, phase: "accepted" });
      else {
        sendResponse({
          ok: false,
          phase: data.phase || "rejected",
          reason: data.reason || "CodeClip rejected the capture.",
        });
      }
    });
    return true;
  });
})();
