"use strict";

// GET ?id=<uuid>[&year=2026][&season=winter][&type=all|temperature|air]
const { statsEndpoint } = require("../../lib/history-query");
const { seasonal } = require("../../lib/history-stats");

module.exports = statsEndpoint((kind, rows, { year, season }) => ({
  seasons: seasonal(kind, rows).filter((s) => (!year || s.year === year) && (!season || s.season === season))
}));
