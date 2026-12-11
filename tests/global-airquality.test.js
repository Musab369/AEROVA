const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/global-airquality");

function invoke(query, method = "GET") {
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, end: (s) => { res.body = s; }, statusCode: 200 };
  return handler({ method, query, url: "/api/global-airquality" }, res).then(() => ({ status: res.statusCode, headers, body: JSON.parse(res.body || "{}") }));
}
function model(lat, lon) {
  const time = new Date().toISOString().slice(0, 13) + ":00";
  return { latitude: lat, longitude: lon, hourly: { time: [time], us_aqi: [38], european_aqi: [19], pm2_5: [5.1], pm10: [12], carbon_monoxide: [180], nitrogen_dioxide: [4], sulphur_dioxide: [1], ozone: [42] } };
}

test("rejects invalid or missing coordinates", async () => {
  assert.equal((await invoke({ lat: "abc", lon: "0" })).status, 400);
  assert.equal((await invoke({ lat: "91", lon: "0" })).status, 400);
  assert.equal((await invoke({ lat: "0" })).status, 400);
});

test("returns timestamped model readings for requested global locations", async () => {
  const original = global.fetch;
  global.fetch = async (url) => ({ ok: true, json: async () => model(Number(new URL(url).searchParams.get("latitude")), Number(new URL(url).searchParams.get("longitude"))) });
  try {
    for (const [lat, lon] of [[25.53, 83.78], [51.5072, -0.1276], [40.7128, -74.006], [35.6762, 139.6503], [-75, 110]]) {
      const result = await invoke({ lat, lon, type: "model" });
      assert.equal(result.status, 200);
      assert.equal(result.body.latitude, lat);
      assert.equal(result.body.dataType, "model-based");
      assert.equal(result.body.aqi, 38);
      assert.ok(result.body.observationTime);
      assert.ok(result.body.lastSuccessfulUpdate);
      assert.equal(result.body.pollutants.pm2_5, 5.1);
    }
  } finally { global.fetch = original; }
});

test("times out cleanly when model provider stalls", async () => {
  const original = global.fetch;
  global.fetch = (_url, options) => new Promise((_, reject) => options.signal.addEventListener("abort", () => { const error = new Error("aborted"); error.name = "AbortError"; reject(error); }, { once: true }));
  try {
    const result = await invoke({ lat: 47.123, lon: 8.321, type: "model" });
    assert.equal(result.status, 504);
    assert.match(result.body.error, /timed out/i);
  } finally { global.fetch = original; }
});

test("keeps a successful model response for an outage fallback", async () => {
  const original = global.fetch, fixedNow = Date.now;
  let fail = false;
  global.fetch = async (url) => { if (fail) throw new Error("offline"); return { ok: true, json: async () => model(Number(new URL(url).searchParams.get("latitude")), Number(new URL(url).searchParams.get("longitude"))) }; };
  try {
    const first = await invoke({ lat: 12.345, lon: 67.891, type: "model" });
    fail = true;
    Date.now = () => fixedNow() + 11 * 60 * 1000;
    const result = await invoke({ lat: 12.345, lon: 67.891, type: "model" });
    assert.equal(first.status, 200);
    assert.equal(result.status, 200);
    assert.equal(result.body.cacheFallback, true);
    assert.equal(result.body.observationTime, first.body.observationTime);
  } finally { global.fetch = original; Date.now = fixedNow; }
});

test("forced refresh bypasses a successful response cache for live map/dashboard updates", async () => {
  const original = global.fetch;
  let calls = 0;
  global.fetch = async (url) => {
    const body = model(Number(new URL(url).searchParams.get("latitude")), Number(new URL(url).searchParams.get("longitude")));
    body.hourly.us_aqi = [++calls * 10];
    return { ok: true, json: async () => body };
  };
  try {
    const first = await invoke({ lat: 11.234, lon: 77.891, type: "model" });
    const refreshed = await invoke({ lat: 11.234, lon: 77.891, type: "model", refresh: "1" });
    assert.equal(first.body.aqi, 10);
    assert.equal(refreshed.body.aqi, 20);
    assert.equal(calls, 2);
  } finally { global.fetch = original; }
});

test("uses fresh station observations with their original units", async () => {
  const originalFetch = global.fetch, originalKey = process.env.OPENAQ_API_KEY;
  process.env.OPENAQ_API_KEY = "test-key";
  global.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/locations")) return { ok: true, json: async () => ({ results: [{ id: 1001, name: "Test station", coordinates: { latitude: 48.85, longitude: 2.35 }, sensors: [{ id: 7, parameter: { name: "pm25", units: "µg/m³" } }, { id: 8, parameter: { name: "no2", units: "ppb" } }] }] }) };
    return { ok: true, json: async () => ({ results: [{ sensorsId: 7, value: 12.4, datetime: { utc: new Date().toISOString() } }, { sensorsId: 8, value: 8, datetime: { utc: new Date().toISOString() } }] }) };
  };
  try {
    const result = await invoke({ lat: 48.85, lon: 2.35, type: "hybrid" });
    assert.equal(result.body.dataType, "monitoring-station");
    assert.equal(result.body.dataProvider, "OpenAQ");
    assert.equal(result.body.pollutants.pm2_5, 12.4);
    assert.equal(result.body.pollutantUnits.no2, "ppb");
  } finally { global.fetch = originalFetch; if (originalKey === undefined) delete process.env.OPENAQ_API_KEY; else process.env.OPENAQ_API_KEY = originalKey; }
});

test("falls back to Open-Meteo when OpenAQ rejects or cannot use its key", async () => {
  const originalFetch = global.fetch, originalKey = process.env.OPENAQ_API_KEY;
  process.env.OPENAQ_API_KEY = "test-key";
  global.fetch = async (url) => {
    if (String(url).includes("api.openaq.org")) return { ok: false, status: 401, json: async () => ({ message: "unauthorized" }) };
    return { ok: true, json: async () => model(48.8566, 2.3522) };
  };
  try {
    const result = await invoke({ lat: 48.8566, lon: 2.3522, type: "hybrid" });
    assert.equal(result.status, 200);
    assert.equal(result.body.dataType, "model-based");
    assert.equal(result.body.dataProvider, "Open-Meteo CAMS");
    assert.equal(result.body.observationTime != null, true);
  } finally { global.fetch = originalFetch; if (originalKey === undefined) delete process.env.OPENAQ_API_KEY; else process.env.OPENAQ_API_KEY = originalKey; }
});
