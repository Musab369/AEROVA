const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/history/location");

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
process.env.OPENWEATHER_API_KEY = "test";

async function call(method, body, fetchImpl) {
  const original = global.fetch, log = console.error;
  global.fetch = fetchImpl || (async () => { throw new Error("unexpected request"); });
  console.error = () => {};
  const res = { setHeader() {}, end(s) { this.body = JSON.parse(s); } };
  try { await handler({ method, body, query: {} }, res); }
  finally { global.fetch = original; console.error = log; }
  return res;
}
const reply = (data, status = 200) => ({ ok: status < 300, status, json: async () => data, text: async () => JSON.stringify(data) });
const input = { city: "Katihar", lat: 25.54, lon: 87.57 };
const row = { id: "1", city: "Katihar", state: "Bihar", latitude: 25.54, longitude: 87.57 };

function providers(seen, rpc) {
  return async (url, options = {}) => {
    const u = new URL(url);
    seen.push({ path: u.pathname, options });
    if (u.pathname.endsWith("/rest/v1/locations")) return reply([]);
    if (u.pathname.endsWith("/geo/1.0/direct")) return reply([{ name: "Katihar", state: "Bihar", country: "IN", lat: 25.55, lon: 87.58 }]);
    if (u.pathname.endsWith("/v1/forecast")) return reply({ timezone: "Asia/Kolkata" });
    return rpc();
  };
}

test("rejects bad input without any network call", async () => {
  for (const bad of [{}, { city: "a%", lat: 1, lon: 1 }, { city: "x", lat: 91, lon: 0 }, { city: "x", lat: "1", lon: 2 }, "{oops"]) {
    assert.equal((await call("POST", bad)).statusCode, 400);
  }
});

test("reuses a stored location without geocoding", async () => {
  let calls = 0;
  const res = await call("POST", input, async () => { calls++; return reply([row]); });
  assert.equal(res.statusCode, 200);
  assert.equal(calls, 1);
});

test("stores geocoder data, sending the secret only as apikey to Supabase", async () => {
  const seen = [];
  const res = await call("POST", { ...input, lat: 25.53 }, providers(seen, () => reply({ ...row, created_at: "x" })));
  assert.equal(res.statusCode, 200);
  const rpc = seen.at(-1);
  assert.equal(JSON.parse(rpc.options.body).p_latitude, 25.55);
  assert.equal(JSON.parse(rpc.options.body).p_country, "India");
  assert.equal(rpc.options.headers.apikey, "sb_secret_test");
  assert.equal(rpc.options.headers.Authorization, undefined);
  assert.ok(seen.filter((s) => !s.path.startsWith("/rest/")).every((s) => !s.options.headers));
  assert.equal(res.body.location.created_at, undefined);
});

test("maps the daily cap to 429", async () => {
  const res = await call("POST", input, providers([], () => reply({ code: "P0001", message: "daily_location_limit_reached" }, 400)));
  assert.equal(res.statusCode, 429);
});

test("database outage returns a generic 503", async () => {
  const res = await call("POST", input, async () => reply({ message: "secret internals" }, 500));
  assert.equal(res.statusCode, 503);
  assert.doesNotMatch(res.body.error, /internals/);
});
