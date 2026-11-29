"use strict";

/**
 * Vercel Serverless Function: /api/airquality
 * Proxy for the WAQI (World Air Quality Index) API — aqicn.org
 * Uses process.env.WAQI_API_KEY exclusively for live monitoring station air quality data.
 *
 * Supported query params:
 *   type=station   – fetch nearest station by lat/lon (default)
 *   type=search    – search stations by city keyword
 *   type=uid       – fetch a specific station by UID
 */

const WAQI_BASE = "https://api.waqi.info/";
const CPCB_BASE = "https://api.dharun.dev/v1/air-quality";
const REQUEST_TIMEOUT_MS = 10000;

// US EPA AQI breakpoints [conc_low, conc_high, aqi_low, aqi_high]
const EPA_BREAKPOINTS = {
  pm2_5: [[0, 9, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150], [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 400], [325.5, 500, 401, 500]],
  pm10:  [[0, 54, 0, 50], [55, 154, 51, 100], [155, 254, 101, 150], [255, 354, 151, 200], [355, 424, 201, 300], [425, 504, 301, 400], [505, 604, 401, 500]],
  o3:    [[0, 54, 0, 50], [55, 70, 51, 100], [71, 85, 101, 150], [86, 105, 151, 200], [106, 200, 201, 300], [201, 400, 301, 500]],
  no2:   [[0, 53, 0, 50], [54, 100, 51, 100], [101, 360, 101, 150], [361, 649, 151, 200], [650, 1249, 201, 300], [1250, 2049, 301, 500]],
  so2:   [[0, 35, 0, 50], [36, 75, 51, 100], [76, 185, 101, 150], [186, 304, 151, 200], [305, 604, 201, 300], [605, 1004, 301, 500]],
  co:    [[0, 4.4, 0, 50], [4.5, 9.4, 51, 100], [9.5, 12.4, 101, 150], [12.5, 15.4, 151, 200], [15.5, 30.4, 201, 300], [30.5, 50.4, 301, 500]]
};

// Conversion from µg/m³ to EPA concentration units (ppb for O3/NO2/SO2, ppm for CO)
const CONVERSIONS = {
  pm2_5: 1,
  pm10: 1,
  o3: 0.509,
  no2: 0.532,
  so2: 0.382,
  co: 0.000873
};

/**
 * Invert a WAQI EPA AQI sub-index back into µg/m³ so frontend pollutant cards
 * and EPA sub-index calculations stay consistent.
 */
function iaqiToUgm3(key, subAqi) {
  if (subAqi == null || !Number.isFinite(Number(subAqi))) return null;
  const aqi = Math.max(0, Number(subAqi));
  const bpList = EPA_BREAKPOINTS[key];
  const conv = CONVERSIONS[key] || 1;
  if (!bpList) return aqi;

  let conc = null;
  for (const [cl, ch, il, ih] of bpList) {
    if (aqi <= ih) {
      conc = ih === il ? cl : cl + ((Math.max(0, aqi - il)) / (ih - il)) * (ch - cl);
      break;
    }
  }
  if (conc == null) {
    const [cl, ch, il, ih] = bpList[bpList.length - 1];
    conc = cl + ((aqi - il) / (ih - il)) * (ch - cl);
  }
  return Math.round((conc / conv) * 100) / 100;
}

function sendJson(res, status, payload, cacheHeader) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheHeader || "no-store");
  res.end(JSON.stringify(payload));
}

function getQueryParams(req) {
  if (req.query && typeof req.query === "object") return req.query;
  const parsed = new URL(req.url || "/", "http://localhost");
  return Object.fromEntries(parsed.searchParams.entries());
}

async function fetchWaqi(endpointPath, token) {
  const sep = endpointPath.includes("?") ? "&" : "?";
  const fullUrl = `${WAQI_BASE}${endpointPath}${sep}token=${encodeURIComponent(token)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(fullUrl, { signal: controller.signal });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCpcbCity(city) {
  const url = new URL(CPCB_BASE);
  url.searchParams.set("city", city);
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

function normalizeStation(raw, fallbackLat, fallbackLon) {
  const d = raw && raw.data;
  if (!d || typeof d !== "object") return null;

  const numericAqi = typeof d.aqi === "number" ? d.aqi : (d.aqi !== "-" && d.aqi != null && Number.isFinite(Number(d.aqi)) ? Number(d.aqi) : null);
  const iaqi = d.iaqi || {};

  const components = {
    pm2_5: iaqi.pm25 ? iaqiToUgm3("pm2_5", iaqi.pm25.v) : null,
    pm10:  iaqi.pm10 ? iaqiToUgm3("pm10",  iaqi.pm10.v)  : null,
    co:    iaqi.co   ? iaqiToUgm3("co",    iaqi.co.v)    : null,
    no2:   iaqi.no2  ? iaqiToUgm3("no2",   iaqi.no2.v)   : null,
    so2:   iaqi.so2  ? iaqiToUgm3("so2",   iaqi.so2.v)   : null,
    o3:    iaqi.o3   ? iaqiToUgm3("o3",    iaqi.o3.v)    : null
  };

  const meteo = {
    temp:     iaqi.t   ? iaqi.t.v   : null,
    humidity: iaqi.h   ? iaqi.h.v   : null,
    pressure: iaqi.p   ? iaqi.p.v   : null,
    wind:     iaqi.w   ? iaqi.w.v   : null,
    dewpoint: iaqi.dew ? iaqi.dew.v : null
  };

  const stationName = (d.city && d.city.name) ? d.city.name : (d.station ? d.station.name : "WAQI Station");
  const stationGeo = (d.city && Array.isArray(d.city.geo)) ? d.city.geo
    : (Number.isFinite(fallbackLat) && Number.isFinite(fallbackLon) ? [fallbackLat, fallbackLon] : null);

  return {
    aqi: numericAqi,
    idx: d.idx,
    stationName,
    stationGeo,
    components,
    meteo,
    dominentpol: d.dominentpol === "pm25" ? "pm2_5" : (d.dominentpol || "pm2_5"),
    time: d.time ? (d.time.iso || d.time.s || null) : null,
    attributions: Array.isArray(d.attributions) && d.attributions.length
      ? d.attributions
      : [{ name: "World Air Quality Index (WAQI)", url: "https://waqi.info" }]
  };
}

function waqiErrorStatus(msg) {
  return /invalid\s*key/i.test(String(msg)) ? 401 : 502;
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

  if (type === "city") {
    const city = String(query.city || query.q || "").trim();
    if (!city || city.length > 100) {
      sendJson(res, 400, { error: "Parameter 'city' is required and must be at most 100 characters." });
      return;
    }
    try {
      const result = await fetchCpcbCity(city);
      if (!result.ok) {
        sendJson(res, result.status, { error: "CPCB air quality API returned status " + result.status + "." });
        return;
      }
      const stations = result.data && Array.isArray(result.data.data) ? result.data.data : [];
      const normalized = stations.filter((station) => station && typeof station.station === "string")
        .map((station) => ({
          station: station.station,
          city: station.city || city,
          state: station.state || "",
          latitude: Number(station.latitude),
          longitude: Number(station.longitude),
          aqi: Number.isFinite(Number(station.aqi)) ? Number(station.aqi) : null,
          category: station.category || "",
          updated: station.updated || ""
        }))
        .filter((station) => Number.isFinite(station.latitude) && Number.isFinite(station.longitude));
      sendJson(res, 200, { status: "ok", data: normalized }, "s-maxage=300, stale-while-revalidate=60");
    } catch (err) {
      if (err && err.name === "AbortError") {
        sendJson(res, 504, { error: "CPCB air quality request timed out." });
        return;
      }
      sendJson(res, 502, { error: "Unable to reach CPCB air quality service." });
    }
    return;
  }

  const rawToken = process.env.WAQI_API_KEY;
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token || token === "your_waqi_key_here") {
    sendJson(res, 500, { error: "Server configuration error: WAQI_API_KEY is missing." });
    return;
  }

  try {
    if (type === "station") {
      const hasLat = query.lat != null && String(query.lat).trim() !== "";
      const hasLon = query.lon != null && String(query.lon).trim() !== "";
      const lat = hasLat ? Number(query.lat) : NaN;
      const lon = hasLon ? Number(query.lon) : NaN;

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        sendJson(res, 400, { error: "Valid parameters 'lat' and 'lon' are required for type=station." });
        return;
      }

      const result = await fetchWaqi(`feed/geo:${lat};${lon}/`, token);
      if (!result.ok) {
        sendJson(res, result.status, { error: "WAQI API error: " + result.status });
        return;
      }

      const raw = result.data;
      if (!raw || raw.status !== "ok") {
        const msg = (raw && raw.data) || "WAQI returned no data for this location.";
        sendJson(res, waqiErrorStatus(msg), { error: "WAQI API: " + String(msg) });
        return;
      }

      const normalized = normalizeStation(raw, lat, lon);
      if (!normalized || normalized.aqi == null) {
        sendJson(res, 502, { error: "WAQI station returned no active AQI reading for this location." });
        return;
      }

      sendJson(res, 200, { status: "ok", data: normalized }, "s-maxage=300, stale-while-revalidate=60");
    } else if (type === "search") {
      const city = String(query.city || query.q || "").trim();
      if (!city) {
        sendJson(res, 400, { error: "Parameter 'city' or 'q' is required for type=search." });
        return;
      }

      const result = await fetchWaqi(`search/?keyword=${encodeURIComponent(city)}`, token);
      if (!result.ok) {
        sendJson(res, result.status, { error: "WAQI search error: " + result.status });
        return;
      }

      const raw = result.data;
      if (!raw || raw.status !== "ok") {
        const msg = (raw && raw.data) || "WAQI search returned no results.";
        sendJson(res, waqiErrorStatus(msg), { error: "WAQI API: " + String(msg) });
        return;
      }

      sendJson(res, 200, { status: "ok", data: raw.data || [] }, "s-maxage=300, stale-while-revalidate=60");
    } else if (type === "uid") {
      const uid = String(query.uid || "").trim();
      if (!uid) {
        sendJson(res, 400, { error: "Parameter 'uid' is required for type=uid." });
        return;
      }

      const result = await fetchWaqi(`feed/@${encodeURIComponent(uid)}/`, token);
      if (!result.ok) {
        sendJson(res, result.status, { error: "WAQI API error: " + result.status });
        return;
      }

      const raw = result.data;
      if (!raw || raw.status !== "ok") {
        const msg = (raw && raw.data) || ("WAQI returned no data for station UID " + uid);
        sendJson(res, waqiErrorStatus(msg), { error: "WAQI API: " + String(msg) });
        return;
      }

      const normalized = normalizeStation(raw);
      if (!normalized || normalized.aqi == null) {
        sendJson(res, 502, { error: "Could not parse WAQI station data." });
        return;
      }

      sendJson(res, 200, { status: "ok", data: normalized }, "s-maxage=300, stale-while-revalidate=60");
    } else {
      sendJson(res, 400, { error: "Unsupported type. Allowed values: station, search, uid." });
    }
  } catch (err) {
    if (err && err.name === "AbortError") {
      sendJson(res, 504, { error: "WAQI API request timed out." });
      return;
    }
    sendJson(res, 502, { error: "Unable to reach WAQI API." });
  }
};
