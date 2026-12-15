"use strict";

// Hourly air-quality history for the 24h / 12h / 6h AQI trend chart.
const { supabase } = require("./supabase");
const { getJson } = require("./history-backfill");

const SOURCE = "Open-Meteo CAMS global (modelled)";
const AQI_STANDARD = "us_aqi";
const MEASUREMENT_TYPE = "modelled";
const HOUR_MS = 3600 * 1000;
const MAX_HOURS = 48;
const CONFLICT = "location_id,observed_at,aqi_source,aqi_standard,measurement_type";
const POLLUTANTS = {
  pm2_5: "pm2_5",
  pm10: "pm10",
  no2: "nitrogen_dioxide",
  so2: "sulphur_dioxide",
  o3: "ozone",
  co: "carbon_monoxide"
};
const ALLOWED_STANDARDS = new Set(["us_aqi", "european_aqi", "india_naqi"]);
const ALLOWED_TYPES = new Set(["modelled", "station"]);

const floorHour = (ms) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const round1 = (n) => Math.round(n * 10) / 10;
const usable = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;

/**
 * Parse Open-Meteo hourly arrays into normalized hourly entries up to `now`.
 * Returns chronological entries (oldest -> newest) covering at most `limitHours`.
 */
function parseHourly(hourly, now = Date.now(), limitHours = MAX_HOURS) {
  if (!hourly || !Array.isArray(hourly.time)) {
    throw new Error("Invalid hourly air-quality response.");
  }
  const latestMs = floorHour(now);
  const earliestMs = latestMs - (limitHours - 1) * HOUR_MS;
  const byTime = new Map();

  hourly.time.forEach((rawTime, i) => {
    const ts = Date.parse(String(rawTime).endsWith("Z") ? rawTime : rawTime + ":00Z");
    if (!Number.isFinite(ts) || ts > latestMs || ts < earliestMs) return;
    const rawAqi = hourly.us_aqi?.[i];
    if (!usable(rawAqi)) return;

    const entry = {
      observed_at: new Date(ts).toISOString(),
      aqi: Math.round(Number(rawAqi))
    };
    for (const [key, field] of Object.entries(POLLUTANTS)) {
      const val = hourly[field]?.[i];
      entry[key] = usable(val) ? round1(Number(val)) : null;
    }
    byTime.set(ts, entry);
  });

  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => entry);
}

async function fetchProviderHourly(location, now = Date.now()) {
  const url = "https://air-quality-api.open-meteo.com/v1/air-quality?" + new URLSearchParams({
    latitude: location.latitude,
    longitude: location.longitude,
    timezone: "UTC",
    past_days: "2",
    forecast_days: "1",
    domains: "cams_global",
    hourly: ["us_aqi", ...Object.values(POLLUTANTS)].join(",")
  });
  const body = await getJson(url);
  return parseHourly(body && body.hourly, now, MAX_HOURS);
}

function isMissingTableError(error) {
  const msg = String(error && error.message || "");
  return error && (error.status === 404 || error.code === "PGRST205" || error.code === "42P01" ||
    /hourly_air_quality/i.test(msg) && /does not exist|schema cache|not found/i.test(msg));
}

function isCompleteWindow(rows, hours, currentHourMs) {
  if (!Array.isArray(rows) || rows.length < hours) return false;
  const latestRowMs = Date.parse(rows.at(-1).observed_at);
  return Number.isFinite(latestRowMs) && latestRowMs >= currentHourMs;
}

function toDbRow(locationId, entry) {
  return {
    location_id: locationId,
    observed_at: entry.observed_at,
    aqi: entry.aqi,
    aqi_standard: AQI_STANDARD,
    aqi_source: SOURCE,
    measurement_type: MEASUREMENT_TYPE,
    pm2_5: entry.pm2_5,
    pm10: entry.pm10,
    no2: entry.no2,
    so2: entry.so2,
    o3: entry.o3,
    co: entry.co
  };
}

function formatHourRow(row) {
  return {
    observed_at: new Date(row.observed_at).toISOString(),
    aqi: Math.round(Number(row.aqi))
  };
}

async function readStoredWindow(locationId, fromIso, toIso, limit) {
  return supabase("hourly_air_quality", {
    query: {
      select: "observed_at,aqi",
      location_id: "eq." + locationId,
      aqi_source: "eq." + SOURCE,
      aqi_standard: "eq." + AQI_STANDARD,
      measurement_type: "eq." + MEASUREMENT_TYPE,
      and: `(observed_at.gte.${fromIso},observed_at.lte.${toIso})`,
      order: "observed_at.asc",
      limit: String(limit)
    }
  });
}

async function upsertHours(locationId, entries) {
  if (!entries.length) return;
  await supabase("hourly_air_quality", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    query: { on_conflict: CONFLICT },
    body: entries.map((entry) => toDbRow(locationId, entry))
  });
}

/**
 * Returns the latest `hours` (default 24) hourly AQI entries for a location.
 * Uses `hourly_air_quality` in Supabase when `persist` and `location.id` are provided,
 * backfilling missing recent hours from Open-Meteo CAMS.
 */
async function getHourlySeries(location, { hours = 24, refresh = false, persist = true, now = Date.now() } = {}) {
  const count = Math.max(1, Math.min(48, Number(hours) || 24));
  const currentHourMs = floorHour(now);
  const fromMs = currentHourMs - (count - 1) * HOUR_MS;
  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(currentHourMs).toISOString();

  const meta = {
    source: SOURCE,
    aqiStandard: "US AQI",
    aqiStandardCode: AQI_STANDARD,
    measurementType: MEASUREMENT_TYPE
  };

  if (persist && location.id) {
    try {
      const existing = await readStoredWindow(location.id, fromIso, toIso, count);
      if (!refresh && isCompleteWindow(existing, count, currentHourMs)) {
        return { ...meta, stored: true, fromDatabase: true, hours: existing.map(formatHourRow) };
      }

      const fetched = await fetchProviderHourly(location, now);
      if (fetched.length) {
        await upsertHours(location.id, fetched);
      }
      const updated = await readStoredWindow(location.id, fromIso, toIso, count);
      const rows = updated && updated.length
        ? updated.map(formatHourRow)
        : fetched.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow);
      return { ...meta, stored: true, fromDatabase: false, hours: rows };
    } catch (error) {
      if (!isMissingTableError(error) && error.code !== "not_configured" && error.code !== "network") {
        throw error;
      }
      // Fall back to transient provider fetch if table migration hasn't run yet.
      console.warn("Hourly AQI persistence unavailable, serving transient series:", error.code || error.status || error.message);
    }
  }

  const fetched = await fetchProviderHourly(location, now);
  return {
    ...meta,
    stored: false,
    fromDatabase: false,
    hours: fetched.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow)
  };
}

/**
 * Persist a single live AQI snapshot (e.g. CPCB Station or OpenAQ) truncated to its hour.
 */
async function recordObservation(locationId, input, now = Date.now()) {
  const aqi = Number(input && input.aqi);
  const aqiStandard = String(input && input.aqiStandard || "");
  const aqiSource = typeof (input && input.aqiSource) === "string" ? input.aqiSource.trim() : "";
  const measurementType = String(input && input.measurementType || "");
  const observedMs = Date.parse(input && input.observedAt || "");
  const hourMs = floorHour(Number.isFinite(observedMs) ? observedMs : now);

  if (!Number.isFinite(aqi) || aqi < 0 || aqi > 500) return { saved: false, reason: "invalid_aqi" };
  if (!ALLOWED_STANDARDS.has(aqiStandard)) return { saved: false, reason: "invalid_standard" };
  if (!aqiSource || aqiSource.length > 120) return { saved: false, reason: "invalid_source" };
  if (!ALLOWED_TYPES.has(measurementType)) return { saved: false, reason: "invalid_type" };
  if (hourMs > floorHour(now) + HOUR_MS || hourMs < now - 48 * HOUR_MS) return { saved: false, reason: "out_of_range" };

  const p = (input && input.pollutants) || {};
  const row = {
    location_id: locationId,
    observed_at: new Date(hourMs).toISOString(),
    aqi: round1(aqi),
    aqi_standard: aqiStandard,
    aqi_source: aqiSource,
    measurement_type: measurementType,
    pm2_5: usable(p.pm2_5) ? round1(Number(p.pm2_5)) : null,
    pm10: usable(p.pm10) ? round1(Number(p.pm10)) : null,
    no2: usable(p.no2) ? round1(Number(p.no2)) : null,
    so2: usable(p.so2) ? round1(Number(p.so2)) : null,
    o3: usable(p.o3) ? round1(Number(p.o3)) : null,
    co: usable(p.co) ? round1(Number(p.co)) : null
  };

  try {
    await supabase("hourly_air_quality", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      query: { on_conflict: CONFLICT },
      body: [row]
    });
    return { saved: true, observed_at: row.observed_at };
  } catch (error) {
    if (isMissingTableError(error) || error.code === "not_configured" || error.code === "network") {
      return { saved: false, reason: "unavailable" };
    }
    throw error;
  }
}

module.exports = {
  parseHourly,
  getHourlySeries,
  recordObservation,
  SOURCE,
  AQI_STANDARD,
  MEASUREMENT_TYPE
};
