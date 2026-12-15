const test = require("node:test");
const assert = require("node:assert/strict");
const { parseHourly, parseOpenAqHours, getHourlySeries, recordObservation } = require("../lib/history-hourly-air");
const handler = require("../api/history/hourly-air-quality");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
process.env.OPENAQ_API_KEY = "openaq_test_key";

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

function makeOpenAqHours(count = 24, startMs = NOW - 23 * HOUR_MS) {
  return Array.from({ length: count }, (_, i) => {
    const end = Math.floor(startMs / HOUR_MS) * HOUR_MS + i * HOUR_MS;
    return {
      value: 15 + i,
      period: { datetimeTo: { utc: new Date(end).toISOString() } }
    };
  });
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

test("parseOpenAqHours converts hourly PM2.5 readings to US AQI chronologically", () => {
  const results = makeOpenAqHours(24);
  const parsed = parseOpenAqHours(results, NOW, 24);
  assert.equal(parsed.length, 24);
  assert.equal(parsed[0].observed_at, "2026-12-14T15:00:00.000Z");
  assert.equal(parsed.at(-1).observed_at, "2026-12-15T14:00:00.000Z");
  assert.ok(parsed[0].aqi > 50);
  assert.equal(parsed[0].pm2_5, 15);
});

test("Indian cities reuse fresh OpenAQ database rows without calling external providers", async () => {
  const currentHourMs = Math.floor(NOW / HOUR_MS) * HOUR_MS;
  const storedRows = Array.from({ length: 6 }, (_, i) => ({
    observed_at: new Date(currentHourMs - (5 - i) * HOUR_MS).toISOString(),
    aqi: 210 + i
  }));
  const original = global.fetch;
  const externalHosts = [];
  global.fetch = async (url) => {
    const u = new URL(url);
    if (!u.hostname.includes("supabase.co")) externalHosts.push(u.hostname);
    return { ok: true, status: 200, text: async () => JSON.stringify(storedRows) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000001", country_code: "IN", latitude: 28.61, longitude: 77.21 },
      { hours: 24, now: NOW }
    );
    assert.deepEqual(externalHosts, []);
    assert.equal(result.source, "OpenAQ");
    assert.equal(result.aqiStandard, "US AQI");
    assert.equal(result.aqiStandardCode, "us_aqi");
    assert.equal(result.stored, true);
    assert.equal(result.fromDatabase, true);
    assert.equal(result.hours.length, 6);
  } finally {
    global.fetch = original;
  }
});

test("Indian cities fetch hourly PM2.5 data from OpenAQ and store it in Supabase", async () => {
  const openAqHours = makeOpenAqHours(24);
  const stored = [];
  const externalHosts = [];
  const original = global.fetch;
  let getCount = 0;
  let camsCalls = 0;
  global.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname.includes("open-meteo.com")) { camsCalls++; throw new Error("should not call Open-Meteo when OpenAQ succeeds"); }
    if (u.hostname === "api.openaq.org" && u.pathname.endsWith("/locations")) {
      externalHosts.push(u.hostname);
      assert.equal(options.headers["X-API-Key"], "openaq_test_key");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 401,
            distance: 950,
            datetimeLast: { utc: new Date(NOW).toISOString() },
            sensors: [{ id: 77, parameter: { name: "pm25", units: "µg/m³" } }]
          }]
        })
      };
    }
    if (u.hostname === "api.openaq.org" && u.pathname.includes("/sensors/77/hours")) {
      externalHosts.push(u.hostname);
      return { ok: true, status: 200, json: async () => ({ results: openAqHours }) };
    }
    if (!u.hostname.includes("supabase.co")) {
      externalHosts.push(u.hostname);
      throw new Error("unexpected host: " + u.hostname);
    }
    if (options.method === "POST") {
      stored.push(...JSON.parse(options.body));
      return { ok: true, status: 201, text: async () => "" };
    }
    getCount++;
    return { ok: true, status: 200, text: async () => JSON.stringify(getCount === 1 ? [] : stored) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000002", country_code: "IN", latitude: 28.61, longitude: 77.21 },
      { hours: 24, now: NOW }
    );
    assert.deepEqual(externalHosts, ["api.openaq.org", "api.openaq.org"]);
    assert.equal(camsCalls, 0);
    assert.equal(stored.length, 24);
    assert.equal(stored[0].aqi_standard, "us_aqi");
    assert.equal(stored[0].aqi_source, "OpenAQ");
    assert.equal(result.source, "OpenAQ");
    assert.equal(result.aqiStandard, "US AQI");
    assert.equal(result.measurementType, "station");
    assert.equal(result.stored, true);
    assert.equal(result.hours.length, 24);
  } finally {
    global.fetch = original;
  }
});

test("Foreign cities fetch hourly PM2.5 data from OpenAQ and store it in Supabase", async () => {
  const openAqHours = makeOpenAqHours(24);
  const stored = [];
  const original = global.fetch;
  let getCount = 0;
  let camsCalls = 0;
  global.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (u.hostname.includes("open-meteo.com")) { camsCalls++; throw new Error("should not call Open-Meteo when OpenAQ succeeds"); }
    if (u.hostname === "api.openaq.org" && u.pathname.endsWith("/locations")) {
      assert.equal(options.headers["X-API-Key"], "openaq_test_key");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 501,
            distance: 1200,
            datetimeLast: { utc: new Date(NOW).toISOString() },
            sensors: [{ id: 88, parameter: { name: "pm25", units: "µg/m³" } }]
          }]
        })
      };
    }
    if (u.hostname === "api.openaq.org" && u.pathname.includes("/sensors/88/hours")) {
      return { ok: true, status: 200, json: async () => ({ results: openAqHours }) };
    }
    if (options.method === "POST") {
      stored.push(...JSON.parse(options.body));
      return { ok: true, status: 201, text: async () => "" };
    }
    getCount++;
    return { ok: true, status: 200, text: async () => JSON.stringify(getCount === 1 ? [] : stored) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000003", country_code: "GB", latitude: 51.5, longitude: -0.12 },
      { hours: 24, now: NOW }
    );
    assert.equal(camsCalls, 0);
    assert.equal(result.source, "OpenAQ");
    assert.equal(result.aqiStandard, "US AQI");
    assert.equal(result.measurementType, "station");
    assert.equal(result.stored, true);
    assert.equal(result.hours.length, 24);
    assert.equal(stored[0].aqi_source, "OpenAQ");
  } finally {
    global.fetch = original;
  }
});

test("Foreign cities fall back to Open-Meteo CAMS only when OpenAQ has no nearby hourly station", async () => {
  const provider = makeProviderHourly(30);
  const original = global.fetch;
  const warn = console.warn;
  console.warn = () => {};
  global.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname === "api.openaq.org") return { ok: true, status: 200, json: async () => ({ results: [] }) };
    if (u.hostname.includes("open-meteo.com")) return { ok: true, status: 200, json: async () => ({ hourly: provider }) };
    return { ok: false, status: 404, text: async () => JSON.stringify({ code: "PGRST205", message: "Could not find the table 'public.hourly_air_quality'" }) };
  };
  try {
    const result = await getHourlySeries(
      { id: "00000000-0000-0000-0000-000000000004", country_code: "US", latitude: 40.71, longitude: -74.0 },
      { hours: 24, now: NOW }
    );
    assert.equal(result.source, "Open-Meteo CAMS global (modelled)");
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

test("hourly-air-quality API validates parameters and uses OpenAQ for India and foreign transient queries", async () => {
  assert.equal((await invoke({ method: "DELETE", query: {} })).status, 405);
  assert.equal((await invoke({ method: "GET", query: { id: "bad-id" } })).status, 400);
  assert.equal((await invoke({ method: "GET", query: { lat: "95", lon: "0" } })).status, 400);

  const original = global.fetch;
  let dbCalls = 0;
  let cpcbCalls = 0;
  global.fetch = async (url) => {
    const u = new URL(url);
    if (u.hostname.includes("supabase.co")) dbCalls++;
    if (u.hostname.includes("dharun.dev")) cpcbCalls++;
    if (u.hostname === "api.openaq.org" && u.pathname.endsWith("/locations")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            id: 7,
            distance: 500,
            datetimeLast: { utc: new Date().toISOString() },
            sensors: [{ id: 12, parameter: { name: "pm25", units: "µg/m³" } }]
          }]
        })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ results: makeOpenAqHours(12, Date.now() - 11 * HOUR_MS) })
    };
  };
  try {
    const indiaRes = await invoke({ method: "GET", query: { lat: "28.61", lon: "77.21", country: "India", hours: "6" } });
    assert.equal(indiaRes.status, 200);
    assert.equal(indiaRes.body.source, "OpenAQ");
    assert.equal(indiaRes.body.aqiStandard, "US AQI");
    assert.equal(indiaRes.body.hours.length, 6);

    const foreignRes = await invoke({ method: "GET", query: { lat: "51.5", lon: "-0.12", country: "United Kingdom", hours: "6" } });
    assert.equal(foreignRes.status, 200);
    assert.equal(foreignRes.body.source, "OpenAQ");
    assert.equal(foreignRes.body.aqiStandard, "US AQI");
    assert.equal(foreignRes.body.hours.length, 6);
    assert.equal(cpcbCalls, 0);
    assert.equal(dbCalls, 0);
  } finally {
    global.fetch = original;
  }
});
