const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeStation } = require("../api/airquality");

test("normalizes CPCB pollutant sub-index keys without changing their values", () => {
  const station = normalizeStation({
    station: "Katihar Monitoring Station",
    city: "Katihar",
    state: "Bihar",
    latitude: 25.53,
    longitude: 87.58,
    updated: "2026-12-09T06:00:00Z",
    aqi: 142,
    category: "Moderate",
    main_pollutant: "PM2.5",
    pollutants: {
      "PM2.5": { avg: 108 },
      PM10: { avg: 92 },
      CO: { avg: 18 },
      NO2: { avg: 34 },
      SO2: { avg: 12 },
      OZONE: { avg: 27 }
    }
  });

  assert.deepEqual(station.pollutants, { PM25: 108, PM10: 92, CO: 18, NO2: 34, SO2: 12, OZONE: 27 });
  assert.equal(station.main_pollutant, "PM2.5");
  assert.equal(station.updated, "2026-12-09T06:00:00Z");
});
