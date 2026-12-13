"use strict";

// Daily temperature history from ERA5 reanalysis (modelled, not station records).
const { backfill, planRanges, rangesBetween, getJson, iso, DAY } = require("./history-backfill");

const SOURCE = "Open-Meteo ERA5 (reanalysis)";
const YEARS_BACK = 10;
const DELAY_DAYS = 6;                 // ERA5 is published about 5 days late

function yearRanges(now = Date.now()) {
  return rangesBetween((new Date(now).getUTCFullYear() - YEARS_BACK) + "-01-01", iso(now - DELAY_DAYS * DAY));
}

async function fetchDays(location, from, to) {
  const { daily } = await getJson("https://archive-api.open-meteo.com/v1/archive?" + new URLSearchParams({
    latitude: location.latitude, longitude: location.longitude, timezone: location.timezone,
    start_date: from, end_date: to, daily: "temperature_2m_max,temperature_2m_min", models: "era5_seamless"
  }));
  if (!daily || !Array.isArray(daily.time)) throw new Error("Invalid weather history response.");
  // Days without both values are skipped, never filled in.
  return daily.time.map((date, i) => ({ date, max: daily.temperature_2m_max?.[i], min: daily.temperature_2m_min?.[i] }))
    .filter((d) => Number.isFinite(d.max) && Number.isFinite(d.min));
}

const SET = {
  dataset: "weather", source: SOURCE, table: "daily_weather",
  conflict: "location_id,observation_date,data_source",
  ranges: yearRanges, fetchDays,
  toRow: (location, d) => ({
    location_id: location.id, observation_date: d.date, temperature_max: d.max, temperature_min: d.min,
    temperature_unit: "celsius", data_source: SOURCE, is_modelled: true
  })
};

module.exports = {
  backfillStep: (location) => backfill(SET, location),
  plan: (rows, now = Date.now()) => planRanges(yearRanges(now), rows, now),
  yearRanges, SOURCE
};
