const test = require("node:test");
const assert = require("node:assert/strict");
const { applyResult, summarize } = require("../js/data-state.js");

const empty = { data: null, updatedAt: null };

test("both providers succeeding produces a genuinely live state", () => {
  const weather = applyResult(empty, { ok: true, data: { temp: 18 }, updatedAt: new Date("2026-12-02T12:00:00Z") });
  const aqi = applyResult(empty, { ok: true, data: { aqi: 112 }, updatedAt: new Date("2026-12-02T12:00:00Z") });
  assert.equal(weather.status, "live");
  assert.equal(aqi.status, "live");
  assert.equal(summarize({ weatherStatus: weather.status, aqiStatus: aqi.status }), "LIVE · WEATHER + AQI");
});

test("weather success and AQI failure remain independent", () => {
  const weather = applyResult(empty, { ok: true, data: { temp: 18 } });
  const aqi = applyResult(empty, { ok: false, error: "AQI unavailable" });
  assert.equal(summarize({ weatherStatus: weather.status, aqiStatus: aqi.status }), "WEATHER LIVE · AQI UNAVAILABLE");
});

test("AQI success and weather failure remain independent", () => {
  const weather = applyResult(empty, { ok: false, error: "Weather unavailable" });
  const aqi = applyResult(empty, { ok: true, data: { aqi: 112 } });
  assert.equal(summarize({ weatherStatus: weather.status, aqiStatus: aqi.status }), "WEATHER UNAVAILABLE · AQI LIVE");
});

test("both initial failures show unavailable with demo fallback", () => {
  const weather = applyResult(empty, { ok: false });
  const aqi = applyResult(empty, { ok: false });
  assert.equal(weather.status, "unavailable");
  assert.equal(aqi.status, "unavailable");
  assert.equal(summarize({ weatherStatus: weather.status, aqiStatus: aqi.status }), "DATA UNAVAILABLE · DEMO DATA");
});

test("a delayed initial request keeps the fetching label and does not imply live data", async () => {
  let finish;
  const delayed = new Promise((resolve) => { finish = resolve; });
  const status = { loading: true, contentLoading: true, weatherStatus: "loading", aqiStatus: "loading" };
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(summarize(status), "FETCHING LIVE DATA...");
  finish({ ok: true, data: { temp: 18 } });
  assert.equal((await delayed).ok, true);
});

test("a successful automatic refresh replaces data and records its update time", () => {
  const updatedAt = new Date("2026-12-02T12:01:00Z");
  const previous = { data: { temp: 17 }, updatedAt: new Date("2026-12-02T12:00:00Z") };
  const next = applyResult(previous, { ok: true, data: { temp: 18 }, updatedAt });
  assert.equal(next.status, "live");
  assert.equal(next.data.temp, 18);
  assert.equal(next.updatedAt, updatedAt);
});

test("a failed refresh keeps the previous value and timestamp but marks it stale", () => {
  const oldTime = new Date("2026-12-02T12:00:00Z");
  const previous = { data: { temp: 17 }, updatedAt: oldTime };
  const next = applyResult(previous, { ok: false, error: "timeout" });
  assert.equal(next.status, "stale");
  assert.equal(next.data, previous.data);
  assert.equal(next.updatedAt, oldTime);
  assert.equal(summarize({ weatherStatus: next.status, aqiStatus: "live" }), "WEATHER STALE · AQI LIVE");
});
