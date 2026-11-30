import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { publicBase } from "./server/config.js";

// Vite config — https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  // GitHub Pages serves a repository named CodeClip at /CodeClip/.
  // CODECLIP_BASE can name a different single path segment without editing source.
  // Local dev stays at '/'.
  base: command === "build" ? publicBase() : "/",
  plugins: [react()],
  // The code runner is a module worker that lazily imports the Python runtime.
  worker: { format: "es" },
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
    },
  },
}));
