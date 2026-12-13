"use strict";

// Global model AQI and OpenAQ v3 station proxy. No provider credentials reach the browser.
const MODEL_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";
const OPENAQ_URL = "https://api.openaq.org/v3";
const MODEL_TIMEOUT_MS = 8500;
const OPENAQ_TIMEOUT_MS = 2500;
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();
const VARIABLES = ["us_aqi", "european_aqi", "pm2_5", "pm10", "carbon_monoxide", "nitrogen_dioxide", "sulphur_dioxide", "ozone"];

function send(res, status, body, cacheControl = "no-store") {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheControl);
  res.end(JSON.stringify(body));
}
function queryOf(req) { return req.query || Object.fromEntries(new URL(req.url || "/", "http://localhost").searchParams.entries()); }
function coordsOf(q) {
  if (q.lat == null || q.lon == null || q.lat === "" || q.lon === "") return { error: "Provide latitude and longitude." };
  const lat = Number(q.lat), lon = Number(q.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return { error: "Coordinates must be valid WGS84 latitude and longitude." };
  return { lat, lon };
}
async function fetchJson(url, headers = {}, timeoutMs = MODEL_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) { const error = new Error("Provider returned HTTP " + response.status); error.status = response.status; throw error; }
    return body;
  } finally { clearTimeout(timer); }
}
function category(aqi, standard) {
  if (!Number.isFinite(aqi)) return null;
  if (standard === "european_aqi") return aqi <= 20 ? "Good" : aqi <= 40 ? "Fair" : aqi <= 60 ? "Moderate" : aqi <= 80 ? "Poor" : "Very poor";
  return aqi <= 50 ? "Good" : aqi <= 100 ? "Moderate" : aqi <= 150 ? "Unhealthy for sensitive groups" : aqi <= 200 ? "Unhealthy" : aqi <= 300 ? "Very unhealthy" : "Hazardous";
}
function aqiFromPm25(value) {
  const bp = [[0,9,0,50],[9.1,35.4,51,100],[35.5,55.4,101,150],[55.5,125.4,151,200],[125.5,225.4,201,300],[225.5,325.4,301,400],[325.5,500.4,401,500]];
  const c = Math.floor(value * 10) / 10;
  const row = bp.find((b) => c <= b[1]) || bp[bp.length - 1];
  return Math.max(0, Math.min(500, Math.round((row[3]-row[2])/(row[1]-row[0])*(c-row[0])+row[2])));
}
function pollutantKey(name) {
  const p = String(name || "").toLowerCase().replace(/[._\s-]/g, "");
  return ({ pm25: "pm2_5", pm2p5: "pm2_5", pm10: "pm10", co: "co", carbonmonoxide: "co", no2: "no2", nitrogendioxide: "no2", so2: "so2", sulfurdioxide: "so2", sulphurdioxide: "so2", o3: "o3", ozone: "o3" })[p] || p;
}
async function stationList(lat, lon, apiKey) {
  if (!apiKey) return [];
  const u = new URL(OPENAQ_URL + "/locations");
  u.searchParams.set("coordinates", lat + "," + lon); u.searchParams.set("radius", "25000"); u.searchParams.set("limit", "30"); u.searchParams.set("page", "1");
  const body = await fetchJson(u, { "X-API-Key": apiKey }, OPENAQ_TIMEOUT_MS);
  const locations = (body && body.results || []).filter((x) => x && x.id && x.coordinates && Number.isFinite(Number(x.coordinates.latitude)) && Number.isFinite(Number(x.coordinates.longitude)));
  const readings = await Promise.all(locations.slice(0, 12).map(async (loc) => {
    try {
      const latest = await fetchJson(OPENAQ_URL + "/locations/" + encodeURIComponent(loc.id) + "/latest", { "X-API-Key": apiKey }, OPENAQ_TIMEOUT_MS);
      const sensors = new Map((loc.sensors || []).map((s) => [Number(s.id), s]));
      const measurements = (latest && latest.results || []).map((m) => {
        const sensor = sensors.get(Number(m.sensorsId || m.sensorId));
        const parameter = sensor && sensor.parameter;
        return { parameter: parameter && (parameter.name || parameter.displayName), value: Number(m.value), unit: parameter && parameter.units, observedAt: m.datetime && (m.datetime.utc || m.datetime.local) || m.period && m.period.datetimeTo && (m.period.datetimeTo.utc || m.period.datetimeTo.local) };
      }).filter((m) => m.parameter && Number.isFinite(m.value));
      const pm = measurements.find((m) => pollutantKey(m.parameter) === "pm2_5" && ["µg/m³", "μg/m³", "ug/m3"].includes(m.unit));
      const aqi = pm ? aqiFromPm25(pm.value) : null;
      return { id: loc.id, name: loc.name || "Monitoring station", latitude: Number(loc.coordinates.latitude), longitude: Number(loc.coordinates.longitude), measurements, aqi, aqiStandard: aqi == null ? null : "US AQI estimated from station PM2.5", category: aqi == null ? null : category(aqi, "us_aqi"), dataType: "monitoring-station", provider: "OpenAQ" };
    } catch (_) { return null; }
  }));
  return readings.filter(Boolean);
}
async function modelReading(lat, lon) {
  const u = new URL(MODEL_URL);
  u.searchParams.set("latitude", lat); u.searchParams.set("longitude", lon); u.searchParams.set("hourly", VARIABLES.join(",")); u.searchParams.set("timezone", "UTC"); u.searchParams.set("past_days", "1"); u.searchParams.set("forecast_days", "1");
  const body = await fetchJson(u);
  const times = body.hourly && body.hourly.time;
  if (!Array.isArray(times) || !times.length) throw new Error("Model provider returned no timestamped values.");
  const now = Date.now();
  let index = -1;
  for (let i = times.length - 1; i >= 0; i--) if (Number.isFinite(new Date(times[i] + ":00Z").getTime()) && new Date(times[i] + ":00Z").getTime() <= now) { index = i; break; }
  if (index < 0) throw new Error("Model provider returned no current or past observation.");
  const vals = body.hourly;
  const aqis = { us_aqi: vals.us_aqi && vals.us_aqi[index], european_aqi: vals.european_aqi && vals.european_aqi[index] };
  const standard = Number.isFinite(Number(aqis.us_aqi)) ? "US AQI" : "European AQI";
  const aqi = Number.isFinite(Number(aqis.us_aqi)) ? Number(aqis.us_aqi) : Number(aqis.european_aqi);
  if (!Number.isFinite(aqi)) throw new Error("Model provider returned no AQI for the current hour.");
  return { location: null, latitude: Number(body.latitude), longitude: Number(body.longitude), aqi, aqiStandard: standard, category: category(aqi, standard === "US AQI" ? "us_aqi" : "european_aqi"), pollutants: { pm2_5: vals.pm2_5 && vals.pm2_5[index], pm10: vals.pm10 && vals.pm10[index], co: vals.carbon_monoxide && vals.carbon_monoxide[index], no2: vals.nitrogen_dioxide && vals.nitrogen_dioxide[index], so2: vals.sulphur_dioxide && vals.sulphur_dioxide[index], o3: vals.ozone && vals.ozone[index] }, pollutantUnits: { pm2_5: "µg/m³", pm10: "µg/m³", co: "µg/m³", no2: "µg/m³", so2: "µg/m³", o3: "µg/m³" }, dataProvider: "Open-Meteo CAMS", dataType: "model-based", observationTime: new Date(times[index] + ":00Z").toISOString() };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS"); res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "GET") return send(res, 405, { error: "Method not allowed. Use GET." });
  const q = queryOf(req), coords = coordsOf(q);
  if (coords.error) return send(res, 400, { error: coords.error });
  const { lat, lon } = coords, type = String(q.type || "model");
  const key = type + ":" + lat.toFixed(3) + ":" + lon.toFixed(3);
  const previous = cache.get(key);
  const forceRefresh = String(q.refresh || "") === "1";
  if (!forceRefresh && previous && Date.now() - previous.cachedAt < CACHE_MS) return send(res, 200, previous.body, "public, s-maxage=300, stale-while-revalidate=600");
  try {
    if (type === "stations") {
      const stations = await stationList(lat, lon, (process.env.OPENAQ_API_KEY || "").trim());
      const body = { status: "ok", stations, dataProvider: "OpenAQ", dataType: "monitoring-station" };
      cache.set(key, { body, cachedAt: Date.now() }); return send(res, 200, body, forceRefresh ? "no-store" : "public, s-maxage=300, stale-while-revalidate=600");
    }
    if (type !== "model" && type !== "hybrid") return send(res, 400, { error: "type must be model, stations, or hybrid." });
    let stations = [];
    if (type === "hybrid") {
      try { stations = await stationList(lat, lon, (process.env.OPENAQ_API_KEY || "").trim()); }
      catch (stationError) { console.warn("OpenAQ lookup failed; trying Open-Meteo fallback:", stationError && stationError.message); stations = []; }
    }
    const station = stations.find((s) => {
      const pm = s.measurements.find((m) => pollutantKey(m.parameter) === "pm2_5");
      return s.aqi != null && pm && pm.observedAt && Number.isFinite(new Date(pm.observedAt).getTime()) && Date.now() - new Date(pm.observedAt).getTime() < 3 * 60 * 60 * 1000;
    });
    const reading = station ? { location: station.name, latitude: station.latitude, longitude: station.longitude, aqi: station.aqi, aqiStandard: station.aqiStandard, category: station.category, pollutants: Object.fromEntries(station.measurements.map((m) => [pollutantKey(m.parameter), m.value])), pollutantUnits: Object.fromEntries(station.measurements.map((m) => [pollutantKey(m.parameter), m.unit])), dataProvider: "OpenAQ", dataType: "monitoring-station", observationTime: station.measurements.find((m) => pollutantKey(m.parameter) === "pm2_5").observedAt, stationName: station.name } : await modelReading(lat, lon);
    if (!reading.location && stations.length) reading.location = stations[0].name;
    reading.lastSuccessfulUpdate = new Date().toISOString();
    const body = { status: "ok", ...reading, stations: type === "hybrid" ? stations : undefined };
    cache.set(key, { body, cachedAt: Date.now() }); return send(res, 200, body, forceRefresh ? "no-store" : "public, s-maxage=300, stale-while-revalidate=600");
  } catch (err) {
    console.error("Global air-quality provider failure:", err && err.message);
    if (previous) return send(res, 200, { ...previous.body, stale: true, cacheFallback: true }, "no-store");
    if (err && err.name === "AbortError") return send(res, 504, { error: "Global air-quality provider timed out." });
    return send(res, err.status === 429 ? 503 : 502, { error: "Global air-quality provider is unavailable." });
  }
};
