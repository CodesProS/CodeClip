import { ApiError } from "../../errors.js";

// These Flash-family IDs have a free-of-charge tier when the key belongs to
// a project with no billing account. Any other model ID is refused so a
// configured override cannot silently select a paid model.
export const FREE_TIER_MODELS = new Set([
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
]);

export function createGeminiProvider({
  apiKey = "",
  model = "gemini-3.8-flash",
  fetchImpl = fetch,
  enabled = false,
} = {}) {
  const allowed = FREE_TIER_MODELS.has(model);
  return {
    id: "gemini",
    model,
    configured: Boolean(enabled && apiKey && allowed),
    async health() {
      return { reachable: this.configured, modelInstalled: this.configured };
    },
    async generate({ system, user, images, mimeType, schema, signal }) {
      if (!enabled || !apiKey || !allowed) {
        throw new ApiError(
          503,
          "cloud_provider_unavailable",
          "Cloud fallback is disabled. Use local Qwen or transcribe the screenshot manually.",
        );
      }
      const parts = [{ text: user }];
      if (images?.[0]) {
        parts.push({
          inline_data: { mime_type: mimeType || "image/png", data: images[0] },
        });
      }
      let response;
      try {
        response = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents: [{ role: "user", parts }],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 4096,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            }),
            signal,
          },
        );
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw new ApiError(
          503,
          "cloud_provider_unavailable",
          "The cloud provider could not be reached. Transcribe the screenshot manually or try local Qwen.",
        );
      }
      if (response.status === 429) {
        throw new ApiError(
          429,
          "cloud_quota_exhausted",
          "The free cloud quota is exhausted. Wait before trying again, or transcribe manually.",
        );
      }
      if (!response.ok) {
        throw new ApiError(
          503,
          "cloud_provider_unavailable",
          "The cloud provider rejected the request. Check the free-tier key and model, or transcribe manually.",
        );
      }
      const body = await response.json();
      const text = body?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("") || "";
      return { content: text, model, doneReason: "stop" };
    },
  };
}
