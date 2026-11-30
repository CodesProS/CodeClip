import { cloudExecute } from "./cloudApi.js";
import { loadCloudConfig } from "./cloudConfig.js";
import { turnstileToken } from "./turnstile.js";
import { selectCompanionFiles } from "../../cloud/src/providers/compiler.js";

export const COMPILED_LANGUAGES = ["Java", "C", "C++"];

export async function executeCompiled({
  language,
  code,
  stdin = "",
  filename = "",
  files = [],
  signal,
} = {}) {
  const config = await loadCloudConfig();
  if (!config.apiUrl) {
    const error = new Error("Hosted compilation is not configured for this site.");
    error.code = "compiler_unavailable";
    throw error;
  }
  const token = await turnstileToken(config.turnstileSiteKey, "execute");
  const companions = selectCompanionFiles(language, files, filename);
  return cloudExecute(
    config.apiUrl,
    {
      language,
      code,
      stdin,
      filename,
      files: companions.files,
      turnstileToken: token,
    },
    signal,
  );
}
