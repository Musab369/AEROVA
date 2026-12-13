"use strict";

// GET ?id=<uuid>[&year=2025][&season=monsoon][&type=all|temperature|air]
const { statsEndpoint } = require("../../lib/history-query");
const { DATASETS, yearly, monthly, filterRows } = require("../../lib/history-stats");

module.exports = statsEndpoint((kind, rows, filters) => {
  const selected = filterRows(rows, filters);
  return { records: DATASETS[kind](selected), yearly: yearly(kind, rows), months: monthly(kind, selected) };
});
