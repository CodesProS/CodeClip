import express from "express";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { loadConfig } from "./config.js";
import { ApiError, sendError } from "./errors.js";
import { createGuard } from "./security.js";
import { decodeImage, inspectImage } from "./services/image.js";
import { InferenceGate, runExtraction, runMerge } from "./services/inference.js";
import { createOllamaProvider } from "./services/providers/ollama.js";
import { createGeminiProvider } from "./services/providers/gemini.js";
import { LANGUAGES } from "../src/lib/project.js";

function text(value, limit) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

function staticMount(base) {
  const trimmed = String(base || "/CodeClip/").replace(/\/$/, "");
  return trimmed || "/";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function bindCancel(req, res) {
  const controller = new AbortController();
  const cancel = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on("close", cancel);
  req.on("aborted", cancel);
  return controller;
}

export function createApp(options = {}) {
  const config = options.config || loadConfig();
  const pairingToken = options.pairingToken || randomBytes(32).toString("hex");
  const fetchImpl = options.fetchImpl;
  const ollama =
    options.ollama ||
    createOllamaProvider({
      baseUrl: config.ollamaBaseUrl,
      model: config.ollamaModel,
      fetchImpl,
      temperature: config.temperature,
      numCtx: config.numCtx,
      numPredict: config.numPredict,
      keepAlive: config.keepAlive,
    });
  const gemini =
    options.gemini ||
    createGeminiProvider({
      apiKey: config.geminiKey,
      model: config.geminiModel,
      fetchImpl,
      enabled: config.cloudEnabled,
    });
  const gate = options.gate || new InferenceGate(config.maxQueue);
  const app = express();
  app.disable("x-powered-by");
  app.locals.pairingToken = pairingToken;
  app.locals.config = config;
  app.use(createGuard(config, pairingToken));
  app.use(express.json({ limit: "12mb" }));

  app.get("/api/health", async (_req, res, next) => {
    try {
      const health = await ollama.health(AbortSignal.timeout(2500));
      const local = Boolean(health.reachable && health.modelInstalled);
      res.json({
        express: true,
        ollamaReachable: Boolean(health.reachable),
        modelInstalled: Boolean(health.modelInstalled),
        localInferenceAvailable: local,
        cloudFallbackEnabled: config.cloudEnabled,
        cloudFallbackConfigured: Boolean(gemini.configured),
        manualAvailable: true,
        model: config.ollamaModel,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/extract", async (req, res, next) => {
    const controller = bindCancel(req, res);
    try {
      const body = req.body || {};
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new ApiError(400, "invalid_request", "Send a JSON extraction request.");
      }
      const image = decodeImage(body.image);
      inspectImage(image, body.mimeType, config);
      if (body.languageHint && !LANGUAGES.includes(body.languageHint)) {
        throw new ApiError(400, "invalid_request", "The language hint is not supported.");
      }
      const result = await runExtraction({
        config,
        ollama,
        gemini,
        gate,
        body: {
          ...body,
          filename: text(body.filename, 120),
          filenameHint: text(body.filenameHint, 120),
        },
        image,
        signal: controller.signal,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/merge", async (req, res, next) => {
    const controller = bindCancel(req, res);
    try {
      const body = req.body || {};
      if (typeof body.existingCode !== "string" || typeof body.incomingCode !== "string") {
        throw new ApiError(
          400,
          "invalid_request",
          "Send the current file and the reviewed capture as text.",
        );
      }
      if (body.language && !LANGUAGES.includes(body.language)) {
        throw new ApiError(400, "invalid_request", "The merge language is not supported.");
      }
      const result = await runMerge({
        config,
        ollama,
        gemini,
        gate,
        body,
        signal: controller.signal,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  if (options.staticRoot) {
    const root = options.staticRoot;
    const mount = staticMount(config.publicBase);
    const destination = config.publicBase || "/CodeClip/";
    if (destination !== "/") {
      app.get("/", (_req, res) => {
        res.redirect(302, destination);
      });
    }
    const pattern =
      mount === "/"
        ? /^\/.*$/
        : new RegExp(`^${escapeRegExp(mount)}(?:\\/.*)?$`);
    app.use(mount, express.static(root, { index: false, fallthrough: true }));
    app.get(pattern, (_req, res, next) => {
      res.sendFile(path.join(root, "index.html"), (error) => {
        if (error) {
          next(
            new ApiError(
              500,
              "server_error",
              "The production build is missing. Run npm run build, then npm start.",
            ),
          );
        }
      });
    });
  }

  app.use((error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    sendError(res, error);
  });
  return app;
}
