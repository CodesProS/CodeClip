let loading = null;

function loadScript() {
  if (globalThis.turnstile) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = null;
      reject(new Error("The human check could not be loaded. Check your connection and try again."));
    };
    document.head.append(script);
  });
  return loading;
}

export async function turnstileToken(siteKey, action) {
  if (!siteKey) {
    throw new Error("Hosted checks are not configured for this site.");
  }
  await loadScript();
  const host = document.getElementById("codeclip-turnstile") || document.createElement("div");
  host.id = "codeclip-turnstile";
  if (!host.parentNode) document.body.append(host);
  return new Promise((resolve, reject) => {
    let settled = false;
    const widget = globalThis.turnstile.render(host, {
      sitekey: siteKey,
      action,
      execution: "execute",
      appearance: "interaction-only",
      callback: (token) => {
        settled = true;
        globalThis.turnstile.remove(widget);
        resolve(token);
      },
      "error-callback": () => {
        if (settled) return;
        settled = true;
        globalThis.turnstile.remove(widget);
        reject(new Error("The human check failed. Try again."));
      },
      "expired-callback": () => {
        if (settled) return;
        settled = true;
        globalThis.turnstile.remove(widget);
        reject(new Error("The human check expired. Try again."));
      },
    });
    globalThis.turnstile.execute(widget);
  });
}
