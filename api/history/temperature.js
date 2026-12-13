"use strict";

const endpoint = require("../../lib/history-endpoint");
const { backfillStep, SOURCE } = require("../../lib/history-weather");

module.exports = endpoint({
  label: "Temperature", table: "daily_weather", sourceColumn: "data_source", source: SOURCE, backfillStep,
  select: "observation_date,temperature_max,temperature_min",
  meta: { measurementType: "modelled", unit: "celsius" }
});
