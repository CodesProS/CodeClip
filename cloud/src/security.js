import { TURNSTILE_HOSTS } from "./config.js";

export function corsHeaders(origin, allowed) {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
  };
}

export function jsonResponse(body, status, origin, allowed) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(origin, allowed),
    },
  });
}

export function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

export function checkTurnstile(payload, { hostname, action, now = Date.now() } = {}) {
  if (!payload || payload.success !== true) {
    return {
      ok: false,
      code: "turnstile_invalid",
      message: "The human check failed. Complete it and try again.",
    };
  }
  if (!TURNSTILE_HOSTS.has(payload.hostname) || payload.hostname !== hostname) {
    return {
      ok: false,
      code: "turnstile_hostname",
      message: "The human check was solved for a different site.",
    };
  }
  if (!payload.action || payload.action !== action) {
    return {
      ok: false,
      code: "turnstile_action",
      message: "The human check did not match this action.",
    };
  }
  const issued = Date.parse(payload.challenge_ts || "");
  if (!Number.isFinite(issued) || Math.abs(now - issued) > 5 * 60 * 1000) {
    return {
      ok: false,
      code: "turnstile_expired",
      message: "The human check expired. Try again.",
    };
  }
  return { ok: true };
}

export async function tokenHash(token) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(token || "")),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const HELPER_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function safeHelperName(name) {
  if (typeof name !== "string" || !HELPER_NAME.test(name)) return "";
  if (name.includes("..") || name.includes("/") || name.includes("\\")) return "";
  return name;
}

export function requestHostname(request) {
  const origin = request.headers.get("Origin") || "";
  try {
    return new URL(origin).hostname;
  } catch {
    return "";
  }
}
