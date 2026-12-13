"use strict";

// Temperature backfill: one calendar year per call, newest first, only missing dates.
const { supabase } = require("./supabase");

const SOURCE = "Open-Meteo ERA5 (reanalysis)";
const YEARS_BACK = 10;
const DELAY_DAYS = 6;                 // ERA5 is published about 5 days late
const LEASE_MS = 60 * 1000;           // a crashed fetch can be retried after this
const RETRY_FAILED_MS = 5 * 60 * 1000;
const DAY = 86400000;

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const nextDay = (date) => iso(Date.parse(date) + DAY);

/** Year-sized ranges from today back to 1 January, YEARS_BACK years ago. */
function yearRanges(now = Date.now()) {
  const latest = iso(now - DELAY_DAYS * DAY);
  const ranges = [];
  for (let y = Number(latest.slice(0, 4)); y >= new Date(now).getUTCFullYear() - YEARS_BACK; y--) {
    ranges.push({ start: y + "-01-01", end: y + "-12-31" < latest ? y + "-12-31" : latest });
  }
  return ranges;
}

function plan(rows, now = Date.now()) {
  const byStart = new Map(rows.map((r) => [r.start_date, r]));
  const todo = [], blocked = [];
  for (const range of yearRanges(now)) {
    const row = byStart.get(range.start);
    if (!row) { todo.push({ ...range, from: range.start }); continue; }
    if (row.status === "complete") {
      if (row.end_date < range.end) todo.push({ ...range, from: nextDay(row.end_date), row });
      continue;
    }
    const wait = (row.status === "fetching" ? LEASE_MS : RETRY_FAILED_MS) - (now - Date.parse(row.updated_at));
    if (wait > 0) blocked.push(wait);
    else todo.push({ ...range, from: range.start, row });
  }
  return { todo, blocked };
}

const filterFor = (id, start) => ({
  location_id: "eq." + id, dataset: "eq.weather", source: "eq." + SOURCE, start_date: "eq." + start
});

/** Marks a range as ours. Returns false if another request got there first. */
async function claim(id, job) {
  const rows = job.row
    ? await supabase("history_coverage", {
        method: "PATCH", prefer: "return=representation",
        query: { ...filterFor(id, job.start), updated_at: "eq." + job.row.updated_at },
        body: { status: "fetching", attempts: job.row.attempts + 1, last_error: null }
      })
    : await supabase("history_coverage", {
        method: "POST", prefer: "resolution=ignore-duplicates,return=representation",
        body: { location_id: id, dataset: "weather", source: SOURCE, start_date: job.start, end_date: job.start, status: "fetching" }
      });
  return !!(rows && rows.length);
}

async function fetchDays(location, from, to) {
  const url = "https://archive-api.open-meteo.com/v1/archive?" + new URLSearchParams({
    latitude: location.latitude, longitude: location.longitude, timezone: location.timezone,
    start_date: from, end_date: to, daily: "temperature_2m_max,temperature_2m_min", models: "era5_seamless"
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const error = new Error("Weather history provider returned HTTP " + response.status);
    error.providerStatus = response.status;
    throw error;
  }
  const { daily } = await response.json();
  if (!daily || !Array.isArray(daily.time)) throw new Error("Invalid weather history response.");
  // Days without both values are skipped, never filled in.
  return daily.time.map((date, i) => ({ date, max: daily.temperature_2m_max?.[i], min: daily.temperature_2m_min?.[i] }))
    .filter((d) => Number.isFinite(d.max) && Number.isFinite(d.min));
}

async function runJob(location, job) {
  const filter = filterFor(location.id, job.start);
  try {
    const days = await fetchDays(location, job.from, job.end);
    if (!days.length) throw new Error("Provider returned no values.");
    await supabase("daily_weather", {
      method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      query: { on_conflict: "location_id,observation_date,data_source" },
      body: days.map((d) => ({
        location_id: location.id, observation_date: d.date, temperature_max: d.max, temperature_min: d.min,
        temperature_unit: "celsius", data_source: SOURCE, is_modelled: true
      }))
    });
    await supabase("history_coverage", {
      method: "PATCH", query: filter,
      body: { status: "complete", end_date: days.at(-1).date, last_error: null }
    });
    return days.length;
  } catch (error) {
    await supabase("history_coverage", {
      method: "PATCH", query: filter, body: { status: "failed", last_error: String(error.message).slice(0, 200) }
    }).catch(() => {});
    throw error;
  }
}

/** Fetches at most one range. state: "complete" | "partial" | "waiting". */
async function backfillStep(location) {
  const rows = await supabase("history_coverage", { query: {
    select: "start_date,end_date,status,attempts,updated_at",
    location_id: "eq." + location.id, dataset: "eq.weather", source: "eq." + SOURCE
  } });
  const { todo, blocked } = plan(rows || []);
  for (const job of todo) {
    if (!(await claim(location.id, job))) continue;
    const added = await runJob(location, job);
    const remaining = todo.length - 1 + blocked.length;
    return { state: remaining ? "partial" : "complete", added, remaining };
  }
  const remaining = todo.length + blocked.length;
  if (!remaining) return { state: "complete", added: 0, remaining: 0 };
  return { state: "waiting", added: 0, remaining, retryAfter: Math.ceil(Math.min(LEASE_MS, ...blocked) / 1000) };
}

module.exports = { backfillStep, plan, yearRanges, SOURCE };
