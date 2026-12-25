"use strict";

/** GET /share?data=… → server-rendered report page with Open Graph metadata. */
const R = require("../js/report-core.js");

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Use the requesting host so previews also work on localhost and Vercel preview URLs.
function origin(req) {
  const host = String((req.headers && req.headers.host) || "");
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return "http://" + host;
  if (/^[a-z0-9-]+\.vercel\.app$/i.test(host)) return "https://" + host;
  return R.SITE;
}

function row(label, value) {
  return "<div><dt>" + escapeHtml(label) + "</dt><dd>" + escapeHtml(value) + "</dd></div>";
}

function reportBody(r, imageUrl) {
  const info = R.describe(r);
  const stale = R.staleWarnings(r);
  const age = Date.now() - r.t;
  let html = "<h1>" + escapeHtml(info.place) + "</h1>" +
    '<p class="sr-note">Snapshot shared ' + escapeHtml(R.formatTime(r.t, r.z)) + ". This is not a live reading.</p>";
  if (age > R.OLD_SNAPSHOT_MS) {
    const hours = Math.floor(age / 3600000);
    html += '<p class="sr-warn" role="alert">This snapshot is about ' + (hours < 48 ? hours + " hour" + (hours === 1 ? "" : "s") : Math.floor(hours / 24) + " days") + " old. Conditions may have changed.</p>";
  }
  if (stale.length) html += '<p class="sr-warn">The ' + stale.join(" and ") + " data was already old when this report was shared.</p>";
  html += '<img src="' + escapeHtml(imageUrl) + '" width="1200" height="630" alt="' + escapeHtml(info.description) + '" />';
  html += "<dl>" +
    row("Temperature", r.w ? r.w.tp + "°C" : "Unavailable") +
    row("Condition", r.w && r.w.ds ? r.w.ds : "Unavailable") +
    row("Humidity", r.w && r.w.hu != null ? r.w.hu + "%" : "Unavailable") +
    row("Wind", r.w && r.w.wd != null ? r.w.wd + " km/h" : "Unavailable") +
    row(r.a ? R.STANDARD_LABEL[r.a.s] : "AQI", r.a ? r.a.q + " · " + R.band(r.a.q, r.a.s).label : "Unavailable") +
    (r.a ? R.pollutants(r.a).map((p) => row(p.name + (r.a.s === "in" ? " (CPCB sub-index)" : ""), p.text)).join("") : row("Pollutants", "Unavailable")) +
    row("Weather data", R.updatedLine(r.w, r.z)) +
    row("AQI data", R.updatedLine(r.a, r.z)) +
    "</dl>";
  html += '<p class="sr-note">The values come from the link itself, as shared by its sender, and are not independently verified.</p>';
  return html;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.statusCode = 405;
    res.setHeader("Allow", "GET, HEAD");
    res.end("Method not allowed");
    return;
  }
  const query = req.query || Object.fromEntries(new URL(req.url, "http://localhost").searchParams);
  const result = R.decode(query.data);
  const base = origin(req);
  const ok = result.status === "ok";
  const suffix = ok ? "?data=" + query.data : "";
  const url = base + "/share" + suffix;
  const image = base + "/share-image" + suffix;

  let title, description, body;
  if (ok) {
    const info = R.describe(result.report);
    title = info.title;
    description = info.description;
    body = reportBody(result.report, image);
  } else {
    title = result.status === "expired" ? "Report expired | AEROVA" : "Report not available | AEROVA";
    description = result.status === "expired"
      ? "Shared reports expire after 7 days. Open AEROVA for current conditions."
      : "This report link is incomplete or invalid. Open AEROVA for current conditions.";
    body = "<h1>" + escapeHtml(title.split(" |")[0]) + "</h1><p>" + escapeHtml(description) + "</p>";
  }

  const meta = (attr, name, content) => "<meta " + attr + '="' + name + '" content="' + escapeHtml(content) + '" />';
  const html = '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" />' +
    '<meta name="viewport" content="width=device-width, initial-scale=1" />' +
    "<title>" + escapeHtml(title) + "</title>" +
    meta("name", "description", description) + meta("name", "robots", "noindex, follow") +
    meta("property", "og:type", "website") + meta("property", "og:site_name", "AEROVA") +
    meta("property", "og:title", title) + meta("property", "og:description", description) +
    meta("property", "og:url", url) + meta("property", "og:image", image) +
    meta("property", "og:image:type", "image/png") + meta("property", "og:image:width", "1200") +
    meta("property", "og:image:height", "630") + meta("property", "og:image:alt", description) +
    meta("name", "twitter:card", "summary_large_image") + meta("name", "twitter:title", title) +
    meta("name", "twitter:description", description) + meta("name", "twitter:image", image) +
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />' +
    '<link rel="stylesheet" href="/css/share.css" /></head>' +
    '<body class="sr-page"><main><a class="sr-brand" href="/">AEROVA</a>' + body +
    '<a class="sr-btn sr-btn--primary" href="/">Open the live dashboard</a></main></body></html>';

  res.statusCode = ok ? 200 : result.status === "expired" ? 410 : 400;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(html);
};
