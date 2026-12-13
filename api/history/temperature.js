"use strict";

/**
 * POST /api/history/temperature?id=<uuid>             fetch one missing year
 * GET  /api/history/temperature?id=<uuid>&year=2025   stored daily values
 */
const { supabase } = require("../../lib/supabase");
const { backfillStep, SOURCE } = require("../../lib/history-weather");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function send(res, status, body, cache = "no-store") {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.end(JSON.stringify(body));
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") return send(res, 405, { error: "Method not allowed. Use GET or POST." });
  const query = req.query || Object.fromEntries(new URL(req.url, "http://localhost").searchParams);
  const id = String(query.id || "");
  const year = Number(query.year);
  if (!UUID.test(id)) return send(res, 400, { error: "Provide a valid location id." });
  if (req.method === "GET" && !(Number.isInteger(year) && year >= 1940 && year <= 2100)) {
    return send(res, 400, { error: "Provide a year, for example year=2025." });
  }

  try {
    const [location] = await supabase("locations", { query: { select: "id,latitude,longitude,timezone", id: "eq." + id } });
    if (!location) return send(res, 404, { error: "Location not found." });

    if (req.method === "POST") return send(res, 200, { status: "ok", ...(await backfillStep(location)) });

    const days = await supabase("daily_weather", { query: {
      select: "observation_date,temperature_max,temperature_min",
      location_id: "eq." + id, data_source: "eq." + SOURCE,
      and: `(observation_date.gte.${year}-01-01,observation_date.lte.${year}-12-31)`,
      order: "observation_date", limit: "366"
    } });
    return send(res, 200, { status: "ok", source: SOURCE, measurementType: "modelled", unit: "celsius", days },
      "public, s-maxage=300");
  } catch (error) {
    console.error("History temperature failed:", error.name, error.status || error.providerStatus || "", error.code || "");
    if (error.providerStatus === 429) res.setHeader("Retry-After", "300");
    return send(res, 503, { error: "Temperature history is temporarily unavailable." });
  }
};
