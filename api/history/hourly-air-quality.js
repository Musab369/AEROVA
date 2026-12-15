"use strict";

/**
 * GET  /api/history/hourly-air-quality?id=<uuid>[&hours=24][&refresh=1]
 * GET  /api/history/hourly-air-quality?lat=<lat>&lon=<lon>[&hours=24]  (transient, no DB write)
 * POST /api/history/hourly-air-quality?id=<uuid>                        (record live hourly snapshot)
 */
const { supabase } = require("../../lib/supabase");
const { getHourlySeries, recordObservation } = require("../../lib/history-hourly-air");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function send(res, status, body, cache = "no-store") {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 4000) throw new Error("too large");
  }
  return text ? JSON.parse(text) : {};
}

function queryOf(req) {
  return req.query || Object.fromEntries(new URL(req.url || "/", "http://localhost").searchParams.entries());
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return send(res, 405, { error: "Method not allowed. Use GET or POST." });
  }

  const query = queryOf(req);
  const id = String(query.id || "");
  const hasId = id.length > 0;

  try {
    if (req.method === "POST") {
      if (!UUID.test(id)) return send(res, 400, { error: "Provide a valid location id." });
      let body;
      try { body = await readBody(req); } catch (_) { return send(res, 400, { error: "Invalid JSON body." }); }
      const [location] = await supabase("locations", { query: { select: "id", id: "eq." + id } });
      if (!location) return send(res, 404, { error: "Location not found." });
      const result = await recordObservation(location.id, body);
      if (!result.saved && result.reason && result.reason !== "unavailable") {
        return send(res, 400, { error: "Invalid hourly air-quality snapshot." });
      }
      return send(res, 200, { status: "ok", ...result });
    }

    const rawHours = query.hours == null || query.hours === "" ? 24 : Number(query.hours);
    if (!Number.isInteger(rawHours) || rawHours < 1 || rawHours > 48) {
      return send(res, 400, { error: "Parameter 'hours' must be an integer between 1 and 48." });
    }
    const refresh = String(query.refresh || "") === "1";

    if (hasId) {
      if (!UUID.test(id)) return send(res, 400, { error: "Provide a valid location id." });
      const [location] = await supabase("locations", {
        query: { select: "id,country_code,country,latitude,longitude,timezone", id: "eq." + id }
      });
      if (!location) return send(res, 404, { error: "Location not found." });

      const result = await getHourlySeries(location, { hours: rawHours, refresh, persist: true });
      return send(res, 200, { status: "ok", ...result }, refresh ? "no-store" : "public, s-maxage=300");
    }

    const lat = query.lat == null || query.lat === "" ? NaN : Number(query.lat);
    const lon = query.lon == null || query.lon === "" ? NaN : Number(query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return send(res, 400, { error: "Provide a valid location id, or valid lat and lon coordinates." });
    }

    const result = await getHourlySeries({
      latitude: lat,
      longitude: lon,
      country_code: query.countryCode || "",
      country: query.country || ""
    }, {
      hours: rawHours,
      refresh,
      persist: false
    });
    return send(res, 200, { status: "ok", ...result }, refresh ? "no-store" : "public, s-maxage=300");
  } catch (error) {
    console.error("Hourly air-quality history failed:", error.name, error.status || error.providerStatus || "", error.code || "");
    if (error.providerStatus === 429) res.setHeader("Retry-After", "300");
    return send(res, 503, { error: "Hourly air-quality history is temporarily unavailable." });
  }
};
