const test = require("node:test");
const assert = require("node:assert/strict");
const { seasonOf } = require("../lib/seasons");
const { DATASETS, seasonal, filterRows } = require("../lib/history-stats");
const records = require("../api/history/records");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";

const day = (date, max, min) => ({ observation_date: date, temperature_max: max, temperature_min: min });

test("Indian seasons, with December in the next year's winter", () => {
  const name = (d) => { const s = seasonOf(d); return s.key + " " + s.year; };
  assert.equal(name("2025-12-01"), "winter 2026");
  assert.equal(name("2026-02-28"), "winter 2026");
  assert.equal(name("2026-03-01"), "summer 2026");
  assert.equal(name("2026-09-30"), "monsoon 2026");
  assert.equal(name("2026-10-01"), "post_monsoon 2026");
});

test("winter joins across New Year and reports incomplete coverage", () => {
  const rows = [day("2023-12-31", 20, 8), day("2024-01-01", 22, 6)];
  const [winter, ...rest] = seasonal("temperature", rows);
  assert.equal(rest.length, 0);
  assert.deepEqual([winter.year, winter.days, winter.expectedDays, winter.complete], [2024, 2, 91, false]); // leap year
  assert.deepEqual(winter.highest, { value: 22, date: "2024-01-01" });
  assert.deepEqual(winter.lowest, { value: 6, date: "2024-01-01" });
  assert.equal(filterRows(rows, { year: 2024, season: "winter" }).length, 2);
  assert.equal(filterRows(rows, { year: 2024, season: null }).length, 1);
});

test("AQI records carry a category and missing values are ignored", () => {
  const result = DATASETS.airQuality([{ observation_date: "2025-01-01", aqi_max: 180, aqi_min: null, aqi_average: 120 }]);
  assert.equal(result.highest.category, "Unhealthy");
  assert.equal(result.lowest, null);
});

test("records route reads every page and handles missing AQI history", async () => {
  const all = Array.from({ length: 1500 }, (_, i) => day(new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), i === 1400 ? 45 : 30, 10));
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = new URL(url), table = u.pathname.split("/").pop(), from = Number(u.searchParams.get("offset"));
    const data = table === "locations" ? [{ city: "Test" }] : table === "daily_weather" ? all.slice(from, from + 1000) : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  const res = { setHeader() {}, end(s) { this.body = JSON.parse(s); } };
  try { await records({ method: "GET", query: { id: "00000000-0000-0000-0000-000000000000" } }, res); }
  finally { global.fetch = original; }
  assert.equal(res.body.temperature.coverage.days, 1500);
  assert.equal(res.body.temperature.records.highest.value, 45);
  assert.equal(res.body.airQuality.available, false);
});
