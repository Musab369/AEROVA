"use strict";

// Daily air-quality history from CAMS global (modelled). US AQI only, never India AQI.
const { backfill, rangesBetween, getJson, iso, DAY } = require("./history-backfill");

const SOURCE = "Open-Meteo CAMS global (modelled)";
const FIRST_DATE = "2022-08-05";      // start of global us_aqi data
const DELAY_DAYS = 2;                 // only finished days
const MIN_HOURS = 18;                 // fewer hourly AQI values = no daily record
const POLLUTANTS = { pm2_5: "pm2_5", pm10: "pm10", no2: "nitrogen_dioxide", so2: "sulphur_dioxide", o3: "ozone", co: "carbon_monoxide" };

const yearRanges = (now = Date.now()) => rangesBetween(FIRST_DATE, iso(now - DELAY_DAYS * DAY));
const round = (n) => Math.round(n * 10) / 10;
const usable = (v) => Number.isFinite(v) && v >= 0;
const mean = (list) => (list.length ? round(list.reduce((a, b) => a + b, 0) / list.length) : null);

/** Hourly arrays (local time) -> one record per day with enough AQI values. */
function toDays(hourly) {
  const days = new Map();
  hourly.time.forEach((time, i) => {
    const date = time.slice(0, 10);
    if (!days.has(date)) days.set(date, { aqi: [], ...Object.fromEntries(Object.keys(POLLUTANTS).map((k) => [k, []])) });
    const day = days.get(date);
    if (usable(hourly.us_aqi?.[i])) day.aqi.push(hourly.us_aqi[i]);
    for (const [key, name] of Object.entries(POLLUTANTS)) if (usable(hourly[name]?.[i])) day[key].push(hourly[name][i]);
  });
  return [...days].filter(([, d]) => d.aqi.length >= MIN_HOURS).map(([date, d]) => ({
    date, max: round(Math.max(...d.aqi)), min: round(Math.min(...d.aqi)), average: mean(d.aqi), hours: d.aqi.length,
    // A pollutant with too few values stays empty rather than being averaged from a fraction of a day.
    ...Object.fromEntries(Object.keys(POLLUTANTS).map((k) => [k, d[k].length >= MIN_HOURS ? mean(d[k]) : null]))
  }));
}

async function fetchDays(location, from, to) {
  const { hourly } = await getJson("https://air-quality-api.open-meteo.com/v1/air-quality?" + new URLSearchParams({
    latitude: location.latitude, longitude: location.longitude, timezone: location.timezone,
    start_date: from, end_date: to, domains: "cams_global", hourly: ["us_aqi", ...Object.values(POLLUTANTS)].join(",")
  }));
  if (!hourly || !Array.isArray(hourly.time)) throw new Error("Invalid air-quality history response.");
  return toDays(hourly);
}

const SET = {
  dataset: "air_quality", source: SOURCE, table: "daily_air_quality",
  conflict: "location_id,observation_date,aqi_source,aqi_standard,measurement_type",
  ranges: yearRanges, fetchDays,
  toRow: (location, d) => ({
    location_id: location.id, observation_date: d.date,
    aqi_max: d.max, aqi_min: d.min, aqi_average: d.average, aqi_standard: "us_aqi", aqi_source: SOURCE,
    pm2_5: d.pm2_5, pm10: d.pm10, no2: d.no2, so2: d.so2, o3: d.o3, co: d.co,
    measurement_type: "modelled", sample_hours: d.hours
  })
};

module.exports = { backfillStep: (location) => backfill(SET, location), yearRanges, toDays, SOURCE };
