"use strict";

// Shared backfill engine: one year-sized range per call, newest first, only missing dates.
const { supabase } = require("./supabase");

const LEASE_MS = 60 * 1000;           // a crashed fetch can be retried after this
const RETRY_FAILED_MS = 5 * 60 * 1000;
const DAY = 86400000;
const SETTLED_DAYS = 30;              // gaps older than this are treated as permanent

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const nextDay = (date) => iso(Date.parse(date) + DAY);

/** Calendar-year ranges between first and latest (YYYY-MM-DD), newest first. */
function rangesBetween(first, latest) {
  const ranges = [];
  for (let y = Number(latest.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) {
    const start = y + "-01-01" > first ? y + "-01-01" : first;
    ranges.push({ start, end: y + "-12-31" < latest ? y + "-12-31" : latest });
  }
  return ranges;
}

function planRanges(ranges, rows, now = Date.now()) {
  const byStart = new Map(rows.map((r) => [r.start_date, r]));
  const todo = [], blocked = [];
  for (const range of ranges) {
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

const filterFor = (set, id, start) => ({
  location_id: "eq." + id, dataset: "eq." + set.dataset, source: "eq." + set.source, start_date: "eq." + start
});

/** Marks a range as ours. Returns false if another request got there first. */
async function claim(set, id, job) {
  const rows = job.row
    ? await supabase("history_coverage", {
        method: "PATCH", prefer: "return=representation",
        query: { ...filterFor(set, id, job.start), updated_at: "eq." + job.row.updated_at },
        body: { status: "fetching", attempts: job.row.attempts + 1, last_error: null }
      })
    : await supabase("history_coverage", {
        method: "POST", prefer: "resolution=ignore-duplicates,return=representation",
        body: { location_id: id, dataset: set.dataset, source: set.source, start_date: job.start, end_date: job.start, status: "fetching" }
      });
  return !!(rows && rows.length);
}

async function runJob(set, location, job) {
  const filter = filterFor(set, location.id, job.start);
  try {
    const days = await set.fetchDays(location, job.from, job.end);
    if (!days.length) throw new Error("Provider returned no values.");
    await supabase(set.table, {
      method: "POST", prefer: "resolution=merge-duplicates,return=minimal",
      query: { on_conflict: set.conflict },
      body: days.map((d) => set.toRow(location, d))
    });
    const settled = job.end < iso(Date.now() - SETTLED_DAYS * DAY);
    await supabase("history_coverage", {
      method: "PATCH", query: filter,
      body: { status: "complete", end_date: settled ? job.end : days.at(-1).date, last_error: null }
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
async function backfill(set, location) {
  const rows = await supabase("history_coverage", { query: {
    select: "start_date,end_date,status,attempts,updated_at",
    location_id: "eq." + location.id, dataset: "eq." + set.dataset, source: "eq." + set.source
  } });
  const { todo, blocked } = planRanges(set.ranges(), rows || []);
  for (const job of todo) {
    if (!(await claim(set, location.id, job))) continue;
    const added = await runJob(set, location, job);
    const remaining = todo.length - 1 + blocked.length;
    return { state: remaining ? "partial" : "complete", added, remaining };
  }
  const remaining = todo.length + blocked.length;
  if (!remaining) return { state: "complete", added: 0, remaining: 0 };
  return { state: "waiting", added: 0, remaining, retryAfter: Math.ceil(Math.min(LEASE_MS, ...blocked) / 1000) };
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) {
    const error = new Error("History provider returned HTTP " + response.status);
    error.providerStatus = response.status;
    throw error;
  }
  return response.json();
}

module.exports = { backfill, planRanges, rangesBetween, getJson, iso, DAY };
