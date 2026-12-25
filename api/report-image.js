"use strict";

/** GET /share-image?data=… → 1200×630 PNG preview of a shared report. */
const path = require("path");
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas");
const R = require("../js/report-core.js");
const card = require("../js/report-card.js");

[["Regular", ""], ["Bold", "Bold"]].forEach(([weight, suffix]) => {
  GlobalFonts.registerFromPath(path.join(__dirname, "..", "assets", "fonts", "Inter-" + weight + ".ttf"), card.FONT + suffix);
});

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end("Method not allowed");
    return;
  }
  const query = req.query || Object.fromEntries(new URL(req.url, "http://localhost").searchParams);
  const result = R.decode(query.data);
  const canvas = createCanvas(card.WIDTH, card.HEIGHT);
  const ctx = canvas.getContext("2d");
  if (result.status === "ok") card.draw(ctx, result.report);
  else if (result.status === "expired") card.drawNotice(ctx, "This report has expired", "Open AEROVA for current weather and air quality.");
  else card.drawNotice(ctx, "Report not available", "This link is incomplete or invalid.");

  const png = await canvas.encode("png");
  // Social crawlers need the real status 200 to show the notice images too.
  res.statusCode = 200;
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Content-Length", png.length);
  res.setHeader("Cache-Control", result.status === "ok" ? "public, max-age=3600, s-maxage=3600" : "no-store");
  res.end(png);
};
