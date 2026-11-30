let cached = null;

export function clearCloudConfigCache() {
  cached = null;
}

export async function loadCloudConfig() {
  if (cached) return cached;
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}cloud-config.json`, {
      cache: "no-cache",
    });
    if (!response.ok) throw new Error("missing");
    const body = await response.json();
    const apiUrl = typeof body.apiUrl === "string" ? body.apiUrl.replace(/\/$/, "") : "";
    const turnstileSiteKey =
      typeof body.turnstileSiteKey === "string" ? body.turnstileSiteKey : "";
    cached = { apiUrl, turnstileSiteKey };
  } catch {
    cached = { apiUrl: "", turnstileSiteKey: "" };
  }
  return cached;
}
