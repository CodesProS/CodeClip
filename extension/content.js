(function installCodeClipContent() {
  function approvedHere() {
    const path = (location.pathname || "/")
      .replace(/\/index\.html$/, "")
      .replace(/\/+$/, "") || "/";
    const host = location.hostname;
    if (host === "codespros.github.io" || host === "nihalcode.github.io") return path === "/CodeClip";
    if (location.port === "5173") return path === "/" || path === "/CodeClip";
    return path === "/CodeClip";
  }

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

  let runtime;
  try {
    runtime = chrome.runtime;
    if (!runtime?.id) return;
  } catch {
    return;
  }

  if (globalThis.__codeclipContentListener) {
    try {
      runtime.onMessage.removeListener(globalThis.__codeclipContentListener);
    } catch {
      /* The previous listener belonged to an invalidated extension context. */
    }
  }

  const listener = (message, sender, sendResponse) => {
    if (sender.id !== runtime.id) return undefined;
    if (!approvedHere()) return undefined;
    if (message?.type === "codeclip-ping") {
      askPage("ping").then((data) => {
        if (!data) {
          sendResponse({
            ok: false,
            phase: "react-missing",
            ready: false,
            reason: "CodeClip is open, but the app has not finished loading. The capture is still here. Reload the tab and send again.",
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
          reason: "CodeClip did not answer. The capture is still here. Reload the tab and send again.",
        });
        return;
      }
      if (data.type === "accepted") sendResponse({ ok: true, phase: "accepted" });
      else {
        sendResponse({
          ok: false,
          phase: data.phase || "rejected",
          reason: data.reason || "CodeClip rejected the capture. The capture is still here.",
        });
      }
    });
    return true;
  };

  globalThis.__codeclipContentListener = listener;
  runtime.onMessage.addListener(listener);
})();
