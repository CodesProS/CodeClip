async function cloudRequest(apiUrl, path, body, signal) {
  let response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const failed = new Error("The hosted CodeClip service could not be reached. You can continue manually.");
    failed.code = "worker_unavailable";
    throw failed;
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failed = new Error(payload.message || "The hosted service could not complete that request.");
    failed.code = payload.error || "server_error";
    throw failed;
  }
  return payload;
}

export function cloudExtract(apiUrl, body, signal) {
  return cloudRequest(apiUrl, "/api/extract", body, signal);
}

export function cloudMerge(apiUrl, body, signal) {
  return cloudRequest(apiUrl, "/api/merge", body, signal);
}

export function cloudExecute(apiUrl, body, signal) {
  return cloudRequest(apiUrl, "/api/execute", body, signal);
}

export async function cloudHealth(apiUrl, signal) {
  try {
    const response = await fetch(`${apiUrl}/api/health`, { signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}
