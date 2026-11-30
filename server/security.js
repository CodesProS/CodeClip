import { timingSafeEqual } from "node:crypto";
import { ApiError } from "./errors.js";

function loopbackHost(host) {
  return /^127\.0\.0\.1(?::\d+)?$/.test(host) || /^localhost(?::\d+)?$/.test(host);
}

function loopbackOrigin(origin) {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      (url.hostname === "127.0.0.1" || url.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

export function originAllowed(origin, config) {
  return loopbackOrigin(origin) || config.allowedOrigins.includes(origin);
}

function tokensMatch(provided, expected) {
  const left = Buffer.from(String(provided));
  const right = Buffer.from(String(expected));
  if (!right.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function createGuard(config, pairingToken) {
  return function guard(req, res, next) {
    const host = String(req.headers.host || "");
    if (!loopbackHost(host)) {
      next(
        new ApiError(
          403,
          "unauthorized",
          "This companion only accepts requests sent to its loopback address.",
        ),
      );
      return;
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !originAllowed(origin, config)) {
      next(
        new ApiError(
          403,
          "unauthorized",
          "This page is not allowed to use the local companion.",
        ),
      );
      return;
    }
    if (typeof origin === "string" && originAllowed(origin, config)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, X-CodeClip-Pairing",
      );
      res.setHeader("Access-Control-Max-Age", "600");
      if (req.header("access-control-request-private-network") === "true") {
        res.setHeader("Access-Control-Allow-Private-Network", "true");
      }
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    const crossSite = typeof origin === "string" && !loopbackOrigin(origin);
    if (
      crossSite &&
      (req.path === "/api/extract" || req.path === "/api/merge")
    ) {
      if (!tokensMatch(req.header("x-codeclip-pairing"), pairingToken)) {
        next(
          new ApiError(
            401,
            "unauthorized",
            "The pairing token does not match this companion. Copy the token printed in the companion terminal.",
          ),
        );
        return;
      }
    }
    next();
  };
}
