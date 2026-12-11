"use strict";

/**
 * Serverless proxy for CPCB station AQI data provided by api.dharun.dev.
 * City queries return station recommendations; station queries return either
 * the requested city/station match or the nearest stations to coordinates.
 */

const AIR_QUALITY_URL = "https://api.dharun.dev/v1/air-quality";
const REQUEST_TIMEOUT_MS = 10000;

function sendJson(res, status, payload, cacheHeader) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheHeader || "no-store");
  res.end(JSON.stringify(payload));
}

function getQueryParams(req) {
  if (req.query && typeof req.query === "object") return req.query;
  return Object.fromEntries(new URL(req.url || "/", "http://localhost").searchParams.entries());
}

async function fetchAirQuality(params) {
  const url = new URL(AIR_QUALITY_URL);
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function normalizeStation(station) {
  const pollutants = station && station.pollutants ? station.pollutants : {};
  const rawAqi = station && station.aqi;
  const parsedAqi = rawAqi == null || rawAqi === "" ? NaN : Number(rawAqi);
  const rawLatitude = station && station.latitude;
  const rawLongitude = station && station.longitude;
  const latitude = rawLatitude == null || rawLatitude === "" ? NaN : Number(rawLatitude);
  const longitude = rawLongitude == null || rawLongitude === "" ? NaN : Number(rawLongitude);
  const avg = {};
  Object.entries(pollutants).forEach(([name, values]) => {
    const key = name.toUpperCase().replace(".", "");
    const rawValue = values && values.avg;
    const value = rawValue == null || rawValue === "" ? NaN : Number(rawValue);
    if (Number.isFinite(value)) avg[key] = value;
  });
  return {
    station: station.station,
    city: station.city || "",
    state: station.state || "",
    latitude,
    longitude,
    updated: station.updated || "",
    aqi: Number.isFinite(parsedAqi) ? parsedAqi : null,
    category: station.category || "",
    main_pollutant: station.main_pollutant || "",
    pollutants: avg
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed. Use GET." });
    return;
  }

  const query = getQueryParams(req);
  const type = String(query.type || "station").trim();
  let params;

  if (type === "city") {
    const city = String(query.city || query.q || "").trim();
    if (!city || city.length > 100) {
      sendJson(res, 400, { error: "Parameter 'city' is required and must be at most 100 characters." });
      return;
    }
    params = { city, station: String(query.station || "").trim() };
  } else if (type === "station") {
    const city = String(query.city || "").trim();
    const station = String(query.station || "").trim();
    if (city && station) {
      params = { city, station };
    } else {
      const lat = Number(query.lat);
      const lon = Number(query.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        sendJson(res, 400, { error: "Provide a city and station, or valid 'lat' and 'lon' coordinates." });
        return;
      }
      params = { near: lat + "," + lon };
    }
  } else {
    sendJson(res, 400, { error: "Unsupported type. Allowed values: city, station." });
    return;
  }

  try {
    const result = await fetchAirQuality(params);
    if (!result.ok) {
      sendJson(res, result.status, { error: "Air quality service returned status " + result.status + "." });
      return;
    }
    const stations = result.data && Array.isArray(result.data.data) ? result.data.data : [];
    const normalized = stations
      .filter((station) => station && typeof station.station === "string")
      .map(normalizeStation)
      .filter((station) => Number.isFinite(station.latitude) && Number.isFinite(station.longitude) && station.aqi != null);
    sendJson(res, 200, { status: "ok", data: normalized });
  } catch (err) {
    if (err && err.name === "AbortError") {
      sendJson(res, 504, { error: "Air quality request timed out." });
      return;
    }
    sendJson(res, 502, { error: "Unable to reach the air quality service." });
  }
};

module.exports.normalizeStation = normalizeStation;
