/* AEROVA shared-report payload: build, encode, decode, validate.
   Used by the browser (js/share.js) and by the serverless endpoints. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AEROVA_REPORT = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const SITE = "https://aerova.buildwithmusab.site";
  const HOUR = 3600 * 1000;
  const MAX_AGE_MS = 7 * 24 * HOUR;       // links expire after this
  const OLD_SNAPSHOT_MS = HOUR;           // viewers are warned after this
  const MAX_PAYLOAD_CHARS = 2000;

  // Keep these labels in step with bandFor() in js/script.js.
  const BANDS = {
    in: [[50, "Good", "#22c55e"], [100, "Satisfactory", "#eab308"], [200, "Moderate", "#f97316"], [300, "Poor", "#ef4444"], [400, "Very Poor", "#a855f7"], [500, "Severe", "#e11d48"]],
    us: [[50, "Good", "#22c55e"], [100, "Moderate", "#eab308"], [150, "Unhealthy for Sensitive Groups", "#f97316"], [200, "Unhealthy", "#ef4444"], [300, "Very Unhealthy", "#a855f7"], [500, "Hazardous", "#e11d48"]],
    eu: [[20, "Good", "#22c55e"], [40, "Fair", "#84cc16"], [60, "Moderate", "#eab308"], [80, "Poor", "#f97316"], [Infinity, "Very poor", "#ef4444"]]
  };
  const STANDARD_LABEL = { in: "India AQI", us: "US AQI", eu: "European AQI" };

  // Order of the values in a report's pollutant list (a.p).
  const POLLUTANTS = [["pm2_5", "PM2.5"], ["pm10", "PM10"], ["no2", "NO₂"], ["o3", "O₃"], ["so2", "SO₂"], ["co", "CO"]];

  /* India reports carry CPCB station sub-indices; others carry µg/m³ (CO is shown in mg/m³). */
  function pollutants(aq) {
    const india = aq.s === "in";
    return POLLUTANTS.map(([key, name], i) => {
      let value = aq.p[i];
      const unit = india ? "" : key === "co" ? "mg/m³" : "µg/m³";
      if (value !== null) {
        if (!india && key === "co") value /= 1000;
        value = String(value < 10 ? Math.round(value * 100) / 100 : value < 100 ? Math.round(value * 10) / 10 : Math.round(value));
      }
      return { key, name, value, unit, text: value === null ? "Unavailable" : (value + " " + unit).trim() };
    });
  }
  const pollutantHeading = (aq) => (aq.s === "in" ? "POLLUTANTS · CPCB STATION SUB-INDEX, NOT µg/m³" : "POLLUTANTS · CONCENTRATION");

  function band(aqi, standard) {
    const list = BANDS[standard] || BANDS.us;
    const hit = list.find((b) => aqi <= b[0]) || list[list.length - 1];
    return { label: hit[1], color: hit[2] };
  }

  // null means "unavailable" and must never turn into 0.
  function num(value, min, max) {
    if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  function text(value, max) {
    if (typeof value !== "string") return "";
    return value.replace(/[^\p{L}\p{M}\p{N} .,'’()\-&]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
  }

  const time = (value) => num(value, Date.UTC(2020, 0, 1), Date.UTC(2100, 0, 1));

  /* Normalises any input into a safe report, or returns null. */
  function sanitize(raw) {
    if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
    const t = time(raw.t);
    const city = text(raw.c, 60);
    if (t === null || !city) return null;

    let w = null;
    if (raw.w && typeof raw.w === "object") {
      const temp = num(raw.w.tp, -100, 70);
      const fetched = time(raw.w.f);
      if (temp !== null && fetched !== null) {
        w = {
          tp: Math.round(temp), ds: text(raw.w.ds, 40),
          hu: num(raw.w.hu, 0, 100), wd: num(raw.w.wd, 0, 500),
          o: time(raw.w.o), f: fetched, x: raw.w.x ? 1 : 0
        };
      }
    }

    let a = null;
    if (raw.a && typeof raw.a === "object") {
      const standard = Object.prototype.hasOwnProperty.call(STANDARD_LABEL, raw.a.s) ? raw.a.s : null;
      const value = num(raw.a.q, 0, 500);
      const fetched = time(raw.a.f);
      if (standard && value !== null && fetched !== null) {
        a = {
          q: Math.round(value), s: standard, k: raw.a.k === "m" ? "m" : "s",
          p: POLLUTANTS.map((_, i) => num(Array.isArray(raw.a.p) ? raw.a.p[i] : null, 0, standard === "in" ? 500 : 1000000)),
          st: text(raw.a.st, 70), o: time(raw.a.o), f: fetched, x: raw.a.x ? 1 : 0
        };
      }
    }

    if (!w && !a) return null;
    return { v: 1, t, c: city, n: text(raw.n, 60), z: num(raw.z, -50400, 50400) || 0, w, a };
  }

  function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(data) {
    const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  }

  function encode(report) { return toBase64Url(JSON.stringify(report)); }

  /* -> { status: "ok" | "expired" | "invalid", report } */
  function decode(data, now) {
    const invalid = { status: "invalid", report: null };
    if (typeof data !== "string" || !data || data.length > MAX_PAYLOAD_CHARS || !/^[A-Za-z0-9_-]+$/.test(data)) return invalid;
    let report;
    try { report = sanitize(JSON.parse(fromBase64Url(data))); } catch (_) { return invalid; }
    const current = now || Date.now();
    if (!report || report.t > current + 10 * 60 * 1000) return invalid;
    if (current - report.t > MAX_AGE_MS) return { status: "expired", report: null };
    return { status: "ok", report };
  }

  /* Builds a report from the dashboard state exposed by js/script.js. */
  function build(source, now) {
    if (!source || !source.city || !source.city.city) return null;
    const t = now || Date.now();
    const ms = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null);
    const wx = source.weather;
    const aq = source.aqi;
    const standard = aq && (aq.aqiScale === "cpcb" ? "in" : aq.aqiStandard === "European AQI" ? "eu" : "us");
    return sanitize({
      v: 1, t,
      c: source.city.city, n: source.city.country || "",
      z: source.tz,
      w: wx && {
        tp: wx.temp, ds: wx.desc || wx.main, hu: wx.humidity, wd: wx.wind == null ? null : Math.round(wx.wind),
        o: wx.observedAt || null, f: ms(source.weatherUpdatedAt), x: source.weatherStatus !== "live"
      },
      a: aq && {
        q: aq.aqi, s: standard, k: aq.aqiDataType === "model-based" ? "m" : "s",
        // Indian readings use the station's own values, never the separate model concentrations.
        p: POLLUTANTS.map(([key]) => {
          const list = standard === "in" ? aq.subs : aq.components;
          const value = num(list && list[key], 0, 1000000);
          return value === null ? null : Math.round(value * 100) / 100;
        }),
        st: aq.stationName, o: ms(aq.observationTime), f: ms(source.aqiUpdatedAt), x: source.aqiStatus !== "live"
      }
    });
  }

  function formatTime(ms, offsetSeconds) {
    const d = new Date(ms + offsetSeconds * 1000);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const two = (n) => String(n).padStart(2, "0");
    const abs = Math.abs(offsetSeconds);
    const zone = "UTC" + (offsetSeconds < 0 ? "-" : "+") + two(Math.floor(abs / 3600)) + ":" + two(Math.floor(abs % 3600 / 60));
    return d.getUTCDate() + " " + months[d.getUTCMonth()] + " " + d.getUTCFullYear() + ", " + two(d.getUTCHours()) + ":" + two(d.getUTCMinutes()) + " " + zone;
  }

  /* Data that was already old when the report was shared. */
  function staleWarnings(r) {
    const out = [];
    if (r.w && (r.w.x || r.t - (r.w.o || r.w.f) > HOUR)) out.push("weather");
    if (r.a && (r.a.x || r.t - (r.a.o || r.a.f) > 3 * HOUR)) out.push("AQI");
    return out;
  }

  function updatedLine(entry, z) {
    if (!entry) return "Unavailable";
    return entry.o ? "observed " + formatTime(entry.o, z) : "retrieved " + formatTime(entry.f, z) + " (observation time unavailable)";
  }

  function describe(r) {
    const place = [r.c, r.n].filter(Boolean).join(", ");
    const parts = [];
    parts.push(r.a ? STANDARD_LABEL[r.a.s] + " " + r.a.q + " (" + band(r.a.q, r.a.s).label + ")" : "AQI unavailable");
    parts.push(r.w ? r.w.tp + "°C" + (r.w.ds ? ", " + r.w.ds : "") : "Weather unavailable");
    const stale = staleWarnings(r);
    return {
      place,
      title: place + " weather & AQI report | AEROVA",
      summary: parts.join(" · "),
      description: parts.join(" · ") + ". Snapshot from " + formatTime(r.t, r.z) + ", not a live reading." +
        (stale.length ? " Older " + stale.join(" and ") + " data." : "")
    };
  }

  return {
    SITE, MAX_AGE_MS, OLD_SNAPSHOT_MS, STANDARD_LABEL,
    band, pollutants, pollutantHeading, sanitize, encode, decode, build, formatTime, staleWarnings, updatedLine, describe
  };
});
