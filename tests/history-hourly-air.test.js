const test = require("node:test");
const assert = require("node:assert/strict");
const { parseHourly, getHourlySeries, recordObservation } = require("../lib/history-hourly-air");
const handler = require("../api/history/hourly-air-quality");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";

const NOW = Date.parse("2026-12-15T14:30:00Z");
const HOUR_MS = 3600 * 1000;

function makeProviderHourly(count = 30, startMs = NOW - 27 * HOUR_MS) {
  const time = [];
  const us_aqi = [];
  const pm2_5 = [];
  for (let i = 0; i < count; i++) {
    const ts = Math.floor(startMs / HOUR_MS) * HOUR_MS + i * HOUR_MS;
    time.push(new Date(ts).toISOString().slice(0, 16));
    us_aqi.push(60 + i);
    pm2_5.push(15 + i * 0.5);
  }
  return { time, us_aqi, pm2_5 };
}

function invoke(req) {
  const headers = {};
  const res = {
    statusCode: 200,
    setHeader(k, v) { headers[k] = v; },
    end(s) { this.body = JSON.parse(s || "{}"); }
  };
  return handler(req, res).then(() => ({ status: res.statusCode, headers, body: res.body }));
}

test("parseHourly keeps only finished/current hours up to now and drops missing values", () => {
  const provider = makeProviderHourly(30);
  provider.us_aqi[0] = null;
  const parsed = parseHourly(provider, NOW, 24);
  assert.equal(parsed.length, 24);
  assert.equal(parsed[0].observed_at, "2026-12-14T15:00:00.000Z");
  assert.equal(parsed.at(-1).observed_at, "2026-12-15T14:00:00.000Z");
});

test("getHourlySeries serves complete database window without calling Open-Meteo", async () => {
  const currentHourMs = Math.floor(NOW / HOUR_MS) * HOUR_MS;
  const dbRows = Array.from({ length: 24 }, (_, i) => ({
    observed_at: new Date(currentHourMs - (23 - i) * HOUR_MS).toISOString(),
    aqi: 80 + i
  }));
  const original = global.fetch;
  let providerCalls = 0;
  global.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes("open-meteo.com")) { providerCalls++; throw new Error("should not call provider"); }
    return { ok: true, status: 200, text: async () => JSON.stringify(dbRows) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000001", latitude: 28.61, longitude: 77.21 },
      { hours: 24, now: NOW }
    );
    assert.equal(providerCalls, 0);
    assert.equal(result.stored, true);
    assert.equal(result.fromDatabase, true);
    assert.equal(result.hours.length, 24);
    assert.equal(result.hours[0].aqi, 80);
    assert.equal(result.hours.at(-1).aqi, 103);
  } finally {
    global.fetch = original;
  }
});

test("getHourlySeries backfills missing hours from Open-Meteo into Supabase", async () => {
  const currentHourMs = Math.floor(NOW / HOUR_MS) * HOUR_MS;
  const provider = makeProviderHourly(30);
  const stored = [];
  const original = global.fetch;
  let getCount = 0;
  global.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname.includes("open-meteo.com")) {
      return { ok: true, status: 200, json: async () => ({ hourly: provider }) };
    }
    if (options.method === "POST") {
      stored.push(...JSON.parse(options.body));
      return { ok: true, status: 201, text: async () => "" };
    }
    getCount++;
    const windowRows = getCount === 1
      ? []
      : stored.filter((r) => Date.parse(r.observed_at) >= currentHourMs - 23 * HOUR_MS);
    return { ok: true, status: 200, text: async () => JSON.stringify(windowRows) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000002", latitude: 19.07, longitude: 72.87 },
      { hours: 24, now: NOW }
    );
    assert.ok(stored.length >= 24);
    assert.equal(stored[0].aqi_standard, "us_aqi");
    assert.equal(result.stored, true);
    assert.equal(result.fromDatabase, false);
    assert.equal(result.hours.length, 24);
  } finally {
    global.fetch = original;
  }
});

test("getHourlySeries falls back transiently if hourly_air_quality table is not created yet", async () => {
  const provider = makeProviderHourly(30);
  const original = global.fetch;
  const warn = console.warn;
  console.warn = () => {};
  global.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes("open-meteo.com")) {
      return { ok: true, status: 200, json: async () => ({ hourly: provider }) };
    }
    return { ok: false, status: 404, text: async () => JSON.stringify({ code: "PGRST205", message: "Could not find the table 'public.hourly_air_quality'" }) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000003", latitude: 51.5, longitude: -0.12 },
      { hours: 24, now: NOW }
    );
    assert.equal(result.stored, false);
    assert.equal(result.hours.length, 24);
  } finally {
    global.fetch = original;
    console.warn = warn;
  }
});

test("recordObservation validates and persists live station snapshots truncated to the hour", async () => {
  const writes = [];
  const original = global.fetch;
  global.fetch = async (_url, options = {}) => {
    writes.push(JSON.parse(options.body));
    return { ok: true, status: 201, text: async () => "" };
  };
  try {
    const bad = await recordObservation("00000000-0000-0000-0000-000000000001", { aqi: 999 }, NOW);
    assert.equal(bad.saved, false);

    const ok = await recordObservation("00000000-0000-0000-0000-000000000001", {
      aqi: 184,
      aqiStandard: "india_naqi",
      aqiSource: "India CPCB station feed",
      measurementType: "station",
      observedAt: "2026-12-15T14:22:00Z",
      pollutants: { pm2_5: 88.4, pm10: 140 }
    }, NOW);
    assert.equal(ok.saved, true);
    assert.equal(ok.observed_at, "2026-12-15T14:00:00.000Z");
    assert.equal(writes[0][0].aqi_standard, "india_naqi");
  } finally {
    global.fetch = original;
  }
});

test("hourly-air-quality API validates parameters and supports transient lat/lon queries", async () => {
  assert.equal((await invoke({ method: "DELETE", query: {} })).status, 405);
  assert.equal((await invoke({ method: "GET", query: { id: "bad-id" } })).status, 400);
  assert.equal((await invoke({ method: "GET", query: { lat: "95", lon: "0" } })).status, 400);

  const original = global.fetch;
  let dbCalls = 0;
  global.fetch = async (url) => {
    const u = new URL(url);
    if (!u.hostname.includes("open-meteo.com")) dbCalls++;
    return { ok: true, status: 200, json: async () => ({ hourly: makeProviderHourly(30, Date.now() - 27 * HOUR_MS) }) };
  };
  try {
    const res = await invoke({ method: "GET", query: { lat: "28.61", lon: "77.21", hours: "6" } });
    assert.equal(res.status, 200);
    assert.equal(dbCalls, 0);
    assert.equal(res.body.stored, false);
    assert.equal(res.body.hours.length, 6);
  } finally {
    global.fetch = original;
  }
});
