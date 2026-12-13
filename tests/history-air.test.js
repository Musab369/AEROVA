const test = require("node:test");
const assert = require("node:assert/strict");
const { toDays, yearRanges } = require("../lib/history-air");

const hours = (date, n) => Array.from({ length: n }, (_, h) => date + "T" + String(h).padStart(2, "0") + ":00");

test("coverage starts in August 2022 and stops at finished days", () => {
  const ranges = yearRanges(Date.parse("2026-12-13T12:00:00Z"));
  assert.equal(ranges.length, 5);
  assert.deepEqual(ranges[0], { start: "2026-01-01", end: "2026-12-11" });
  assert.deepEqual(ranges.at(-1), { start: "2022-08-05", end: "2022-12-31" });
});

test("computes daily max, min and average, skipping thin days", () => {
  const time = [...hours("2026-01-01", 24), ...hours("2026-01-02", 10)];
  const us_aqi = time.map((_, i) => (i < 12 ? 50 : 100));
  const [day, ...rest] = toDays({ time, us_aqi, pm2_5: time.map((_, i) => (i < 5 ? 10 : null)) });
  assert.equal(rest.length, 0);
  assert.deepEqual([day.max, day.min, day.average, day.hours], [100, 50, 75, 24]);
  assert.equal(day.pm2_5, null);
});
