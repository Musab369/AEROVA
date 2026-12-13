"use strict";

// Minimal server-only Supabase REST client. Never import this from browser code.
const TIMEOUT_MS = 4000;

class SupabaseError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "SupabaseError";
    this.status = status;
    this.code = code;
  }
}

function config() {
  const url = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = String(process.env.SUPABASE_SECRET_KEY || "").trim();
  if (!/^https?:\/\//.test(url) || !key) throw new SupabaseError("Database is not configured.", 503, "not_configured");
  return { url, key };
}

/**
 * path: "locations" or "rpc/name". Retries once on network errors, 429 and 5xx,
 * so only pass POSTs that are safe to repeat.
 */
async function supabase(path, { method = "GET", query, body, prefer } = {}) {
  const { url, key } = config();
  const target = new URL(url + "/rest/v1/" + path);
  Object.entries(query || {}).forEach(([k, v]) => target.searchParams.append(k, v));

  const headers = { apikey: key, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  // New sb_secret_ keys go in `apikey` only; legacy service_role JWTs also need Authorization.
  if (!key.startsWith("sb_secret_")) headers.Authorization = "Bearer " + key;

  for (let attempt = 0; ; attempt++) {
    let response, data;
    try {
      response = await fetch(target, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      });
      const text = await response.text();
      try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    } catch (_) {
      if (attempt < 1) continue;
      throw new SupabaseError("Database is unreachable.", 503, "network");
    }
    if (response.ok) return data;
    if (attempt < 1 && (response.status === 429 || response.status >= 500)) continue;
    throw new SupabaseError((data && data.message) || "Database request failed.", response.status, data && data.code);
  }
}

module.exports = { supabase, SupabaseError };
