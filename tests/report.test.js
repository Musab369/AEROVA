"use strict";
const test = require("node:test");
const assert = require("node:assert");
const R = require("../js/report-core.js");

const now = Date.UTC(2026, 11, 25, 1, 0);
const source = () => ({
  city: { city: "São Paulo", country: "Brazil" }, tz: -10800,
  weather: { temp: 24.6, desc: "clear sky", humidity: 0, wind: null, observedAt: now - 600000 },
  weatherStatus: "live", weatherUpdatedAt: new Date(now),
  aqi: { aqi: 42, aqiScale: "global", aqiStandard: "US AQI", aqiDataType: "model-based", observationTime: new Date(now - 3600000) },
  aqiStatus: "live", aqiUpdatedAt: new Date(now)
});
const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");

test("round trip keeps values, unicode, and zero versus unavailable", () => {
  const out = R.decode(R.encode(R.build(source(), now)), now);
  assert.equal(out.status, "ok");
  assert.equal(out.report.c, "São Paulo");
  assert.equal(out.report.w.tp, 25);
  assert.equal(out.report.w.hu, 0);
  assert.equal(out.report.w.wd, null);
  assert.equal(out.report.a.q, 42);
});

test("missing sources stay missing; nothing to share gives null", () => {
  assert.equal(R.build(Object.assign(source(), { aqi: null }), now).a, null);
  assert.equal(R.build(Object.assign(source(), { aqi: null, weather: null }), now), null);
});

test("pollutants use station sub-indices in India and concentrations elsewhere", () => {
  const india = Object.assign(source(), { aqi: { aqi: 312, aqiScale: "cpcb", subs: { pm2_5: 312, pm10: 0, no2: null }, components: { pm2_5: 120, no2: 40 }, observationTime: new Date(now) } });
  const inList = R.pollutants(R.decode(R.encode(R.build(india, now)), now).report.a);
  assert.deepEqual(inList.map((p) => p.text), ["312", "0", "Unavailable", "Unavailable", "Unavailable", "Unavailable"]);
  const world = source();
  world.aqi.components = { pm2_5: 12.34, pm10: null, co: 900 };
  const list = R.pollutants(R.build(world, now).a);
  assert.equal(list[0].text, "12.3 µg/m³");
  assert.equal(list[1].text, "Unavailable");
  assert.equal(list[5].text, "0.9 mg/m³");
});

test("the longest possible report still fits the payload limit", () => {
  const long = "क".repeat(200);
  const report = R.sanitize({ v: 1, t: now, c: long, n: long, z: 50400, w: { tp: -99, ds: long, hu: 100, wd: 499, o: now, f: now, x: 1 }, a: { q: 500, s: "us", st: long, p: [999999.99, 999999.99, 999999.99, 999999.99, 999999.99, 999999.99], o: now, f: now, x: 1 } });
  assert.equal(R.decode(R.encode(report), now).status, "ok");
});

test("stale data is flagged", () => {
  assert.deepEqual(R.staleWarnings(R.build(source(), now)), []);
  assert.deepEqual(R.staleWarnings(R.build(Object.assign(source(), { weatherStatus: "stale" }), now)), ["weather"]);
  assert.deepEqual(R.staleWarnings(R.build(source(), now + 4 * 3600000)), ["weather", "AQI"]);
});

test("bad, out-of-range, future and expired payloads are rejected", () => {
  for (const bad of [undefined, "", "!!!", "abc", "A".repeat(5000), enc(null), enc({ v: 2 }),
    enc({ v: 1, t: now, c: "X" }),
    enc({ v: 1, t: now, c: "X", w: { tp: 999, f: now } }),
    enc({ v: 1, t: now, c: "X", a: { q: 9999, s: "us", f: now } }),
    enc({ v: 1, t: now, c: "X", a: { q: 5, s: "constructor", f: now } }),
    enc({ v: 1, t: now + 86400000, c: "X", w: { tp: 1, f: now } }), ["a"]]) {
    assert.equal(R.decode(bad, now).status, "invalid", String(bad).slice(0, 30));
  }
  assert.equal(R.decode(R.encode(R.build(source(), now)), now + R.MAX_AGE_MS + 1).status, "expired");
});

test("share page escapes input and renders metadata in the HTML", async () => {
  const handler = require("../api/share.js");
  const call = async (data) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = body; } };
    await handler({ method: "GET", headers: { host: "evil.example" }, query: { data } }, res);
    return res;
  };
  const t = Date.now();
  const res = await call(enc({ v: 1, t, c: '"><script>alert(1)</script>', w: { tp: 20, f: t } }));
  assert.equal(res.statusCode, 200);
  assert.ok(!res.body.includes("<script"));
  for (const tag of ["og:title", "og:description", "og:image", "og:type", "og:url", "twitter:card"]) assert.ok(res.body.includes('"' + tag + '"'), tag);
  assert.ok(res.body.includes("https://aerova.buildwithmusab.site/share-image?data="));
  assert.ok(!res.body.includes("evil.example"));
  assert.equal((await call("nonsense")).statusCode, 400);
});
