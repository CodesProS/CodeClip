import { ApiError } from "../../errors.js";

export function createOllamaProvider({
  baseUrl,
  model,
  fetchImpl = fetch,
  temperature = 0.1,
  numCtx = 8192,
  numPredict = 4096,
  keepAlive = "30m",
} = {}) {
  const root = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return {
    id: "ollama",
    model,
    async health(signal) {
      try {
        const response = await fetchImpl(new URL("api/tags", root), { signal });
        if (!response.ok) return { reachable: false, modelInstalled: false };
        const body = await response.json();
        const names = Array.isArray(body.models)
          ? body.models.map((item) => item.name || item.model).filter(Boolean)
          : [];
        return { reachable: true, modelInstalled: names.includes(model) };
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        return { reachable: false, modelInstalled: false };
      }
    },
    async generate({ system, user, images, schema, signal }) {
      const message = { role: "user", content: user };
      if (images?.length) message.images = images;
      let response;
      try {
        response = await fetchImpl(new URL("api/chat", root), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [
              { role: "system", content: system },
              message,
            ],
            format: schema,
            keep_alive: keepAlive,
            options: {
              temperature,
              num_ctx: numCtx,
              num_predict: numPredict,
            },
          }),
          signal,
        });
      } catch (error) {
        if (error?.name === "AbortError") throw error;
        throw new ApiError(
          503,
          "ollama_unavailable",
          "Ollama is not running. Start Ollama, then try again or transcribe the screenshot manually.",
        );
      }
      if (response.status === 404) {
        throw new ApiError(
          503,
          "model_missing",
          `Install the local model with: ollama pull ${model}`,
        );
      }
      if (!response.ok) {
        throw new ApiError(
          503,
          "ollama_unavailable",
          "Ollama could not run that request. Check that it is running, then try again.",
        );
      }
      const body = await response.json();
      return {
        content: body?.message?.content || "",
        model: body?.model || model,
        doneReason: body?.done_reason || "stop",
      };
    },
  };
}
