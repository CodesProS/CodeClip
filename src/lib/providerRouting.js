export const AI_MODES = ["auto", "local", "cloud", "manual"];

export function routeExtraction({
  mode = "auto",
  localReady = false,
  cloudReady = false,
  consent = false,
} = {}) {
  const selected = AI_MODES.includes(mode) ? mode : "auto";
  if (selected === "manual") {
    return {
      provider: "manual",
      message: "Manual mode is on. Transcribe the screenshot yourself, or change AI mode in Settings.",
    };
  }
  if (selected === "local") {
    if (localReady) return { provider: "local" };
    return {
      provider: "unavailable",
      message: "Local AI mode is on, and the companion is not connected. Start it, or switch AI mode in Settings.",
    };
  }
  if (selected === "cloud") {
    if (!consent) {
      return {
        provider: "consent",
        message:
          "Allow cloud processing in Settings before sending a screenshot. Hosted Gemini runs outside this computer, and free-tier content may be used to improve Google's products.",
      };
    }
    if (!cloudReady) {
      return {
        provider: "unavailable",
        message: "Hosted AI is not available right now. Transcribe the screenshot manually.",
      };
    }
    return { provider: "cloud" };
  }
  if (localReady) return { provider: "local" };
  if (!consent) {
    return {
      provider: "consent",
      message:
        "No local model is connected. Allow cloud processing in Settings to use hosted Gemini, or transcribe the screenshot manually.",
    };
  }
  if (cloudReady) return { provider: "cloud" };
  return {
    provider: "manual",
    message: "Neither local nor hosted AI is available. Transcribe the screenshot manually.",
  };
}
