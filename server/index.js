import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig, loadEnvFile } from "./config.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnvFile(path.join(root, ".env"));
const config = loadConfig();
const serveStatic = process.argv.includes("--static");
const token = randomBytes(32).toString("hex");

if (!["127.0.0.1", "localhost"].includes(config.host)) {
  console.error("HOST must stay on loopback. Refusing to listen on a public address.");
  process.exit(1);
}

const app = createApp({
  config,
  pairingToken: token,
  staticRoot: serveStatic ? path.join(root, "dist") : "",
});

const server = app.listen(config.port, config.host, () => {
  console.log(`CodeClip companion listening on http://${config.host}:${config.port}`);
  console.log(`Pairing token for a public-site connection: ${token}`);
  console.log(`Ollama model: ${config.ollamaModel}`);
  console.log(
    config.cloudConfigured
      ? "Optional cloud fallback is configured."
      : "Optional cloud fallback is off.",
  );
  if (serveStatic) console.log(`Serving the production app at http://${config.host}:${config.port}${config.publicBase}`);
});
server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    console.error(
      `Port ${config.port} is already in use on ${config.host}. If CodeClip is already open, use http://127.0.0.1:${config.port}${config.publicBase} This process did not stop the other server.`,
    );
    process.exit(1);
  }
  console.error(error?.message || "The companion could not start.");
  process.exit(1);
});
