"use strict";

// Pure calculations over stored daily rows. Rows must be sorted by date.
const { SCHEMES, DEFAULT_SCHEME, seasonOf, seasonLength, daysInMonth } = require("./seasons");

const round = (n) => Math.round(n * 10) / 10;
const num = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const values = (rows, pick) => rows.map(pick).filter((v) => v !== null);
const average = (list) => (list.length ? round(list.reduce((a, b) => a + b, 0) / list.length) : null);

/** First date wins a tie. */
function extreme(rows, column, better) {
  let best = null;
  for (const row of rows) {
    const value = num(row[column]);
    if (value !== null && (!best || better(value, best.value))) best = { value, date: row.observation_date };
  }
  return best;
}

function usCategory(aqi) {
  return aqi <= 50 ? "Good" : aqi <= 100 ? "Moderate" : aqi <= 150 ? "Unhealthy for sensitive groups" :
    aqi <= 200 ? "Unhealthy" : aqi <= 300 ? "Very unhealthy" : "Hazardous";
}

const DATASETS = {
  temperature(rows) {
    return {
      days: rows.length,
      highest: extreme(rows, "temperature_max", (a, b) => a > b),
      lowest: extreme(rows, "temperature_min", (a, b) => a < b),
      averageMax: average(values(rows, (r) => num(r.temperature_max))),
      averageMin: average(values(rows, (r) => num(r.temperature_min))),
      // midpoint of daily max and min, not an hourly mean
      average: average(values(rows, (r) => (num(r.temperature_max) === null || num(r.temperature_min) === null
        ? null : (num(r.temperature_max) + num(r.temperature_min)) / 2)))
    };
  },
  airQuality(rows) {
    const withCategory = (record) => record && { ...record, category: usCategory(record.value) };
    return {
      days: rows.length,
      highest: withCategory(extreme(rows, "aqi_max", (a, b) => a > b)),
      lowest: withCategory(extreme(rows, "aqi_min", (a, b) => a < b)),
      average: average(values(rows, (r) => num(r.aqi_average)))
    };
  }
};

function groupBy(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row.observation_date);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups];
}

const withCoverage = (summary, expectedDays) => ({ ...summary, expectedDays, complete: summary.days === expectedDays });

function yearly(kind, rows) {
  return groupBy(rows, (d) => d.slice(0, 4)).map(([y, list]) => {
    const year = Number(y);
    return { year, ...withCoverage(DATASETS[kind](list), daysInMonth(year, 2) === 29 ? 366 : 365) };
  });
}

function seasonal(kind, rows, scheme = SCHEMES[DEFAULT_SCHEME]) {
  return groupBy(rows, (d) => { const s = seasonOf(d, scheme); return s.year + "|" + s.key; }).map(([key, list]) => {
    const season = seasonOf(list[0].observation_date, scheme);
    return { year: season.year, season: season.key, label: season.label,
      ...withCoverage(DATASETS[kind](list), seasonLength(season, season.year)) };
  });
}

/** Calendar months across all stored years, e.g. every January together. */
function monthly(kind, rows) {
  return groupBy(rows, (d) => Number(d.slice(5, 7))).sort((a, b) => a[0] - b[0])
    .map(([month, list]) => ({ month, ...DATASETS[kind](list) }));
}

/** With a season, `year` means the season year (Winter 2026 starts December 2025). */
function filterRows(rows, { year, season }) {
  return rows.filter((row) => {
    const s = seasonOf(row.observation_date);
    if (season) return s.key === season && (!year || s.year === year);
    return !year || Number(row.observation_date.slice(0, 4)) === year;
  });
}

module.exports = { DATASETS, yearly, seasonal, monthly, filterRows };
