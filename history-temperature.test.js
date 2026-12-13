const test = require("node:test");
const assert = require("node:assert/strict");
const { plan, yearRanges, backfillStep } = require("../lib/history-weather");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const now = Date.parse("2026-12-13T12:00:00Z");

test("ranges run newest first, from ten years back to six days ago", () => {
  const ranges = yearRanges(now);
  assert.equal(ranges.length, 11);
  assert.deepEqual(ranges[0], { start: "2026-01-01", end: "2026-12-07" });
  assert.deepEqual(ranges.at(-1), { start: "2016-01-01", end: "2016-12-31" });
});

test("only missing dates are planned, and busy ranges wait", () => {
  const { todo, blocked } = plan([
    { start_date: "2026-01-01", end_date: "2026-11-30", status: "complete" },
    { start_date: "2025-01-01", end_date: "2025-12-31", status: "complete" },
    { start_date: "2024-01-01", end_date: "2024-01-01", status: "fetching", updated_at: new Date(now - 1000).toISOString() }
  ], now);
  assert.equal(todo[0].from, "2026-12-01");
  assert.ok(!todo.some((j) => j.start === "2025-01-01" || j.start === "2024-01-01"));
  assert.equal(blocked.length, 1);
});

async function step(provider) {
  const writes = [], original = global.fetch;
  global.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname.startsWith("archive-api")) return provider();
    if (options.method !== "GET") writes.push({ table: u.pathname.split("/").pop(), body: JSON.parse(options.body) });
    const data = options.method === "GET" ? [] : [{}];
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };
  try { return { result: await backfillStep({ id: "x", latitude: 1, longitude: 2, timezone: "UTC" }), writes }; }
  catch (error) { return { error, writes }; }
  finally { global.fetch = original; }
}

test("stores only days that have values", async () => {
  const { result, writes } = await step(() => ({ ok: true, json: async () => ({ daily: {
    time: ["2026-01-01", "2026-01-02"], temperature_2m_max: [20, null], temperature_2m_min: [9, null] } }) }));
  const stored = writes.find((w) => w.table === "daily_weather").body;
  assert.equal(stored.length, 1);
  assert.equal(writes.at(-1).body.end_date, "2026-01-01");
  assert.equal(result.state, "partial");
});

test("a provider rate limit is recorded and stores nothing", async () => {
  const { error, writes } = await step(() => ({ ok: false, status: 429 }));
  assert.equal(error.providerStatus, 429);
  assert.equal(writes.at(-1).body.status, "failed");
  assert.ok(!writes.some((w) => w.table === "daily_weather"));
});
