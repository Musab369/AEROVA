"use strict";

// Loads stored rows and serves the read-only statistics routes.
const { supabase } = require("./supabase");
const { SCHEMES, DEFAULT_SCHEME } = require("./seasons");
const { SOURCE: WEATHER_SOURCE } = require("./history-weather");
const { SOURCE: AIR_SOURCE } = require("./history-air");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SOURCES = {
  temperature: {
    table: "daily_weather", select: "observation_date,temperature_max,temperature_min",
    filter: { data_source: "eq." + WEATHER_SOURCE },
    meta: { source: WEATHER_SOURCE, measurementType: "modelled", unit: "celsius" }
  },
  airQuality: {
    table: "daily_air_quality", select: "observation_date,aqi_max,aqi_min,aqi_average",
    // one source and one standard, so incompatible AQI values can never mix
    filter: { aqi_source: "eq." + AIR_SOURCE, aqi_standard: "eq.us_aqi", measurement_type: "eq.modelled" },
    meta: { source: AIR_SOURCE, measurementType: "modelled", aqiStandard: "us_aqi" }
  }
};

/** Supabase caps rows per request, so keep reading until a page comes back empty. */
async function loadRows(id, { table, select, filter }) {
  const rows = [];
  for (;;) {
    const page = await supabase(table, { query: {
      select, location_id: "eq." + id, ...filter, order: "observation_date", limit: "1000", offset: String(rows.length)
    } });
    if (!page || !page.length) return rows;
    rows.push(...page);
  }
}

function send(res, status, body, cache = "no-store") {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.end(JSON.stringify(body));
}

/** build(kind, rows, filters) returns the statistics for one dataset. */
function statsEndpoint(build) {
  return async function handler(req, res) {
    if (req.method !== "GET") return send(res, 405, { error: "Method not allowed. Use GET." });
    const q = req.query || Object.fromEntries(new URL(req.url, "http://localhost").searchParams);
    const id = String(q.id || "");
    const type = String(q.type || "all");
    const season = q.season ? String(q.season) : null;
    const year = q.year ? Number(q.year) : null;
    if (!UUID.test(id)) return send(res, 400, { error: "Provide a valid location id." });
    if (!["all", "temperature", "air"].includes(type)) return send(res, 400, { error: "type must be all, temperature or air." });
    if (season && !SCHEMES[DEFAULT_SCHEME].some((s) => s.key === season)) return send(res, 400, { error: "Unknown season." });
    if (year !== null && !(Number.isInteger(year) && year >= 1940 && year <= 2100)) return send(res, 400, { error: "Invalid year." });

    try {
      const [location] = await supabase("locations", { query: { select: "id,city,state,country,timezone", id: "eq." + id } });
      if (!location) return send(res, 404, { error: "Location not found." });

      const kinds = type === "all" ? ["temperature", "airQuality"] : [type === "air" ? "airQuality" : "temperature"];
      const body = { status: "ok", location, filters: { year, season },
        note: "Records cover only the stored dataset. They are not official all-time records." };
      await Promise.all(kinds.map(async (kind) => {
        const rows = await loadRows(id, SOURCES[kind]);
        body[kind] = {
          ...SOURCES[kind].meta,
          available: rows.length > 0,
          coverage: rows.length ? { from: rows[0].observation_date, to: rows.at(-1).observation_date, days: rows.length } : null,
          ...(rows.length ? build(kind, rows, { year, season }) : {})
        };
      }));
      return send(res, 200, body, "public, s-maxage=300");
    } catch (error) {
      console.error("History statistics failed:", error.name, error.status || "", error.code || "");
      return send(res, 503, { error: "Historical records are temporarily unavailable." });
    }
  };
}

module.exports = { statsEndpoint };
