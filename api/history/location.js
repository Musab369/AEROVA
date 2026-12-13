"use strict";

/**
 * GET  /api/history/location?id=<uuid>   read a stored location and its coverage
 * POST /api/history/location {city,lat,lon}   find or add a searched location
 * The server geocodes by itself: names and coordinates from the browser are never stored as-is.
 */
const { supabase } = require("../../lib/supabase");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = "id,city,state,country,country_code,latitude,longitude,timezone";
const NEAR = 0.15;   // degrees: same stored city
const MATCH = 0.5;   // degrees: geocoder result must be this close to the request

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === "string" ? JSON.parse(req.body) : req.body; // Vercel
  let text = ""; // server.js
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2000) throw new Error("too large");
  }
  return JSON.parse(text);
}

function parseInput(body) {
  const city = typeof body?.city === "string" ? body.city.trim() : "";
  const lat = typeof body?.lat === "number" ? body.lat : NaN;
  const lon = typeof body?.lon === "number" ? body.lon : NaN;
  // % _ * \ would act as wildcards in the database filter
  if (!city || city.length > 100 || /[%_*\\]/.test(city)) return null;
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return null;
  return { city, lat, lon };
}

const distance = (a, b) => Math.hypot(a.lat - b.lat, a.lon - b.lon);

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error("Provider returned HTTP " + response.status);
  return response.json();
}

async function geocode({ city, lat, lon }) {
  const key = String(process.env.OPENWEATHER_API_KEY || "").trim();
  if (!key) throw new Error("OPENWEATHER_API_KEY is missing.");
  const url = (kind, params) => "https://api.openweathermap.org/geo/1.0/" + kind + "?" + new URLSearchParams({ ...params, appid: key });

  const byName = await getJson(url("direct", { q: city, limit: 5 }));
  const near = (byName || [])
    .filter((g) => distance(g, { lat, lon }) <= MATCH)
    .sort((a, b) => distance(a, { lat, lon }) - distance(b, { lat, lon }))[0];
  if (near) return near;
  const reverse = await getJson(url("reverse", { lat, lon, limit: 1 }));
  return (reverse && reverse[0]) || null;
}

async function timezoneFor(lat, lon) {
  const data = await getJson("https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({ latitude: lat, longitude: lon, timezone: "auto" }));
  if (!data || !data.timezone) throw new Error("No timezone returned.");
  return data.timezone;
}

async function findStored({ city, lat, lon }) {
  const rows = await supabase("locations", { query: {
    select: FIELDS,
    city: "ilike." + city,
    and: `(latitude.gte.${lat - NEAR},latitude.lte.${lat + NEAR},longitude.gte.${lon - NEAR},longitude.lte.${lon + NEAR})`
  } });
  return (rows || []).sort((a, b) =>
    distance({ lat: a.latitude, lon: a.longitude }, { lat, lon }) - distance({ lat: b.latitude, lon: b.longitude }, { lat, lon }))[0] || null;
}

async function findOrCreate(input) {
  const stored = await findStored(input);
  if (stored) return stored;

  const place = await geocode(input);
  if (!place || !place.name || !/^[A-Z]{2}$/.test(place.country || "")) return null;
  const cap = Number.parseInt(process.env.HISTORY_DAILY_LOCATION_CAP, 10);
  const row = await supabase("rpc/get_or_create_location", { method: "POST", body: {
    p_city: place.name,
    p_state: place.state || "",
    p_country: new Intl.DisplayNames(["en"], { type: "region" }).of(place.country) || place.country,
    p_country_code: place.country,
    p_latitude: place.lat,
    p_longitude: place.lon,
    p_timezone: await timezoneFor(place.lat, place.lon),
    p_daily_cap: cap > 0 ? cap : 50
  } });
  const { created_at, updated_at, ...location } = Array.isArray(row) ? row[0] : row;
  return location;
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const id = String((req.query || Object.fromEntries(new URL(req.url, "http://localhost").searchParams)).id || "");
      if (!UUID.test(id)) return send(res, 400, { error: "Provide a valid location id." });
      const [location] = await supabase("locations", { query: { select: FIELDS, id: "eq." + id } });
      if (!location) return send(res, 404, { error: "Location not found." });
      const coverage = await supabase("history_coverage", { query: {
        select: "dataset,source,start_date,end_date,status", location_id: "eq." + id, order: "dataset,start_date"
      } });
      return send(res, 200, { status: "ok", location, coverage });
    }
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed. Use GET or POST." });

    let input = null;
    try { input = parseInput(await readBody(req)); } catch (_) { /* bad JSON */ }
    if (!input) return send(res, 400, { error: "Send JSON with city (text), lat and lon (numbers)." });

    const location = await findOrCreate(input);
    if (!location) return send(res, 404, { error: "Could not identify that location." });
    return send(res, 200, { status: "ok", location });
  } catch (error) {
    if (String(error.message).includes("daily_location_limit_reached")) {
      return send(res, 429, { error: "Daily limit for new history locations reached. Try again later." });
    }
    // Status and code only: never log keys, headers or provider URLs.
    console.error("History location failed:", error.name, error.status || "", error.code || "");
    return send(res, 503, { error: "Historical records are temporarily unavailable." });
  }
};
