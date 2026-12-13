"use strict";

const endpoint = require("../../lib/history-endpoint");
const { backfillStep, SOURCE } = require("../../lib/history-air");

module.exports = endpoint({
  label: "Air-quality", table: "daily_air_quality", sourceColumn: "aqi_source", source: SOURCE, backfillStep,
  select: "observation_date,aqi_max,aqi_min,aqi_average,pm2_5,pm10,no2,so2,o3,co,sample_hours",
  meta: { measurementType: "modelled", aqiStandard: "us_aqi", pollutantUnit: "µg/m³" }
});
