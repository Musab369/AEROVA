"use strict";

// Hourly air-quality history for the 24h / 12h / 6h AQI trend chart.
// India (IN): CPCB station feed (India NAQI), accumulated in Supabase.
// Foreign (non-IN): OpenAQ v3 hourly station PM2.5 -> US AQI (with Open-Meteo CAMS fallback only if no OpenAQ station exists).
const { supabase } = require("./supabase");
const { getJson } = require("./history-backfill");

const CPCB_SOURCE = "India CPCB station feed";
const CPCB_STANDARD = "india_naqi";
const CPCB_URL = "https://api.dharun.dev/v1/air-quality";

const OPENAQ_SOURCE = "OpenAQ";
const OPENAQ_URL = "https://api.openaq.org/v3";

const CAMS_SOURCE = "Open-Meteo CAMS global (modelled)";
const US_STANDARD = "us_aqi";

const HOUR_MS = 3600 * 1000;
const MAX_HOURS = 48;
const OPENAQ_TIMEOUT_MS = 4500;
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
const MICROGRAM_UNITS = new Set(["µg/m³", "μg/m³", "ug/m3", "µg/m^3", "ug/m^3"]);

const floorHour = (ms) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const round1 = (n) => Math.round(n * 10) / 10;
const usable = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;

function aqiFromPm25(value) {
  const bp = [[0, 9, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150], [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 400], [325.5, 500.4, 401, 500]];
  const c = Math.floor(value * 10) / 10;
  const row = bp.find((b) => c <= b[1]) || bp[bp.length - 1];
  return Math.max(0, Math.min(500, Math.round(((row[3] - row[2]) / (row[1] - row[0])) * (c - row[0]) + row[2])));
}

function isIndiaLocation(location) {
  const code = String((location && (location.country_code || location.countryCode)) || "").trim().toUpperCase();
  const country = String((location && location.country) || "").trim().toLowerCase();
  return code === "IN" || country === "india";
}

function isMissingTableError(error) {
  const msg = String((error && error.message) || "");
  return error && (error.status === 404 || error.code === "PGRST205" || error.code === "42P01" ||
    (/hourly_air_quality/i.test(msg) && /does not exist|schema cache|not found/i.test(msg)));
}

function formatHourRow(row) {
  return {
    observed_at: new Date(row.observed_at).toISOString(),
    aqi: Math.round(Number(row.aqi))
  };
}

async function readStoredWindow(locationId, { source, standard, measurementType, fromIso, toIso, limit }) {
  return supabase("hourly_air_quality", {
    query: {
      select: "observed_at,aqi",
      location_id: "eq." + locationId,
      aqi_source: "eq." + source,
      aqi_standard: "eq." + standard,
      measurement_type: "eq." + measurementType,
      and: `(observed_at.gte.${fromIso},observed_at.lte.${toIso})`,
      order: "observed_at.asc",
      limit: String(limit)
    }
  });
}

async function upsertHours(locationId, entries, { source, standard, measurementType }) {
  if (!entries.length) return;
  await supabase("hourly_air_quality", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    query: { on_conflict: CONFLICT },
    body: entries.map((entry) => ({
      location_id: locationId,
      observed_at: entry.observed_at,
      aqi: entry.aqi,
      aqi_standard: standard,
      aqi_source: source,
      measurement_type: measurementType,
      pm2_5: entry.pm2_5 ?? null,
      pm10: entry.pm10 ?? null,
      no2: entry.no2 ?? null,
      so2: entry.so2 ?? null,
      o3: entry.o3 ?? null,
      co: entry.co ?? null
    }))
  });
}

/* ---- CPCB (India) ---- */
async function fetchCurrentCpcb(location, now = Date.now()) {
  const url = new URL(CPCB_URL);
  url.searchParams.set("near", location.latitude + "," + location.longitude);
  const body = await getJson(url.toString());
  const stations = body && Array.isArray(body.data) ? body.data : [];
  const station = stations.find((s) => s && usable(s.aqi));
  if (!station) return null;
  const parsedTime = station.updated ? Date.parse(station.updated) : NaN;
  const hourMs = floorHour(Number.isFinite(parsedTime) ? parsedTime : now);
  if (hourMs > floorHour(now) + HOUR_MS || hourMs < now - 48 * HOUR_MS) return null;
  return {
    observed_at: new Date(hourMs).toISOString(),
    aqi: Math.round(Number(station.aqi))
  };
}

async function getIndiaCpcbSeries(location, { count, fromIso, toIso, currentHourMs, refresh, persist, now }) {
  const meta = {
    source: CPCB_SOURCE,
    aqiStandard: "India AQI",
    aqiStandardCode: CPCB_STANDARD,
    measurementType: "station"
  };

  if (persist && location.id) {
    try {
      const existing = await readStoredWindow(location.id, {
        source: CPCB_SOURCE,
        standard: CPCB_STANDARD,
        measurementType: "station",
        fromIso,
        toIso,
        limit: count
      });
      const latestMs = existing && existing.length ? Date.parse(existing.at(-1).observed_at) : 0;
      if (!refresh && latestMs >= currentHourMs) {
        return { ...meta, stored: true, fromDatabase: true, hours: existing.map(formatHourRow) };
      }

      const current = await fetchCurrentCpcb(location, now).catch(() => null);
      if (current) {
        await upsertHours(location.id, [current], {
          source: CPCB_SOURCE,
          standard: CPCB_STANDARD,
          measurementType: "station"
        });
      }
      const updated = await readStoredWindow(location.id, {
        source: CPCB_SOURCE,
        standard: CPCB_STANDARD,
        measurementType: "station",
        fromIso,
        toIso,
        limit: count
      });
      const rows = updated && updated.length ? updated.map(formatHourRow) : (current ? [current] : []);
      return { ...meta, stored: true, fromDatabase: existing && existing.length > 0, hours: rows };
    } catch (error) {
      if (!isMissingTableError(error) && error.code !== "not_configured" && error.code !== "network") {
        throw error;
      }
      console.warn("CPCB hourly persistence unavailable, serving transient current hour:", error.code || error.status || error.message);
    }
  }

  const current = await fetchCurrentCpcb(location, now).catch(() => null);
  return { ...meta, stored: false, fromDatabase: false, hours: current ? [current] : [] };
}

/* ---- OpenAQ (Foreign) ---- */
async function fetchOpenAqJson(url, apiKey) {
  const response = await fetch(url, {
    headers: { "X-API-Key": apiKey },
    signal: AbortSignal.timeout(OPENAQ_TIMEOUT_MS)
  });
  if (!response.ok) {
    const error = new Error("OpenAQ returned HTTP " + response.status);
    error.providerStatus = response.status;
    throw error;
  }
  return response.json();
}

function parseOpenAqHours(results, now = Date.now(), limitHours = MAX_HOURS) {
  if (!Array.isArray(results)) return [];
  const latestMs = floorHour(now);
  const earliestMs = latestMs - (limitHours - 1) * HOUR_MS;
  const byTime = new Map();

  for (const item of results) {
    if (!item || !usable(item.value)) continue;
    const rawTime = item.period && (
      (item.period.datetimeTo && item.period.datetimeTo.utc) ||
      (item.period.datetimeFrom && item.period.datetimeFrom.utc)
    );
    const ts = rawTime ? Date.parse(rawTime) : NaN;
    if (!Number.isFinite(ts)) continue;
    const hourMs = floorHour(ts);
    if (hourMs > latestMs || hourMs < earliestMs) continue;
    const pm25 = Number(item.value);
    byTime.set(hourMs, {
      observed_at: new Date(hourMs).toISOString(),
      aqi: aqiFromPm25(pm25),
      pm2_5: round1(pm25)
    });
  }

  return [...byTime.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, entry]) => entry);
}

function isPm25Sensor(sensor) {
  const param = sensor && sensor.parameter;
  const name = String((param && (param.name || param.displayName)) || "").toLowerCase().replace(/[._\s-]/g, "");
  const unit = String((param && param.units) || "").trim();
  return (name === "pm25" || name === "pm2p5") && MICROGRAM_UNITS.has(unit);
}

async function fetchOpenAqHourly(location, now = Date.now()) {
  const apiKey = String(process.env.OPENAQ_API_KEY || "").trim();
  if (!apiKey) return [];

  const locUrl = new URL(OPENAQ_URL + "/locations");
  locUrl.searchParams.set("coordinates", location.latitude + "," + location.longitude);
  locUrl.searchParams.set("radius", "25000");
  locUrl.searchParams.set("limit", "20");
  locUrl.searchParams.set("page", "1");

  const body = await fetchOpenAqJson(locUrl.toString(), apiKey);
  const cutoffMs = now - 48 * HOUR_MS;
  const candidates = (body && body.results || [])
    .map((loc) => {
      const sensor = (loc && Array.isArray(loc.sensors) ? loc.sensors : []).find(isPm25Sensor);
      if (!sensor || !sensor.id) return null;
      const lastMs = loc.datetimeLast && loc.datetimeLast.utc ? Date.parse(loc.datetimeLast.utc) : 0;
      const distance = Number.isFinite(Number(loc.distance)) ? Number(loc.distance) : 999999;
      return { sensorId: sensor.id, fresh: lastMs >= cutoffMs, distance };
    })
    .filter(Boolean)
    .sort((a, b) => (b.fresh - a.fresh) || (a.distance - b.distance))
    .slice(0, 4);

  if (!candidates.length) return [];

  const fromIso = new Date(floorHour(now) - (MAX_HOURS - 1) * HOUR_MS).toISOString();
  const toIso = new Date(now).toISOString();

  for (const candidate of candidates) {
    try {
      const hoursUrl = new URL(OPENAQ_URL + "/sensors/" + encodeURIComponent(candidate.sensorId) + "/hours");
      hoursUrl.searchParams.set("datetime_from", fromIso);
      hoursUrl.searchParams.set("datetime_to", toIso);
      hoursUrl.searchParams.set("limit", "48");
      const data = await fetchOpenAqJson(hoursUrl.toString(), apiKey);
      const parsed = parseOpenAqHours(data && data.results, now, MAX_HOURS);
      if (parsed.length) return parsed;
    } catch (_) {
      // try next nearby OpenAQ station
    }
  }
  return [];
}

/* ---- Open-Meteo CAMS fallback (only for foreign locations without OpenAQ stations) ---- */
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

async function fetchCamsHourly(location, now = Date.now()) {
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

async function getForeignSeries(location, { count, fromMs, fromIso, toIso, currentHourMs, refresh, persist, now }) {
  const openAqMeta = {
    source: OPENAQ_SOURCE,
    aqiStandard: "US AQI",
    aqiStandardCode: US_STANDARD,
    measurementType: "station"
  };

  if (persist && location.id) {
    try {
      const storedAq = await readStoredWindow(location.id, {
        source: OPENAQ_SOURCE,
        standard: US_STANDARD,
        measurementType: "station",
        fromIso,
        toIso,
        limit: count
      });
      const latestAqMs = storedAq && storedAq.length ? Date.parse(storedAq.at(-1).observed_at) : 0;
      if (!refresh && storedAq && storedAq.length >= Math.min(count, 6) && latestAqMs >= currentHourMs - HOUR_MS) {
        return { ...openAqMeta, stored: true, fromDatabase: true, hours: storedAq.map(formatHourRow) };
      }

      const openAqHours = await fetchOpenAqHourly(location, now).catch(() => []);
      if (openAqHours.length) {
        await upsertHours(location.id, openAqHours, {
          source: OPENAQ_SOURCE,
          standard: US_STANDARD,
          measurementType: "station"
        });
        const updated = await readStoredWindow(location.id, {
          source: OPENAQ_SOURCE,
          standard: US_STANDARD,
          measurementType: "station",
          fromIso,
          toIso,
          limit: count
        });
        const rows = updated && updated.length
          ? updated.map(formatHourRow)
          : openAqHours.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow);
        return { ...openAqMeta, stored: true, fromDatabase: false, hours: rows };
      }

      if (storedAq && storedAq.length) {
        return { ...openAqMeta, stored: true, fromDatabase: true, hours: storedAq.map(formatHourRow) };
      }

      // Fallback to Open-Meteo CAMS only when no OpenAQ station hours exist nearby
      const storedCams = await readStoredWindow(location.id, {
        source: CAMS_SOURCE,
        standard: US_STANDARD,
        measurementType: "modelled",
        fromIso,
        toIso,
        limit: count
      });
      const latestCamsMs = storedCams && storedCams.length ? Date.parse(storedCams.at(-1).observed_at) : 0;
      const camsMeta = {
        source: CAMS_SOURCE,
        aqiStandard: "US AQI",
        aqiStandardCode: US_STANDARD,
        measurementType: "modelled"
      };
      if (!refresh && storedCams && storedCams.length >= count && latestCamsMs >= currentHourMs) {
        return { ...camsMeta, stored: true, fromDatabase: true, hours: storedCams.map(formatHourRow) };
      }
      const camsHours = await fetchCamsHourly(location, now);
      if (camsHours.length) {
        await upsertHours(location.id, camsHours, {
          source: CAMS_SOURCE,
          standard: US_STANDARD,
          measurementType: "modelled"
        });
      }
      const updatedCams = await readStoredWindow(location.id, {
        source: CAMS_SOURCE,
        standard: US_STANDARD,
        measurementType: "modelled",
        fromIso,
        toIso,
        limit: count
      });
      const rows = updatedCams && updatedCams.length
        ? updatedCams.map(formatHourRow)
        : camsHours.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow);
      return { ...camsMeta, stored: true, fromDatabase: false, hours: rows };
    } catch (error) {
      if (!isMissingTableError(error) && error.code !== "not_configured" && error.code !== "network") {
        throw error;
      }
      console.warn("Foreign hourly AQI persistence unavailable, serving transient series:", error.code || error.status || error.message);
    }
  }

  const openAqHours = await fetchOpenAqHourly(location, now).catch(() => []);
  if (openAqHours.length) {
    return {
      ...openAqMeta,
      stored: false,
      fromDatabase: false,
      hours: openAqHours.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow)
    };
  }

  const camsHours = await fetchCamsHourly(location, now);
  return {
    source: CAMS_SOURCE,
    aqiStandard: "US AQI",
    aqiStandardCode: US_STANDARD,
    measurementType: "modelled",
    stored: false,
    fromDatabase: false,
    hours: camsHours.filter((e) => Date.parse(e.observed_at) >= fromMs).map(formatHourRow)
  };
}

/**
 * Returns hourly AQI entries for a location:
 * - India (IN): CPCB station feed (India AQI) stored in `hourly_air_quality`
 * - Foreign: OpenAQ v3 hourly station data (US AQI), with CAMS fallback only if no OpenAQ station exists
 */
async function getHourlySeries(location, { hours = 24, refresh = false, persist = true, now = Date.now() } = {}) {
  const count = Math.max(1, Math.min(48, Number(hours) || 24));
  const currentHourMs = floorHour(now);
  const fromMs = currentHourMs - (count - 1) * HOUR_MS;
  const fromIso = new Date(fromMs).toISOString();
  const toIso = new Date(currentHourMs).toISOString();

  if (isIndiaLocation(location)) {
    return getIndiaCpcbSeries(location, { count, fromIso, toIso, currentHourMs, refresh, persist, now });
  }
  return getForeignSeries(location, { count, fromMs, fromIso, toIso, currentHourMs, refresh, persist, now });
}

/**
 * Persist a single live AQI snapshot truncated to its hour.
 */
async function recordObservation(locationId, input, now = Date.now()) {
  const aqi = Number(input && input.aqi);
  const aqiStandard = String((input && input.aqiStandard) || "");
  const aqiSource = typeof (input && input.aqiSource) === "string" ? input.aqiSource.trim() : "";
  const measurementType = String((input && input.measurementType) || "");
  const observedMs = Date.parse((input && input.observedAt) || "");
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
  parseOpenAqHours,
  aqiFromPm25,
  getHourlySeries,
  recordObservation,
  CPCB_SOURCE,
  CPCB_STANDARD,
  OPENAQ_SOURCE,
  CAMS_SOURCE,
  US_STANDARD
};
