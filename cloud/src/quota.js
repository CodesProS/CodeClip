// Exact counters for one Durable Object. The store get/set may be async.
// Nothing here stores source code, images, or raw challenge tokens.

export async function reserveQuota(store, options) {
  const now = Number(options.now) || Date.now();
  const bucket = String(options.bucket || "");
  const ip = String(options.ip || "unknown");
  const perMinute = Number(options.perMinute);
  const daily = Number(options.daily);
  const tokenHash = String(options.tokenHash || "");
  const minuteBucket = Math.floor(now / 60_000);
  const day = new Date(now).toISOString().slice(0, 10);
  const replayKey = tokenHash ? `replay:${tokenHash}` : "";
  if (replayKey && (await store.get(replayKey))) {
    return { ok: false, code: "turnstile_replay" };
  }
  const minuteKey = `${bucket}:${ip}:${minuteBucket}`;
  const dayKey = `${bucket}:day:${day}`;
  const minute = Number(await store.get(minuteKey)) || 0;
  const dayCount = Number(await store.get(dayKey)) || 0;
  if (minute >= perMinute) return { ok: false, code: "rate_limited", minute, day: dayCount };
  if (dayCount >= daily) return { ok: false, code: "quota", minute, day: dayCount };
  await store.set(minuteKey, minute + 1);
  await store.set(dayKey, dayCount + 1);
  if (replayKey) await store.set(replayKey, now);
  return { ok: true, minute: minute + 1, day: dayCount + 1 };
}

export function memoryStore(map = new Map()) {
  return {
    get: (key) => map.get(key),
    set: (key, value) => map.set(key, value),
    map,
  };
}
