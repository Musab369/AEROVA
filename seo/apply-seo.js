#!/usr/bin/env node
/**
 * AEROVA SEO patch. Usage (from the project root):
 *   node seo/apply-seo.js --dry-run     # report only
 *   node seo/apply-seo.js               # apply (writes <file>.pre-seo.bak once per file)
 *
 * Every edit is an exact find/replace that must match the expected number of times.
 * Edits that do not match (for example because your local file has moved on) are
 * skipped and reported; nothing is guessed. Safe to re-run: applied edits are detected.
 * Handles LF and CRLF files. Does not deploy anything.
 */
"use strict";
const fs = require("fs");
const path = require("path");

const root = process.cwd();
const dry = process.argv.includes("--dry-run");
const seoDir = __dirname;
const readSeo = (name) => fs.readFileSync(path.join(seoDir, name), "utf8").replace(/\r\n/g, "\n").replace(/\n+$/, "");

const headBlock = readSeo("head-block.html");
const learnSection = readSeo("learn-section.html");

/* helper: replace the text content that follows id="X"> */
const byId = (id, oldText, newText) => ({ find: `id="${id}">${oldText}<`, replace: `id="${id}">${newText}<` });
const NOTICE = (text) => `<p class="notice"><svg class="icon"><use href="#i-info"/></svg><span>${text}</span></p>`;

const edits = {
  "index.html": [
    /* ---- head ---- */
    { find: "<title>AEROVA – Urban Air Quality Assistant</title>", replace: headBlock },
    { find: '<meta name="description" content="Check weather forecasts and air quality for your location with clear, source-labeled readings and practical guidance from AEROVA." />',
      replace: '<meta name="description" content="Weather, 5-day forecast and AQI for any city, with PM2.5, PM10 and gas readings, a global air-quality map and a plain-language AQI guide. Every data source is labeled." />' },
    { find: '<link rel="stylesheet" href="css/style.css" />', replace: '<link rel="stylesheet" href="css/style.css" />\n  <link rel="stylesheet" href="css/learn.css" />' },

    /* ---- single H1: topbar title becomes a paragraph (same class, same styling; JS sets its textContent) ---- */
    { find: '<h1 class="topbar__title" id="pageTitle">Overview</h1>', replace: '<p class="topbar__title" id="pageTitle">Overview</p>' },

    /* ---- navigation ---- */
    { find: '<a class="nav__link" href="assistant.html" data-title="Ask the Agent">',
      replace: '<a class="nav__link" href="#learn" data-nav-link data-title="Learn About AQI">\n          <svg class="icon"><use href="#i-info"/></svg><span>Learn About AQI</span>\n        </a>\n        <a class="nav__link" href="assistant.html" data-title="Ask the Agent">' },

    /* ---- sample values baked into static HTML (JS overwrites them; crawlers and no-JS users should not see them as facts) ---- */
    { find: '<span class="tag tag--sample" data-source-tag>Sample data</span>', replace: '<span class="tag tag--sample" data-source-tag>Loading…</span>', count: 4 },
    { find: '<span class="hero-aqi-number" id="aqiNumber" data-target="164">164</span>', replace: '<span class="hero-aqi-number" id="aqiNumber">—</span>' },
    byId("aqiLabel", "Unhealthy", "Loading"),
    byId("aqiPrimary", "PM2.5", "—"),
    byId("heroPm25Val", "78.4 µg/m³", "—"),
    byId("heroPm10Val", "96 µg/m³", "—"),
    byId("heroNo2Val", "62 µg/m³", "—"),
    byId("heroO3Val", "118 µg/m³", "—"),
    byId("stationName", "CPCB / EPA Monitoring Station", "Air-quality source loading"),
    { find: 'id="scaleMarker" style="left:32.8%"><span>164</span>', replace: 'id="scaleMarker" style="left:0%"><span>—</span>' },
    byId("aqiText", "At AQI 164, everyone may begin to experience health effects, and sensitive groups may experience more serious effects. Limit prolonged outdoor exertion.", "Health guidance for the current AQI appears here once a reading is available."),
    byId("wxTemp", "29", "—"),
    byId("wxCond", "Hazy · Partly cloudy", "—"),
    byId("wxHum", "58 %", "—"),
    byId("wxWind", "9 km/h", "—"),
    byId("wxFeels", "29 °C", "—"),
    byId("wxVis", "3.2 km", "—"),
    byId("wxRain", "15 %", "—"),
    byId("weatherTempMain", "29", "—"),
    byId("weatherCondMain", "Hazy · Partly cloudy", "—"),
    byId("wxFeelsDetail", "31 °C", "—"),
    byId("wxHumidityDetail", "58 %", "—"),
    byId("wxWindDetail", "9 km/h", "—"),
    byId("wxVisibilityDetail", "3.2 km", "—"),
    byId("wxRainDetail", "15 %", "—"),
    byId("wxPressureDetail", "1013 hPa", "—"),
    byId("wxSunriseTime", "06:48 AM", "—"),
    byId("wxSunsetTime", "05:24 PM", "—"),
    byId("notifFoot", "Notifications are demonstration content.", "Alerts are generated from the latest available air-quality reading."),

    /* ---- misleading "live" wording ---- */
    { find: "Live AQI Map</span>", replace: "AQI Station Map</span>" },

    /* ---- Weather section ---- */
    { find: 'Current atmospheric conditions, 24-hour hourly outlook, and 5-day forecast for <span id="wxSectionCity">New Delhi</span>.',
      replace: 'Current conditions, a 24-hour outlook in 3-hour steps and a 5-day forecast for <span id="wxSectionCity">New Delhi</span>, from OpenWeather.' },
    { find: "<!-- Weather Dashboard Layout -->",
      replace: NOTICE("Current conditions are what OpenWeather reports for the selected coordinates, not a sensor at your exact spot. The 24-hour outlook and 5-day forecast are model forecasts in 3-hour steps and can change. Temperatures are in °C, wind in km/h and visibility in km.") + "\n\n          <!-- Weather Dashboard Layout -->" },
    { find: '<p class="card__sub">Hourly temperature, condition and rain chance</p>', replace: '<p class="card__sub">Temperature, condition and rain chance in 3-hour steps</p>' },

    /* ---- Air quality section ---- */
    { find: '<p class="section__sub">India AQI and pollutant sub-indices come from CPCB stations; concentration values are separate OpenWeather readings. International values use the labeled station or model provider.</p>',
      replace: '<p class="section__sub">The AQI, its main pollutant and the six pollutant readings for the selected city, with the source and time of each reading.</p>' },
    { find: '<div class="grid grid--pollutants" id="pollutantGrid" aria-live="polite"><!-- rendered by script.js --></div>',
      replace: NOTICE("For India, the AQI and pollutant sub-indices come from CPCB monitoring stations through a third-party feed; the concentrations shown beside them come separately from OpenWeather and may differ in time and place. Elsewhere, a recent OpenAQ station observation is used when available, otherwise an Open-Meteo CAMS model estimate. Station observations are measurements; model values are estimates. The India and US AQI scales are not interchangeable.") + '\n          <div class="grid grid--pollutants" id="pollutantGrid" aria-live="polite"><!-- rendered by script.js --></div>' },
    { find: '<h3 class="card__title" id="trend-title">AQI trend · last 24 hours</h3>', replace: '<h3 class="card__title" id="trend-title">AQI readings over time</h3>' },
    { find: "Hourly readings. Hover, tap or use arrow keys on a bar for details.", replace: "Shows the latest available reading; hourly AQI history is not available from the current data providers. Hover, tap or use arrow keys on a bar for details." },
    { find: 'aria-label="Hourly AQI bar chart (sample data)"', replace: 'aria-label="AQI bar chart"' },

    /* ---- Global map ---- */
    { find: '<p class="section__sub">Showing air quality for your selected location. Search for another city or click anywhere on the map to view a local air-quality estimate.</p>',
      replace: '<p class="section__sub">The map follows the city you select. Markers are OpenAQ monitoring stations where available; clicking the map shows a model-based estimate from Open-Meteo CAMS for that point, which is an estimate rather than a measurement. In India, CPCB station data is used.</p>' },

    /* ---- Health recommendations ---- */
    { find: '<div class="grid grid--reco" id="recoGrid"><!-- rendered by script.js --></div>',
      replace: '<p class="seo-note">The tips below follow the numeric AQI value: above 150, stay indoors where possible and use a mask and purifier; 101–150, sensitive groups should limit prolonged exertion; 100 or below, normal activity is fine for most people. They are fixed rules written in advance, not personal medical advice. People with asthma, heart or lung disease, children, older adults and pregnant people should follow their doctor\'s guidance. See the <a href="#learn">air quality guide</a> for what the numbers mean.</p>\n          <div class="grid grid--reco" id="recoGrid"><!-- rendered by script.js --></div>' },

    /* ---- Planner ---- */
    { find: '<p class="section__sub">A sample day arranged around the expected air quality.</p>',
      replace: '<p class="section__sub">Time-of-day suggestions for five common routines. When an hourly AQI forecast is available, each slot shows its expected AQI; when it is not, slots default to a cautious suggestion.</p>' },

    /* ---- Learn section (new) ---- */
    { find: "<!-- ============ ABOUT US ============ -->", replace: learnSection + "\n\n        <!-- ============ ABOUT US ============ -->" },

    /* ---- About ---- */
    { find: '<p class="section__sub">Understand Your Weather. Breathe Better.</p>', replace: '<p class="section__sub">What AEROVA shows, where its data comes from, and what it cannot tell you.</p>' },
    { find: '<span class="tag tag--emerald">Platform Vision</span>', replace: "" },
    { find: "AEROVA is a modern weather and air-quality platform designed to make environmental information accessible, understandable, and useful for everyone. Our goal is to help people stay informed about current weather conditions and air pollution through reliable data, intuitive visualizations, and a clean user experience.",
      replace: "AEROVA is a weather and air-quality dashboard developed by Musab Abdullah. It puts a city's current weather, five-day forecast and air-quality reading on one page, and labels where each number comes from." },
    { find: "Built with a passion for technology and innovation, AEROVA aims to make everyday environmental awareness simpler and smarter.",
      replace: "AEROVA does not run its own sensors. Weather comes from OpenWeather. In India, AQI and pollutant sub-indices come from CPCB monitoring stations through a third-party feed. Elsewhere it uses recent OpenAQ station observations when available, and otherwise Open-Meteo CAMS model estimates. Each reading is marked as live, last successful, or demo data, so you can tell a measurement from an estimate." },
    { find: "Real-Time AQI &amp; Weather", replace: "Weather and AQI together" },
    { find: "Continuous monitoring of PM2.5, PM10, gases, and atmospheric conditions with live accuracy.", replace: "Temperature, humidity, wind, visibility and rain chance beside the AQI and the individual pollutant readings for the selected city." },
    { find: "Smart Health Guidance", replace: "Rule-based health guidance" },
    { find: "Actionable outdoor recommendations, indoor air advice, and sensitive-group alerts.", replace: "Tips and a daily planner chosen from fixed rules based on the AQI value. They are general information, not medical advice." },
    { find: "Transparent &amp; Accessible", replace: "Labeled data sources" },
    { find: "Intuitive visual scales, EPA &amp; CPCB standard breakpoints, and clean data visualizations.", replace: "Station readings, model estimates, cached readings and demo data are marked differently, with observation times where the provider supplies them." },

    /* ---- Footer ---- */
    { find: "A modern environmental intelligence platform delivering accurate, real-time weather and air pollution metrics to help individuals and families make healthier daily decisions.",
      replace: "AEROVA shows weather, forecasts and air-quality readings from public data providers, with each source and data type labeled, to help people plan their day around local conditions." },
    { find: '<li><a href="#recommendations" class="footer-link">Guides</a></li>',
      replace: '<li><a href="#recommendations" class="footer-link">Health Guidance</a></li>\n                  <li><a href="#learn" class="footer-link">Learn About AQI</a></li>' }
  ],

  "assistant.html": [
    { find: "<title>AEROVA – AI Agent &amp; Assistant</title>",
      replace: '<title>AEROVA Assistant – Air Quality &amp; Weather Q&amp;A</title>\n  <link rel="canonical" href="https://aerova.buildwithmusab.site/assistant.html" />\n  <meta name="robots" content="index, follow" />' },
    { find: '<meta name="description" content="Ask the AEROVA environmental intelligence agent about air quality, weather, health guidance, and outdoor precautions." />',
      replace: '<meta name="description" content="A rule-based assistant that answers common questions about the air quality and weather shown on AEROVA, such as outdoor safety, masks, exercise and indoor air. It does not use an AI model." />' },
    { find: '<span class="status-dot"></span> Live Assistant</span>', replace: '<span class="status-dot"></span> Rule-based assistant</span>' },
    { find: "<strong>AEROVA Environmental Intelligence Agent</strong>", replace: "<strong>AEROVA Assistant</strong>" }
  ],

  "js/assistant.js": [
    { find: '"live telemetry"', replace: '"live readings"' },
    { find: "Connected · ${modeLabel}", replace: "Using ${modeLabel}" },
    { find: "AEROVA Agent telemetry response · ${context.city}", replace: "Rule-based reply · ${context.city} · not medical advice" },
    { find: "<p>Hello! I am your <strong>AEROVA Environmental Intelligence Agent</strong>.</p><p>I am calibrated for <strong>",
      replace: "<p>Hello! I am the <strong>AEROVA assistant</strong>, a rule-based helper that does not use an AI model.</p><p>I am using the latest readings saved for <strong>" }
  ],

  "legal-pages/privacy.html": [
    { find: "<title>Privacy Policy | AEROVA</title>", replace: '<title>Privacy Policy | AEROVA</title>\n  <link rel="canonical" href="https://aerova.buildwithmusab.site/legal-pages/privacy.html">\n  <meta name="robots" content="index, follow">' },
    { find: 'href="../index.html" aria-label="AEROVA home"', replace: 'href="/" aria-label="AEROVA home"' }
  ],
  "legal-pages/terms.html": [
    { find: "<title>Terms &amp; Conditions | AEROVA</title>", replace: '<title>Terms &amp; Conditions | AEROVA</title>\n  <link rel="canonical" href="https://aerova.buildwithmusab.site/legal-pages/terms.html">\n  <meta name="robots" content="index, follow">' },
    { find: 'href="../index.html" aria-label="AEROVA home"', replace: 'href="/" aria-label="AEROVA home"' }
  ]
};

let failures = 0;
for (const [file, list] of Object.entries(edits)) {
  const full = path.join(root, file);
  if (!fs.existsSync(full)) { console.log(`\n${file}: NOT FOUND (skipped)`); failures++; continue; }
  const original = fs.readFileSync(full, "utf8");
  const eol = original.includes("\r\n") ? "\r\n" : "\n";
  let text = original;
  console.log(`\n${file}`);
  for (const e of list) {
    const want = e.count || 1;
    const find = e.find;
    const replace = e.replace.replace(/\r?\n/g, eol);
    const found = text.split(find).length - 1;
    const label = find.length > 70 ? find.slice(0, 67).replace(/\s+/g, " ") + "…" : find;
    if (replace && text.includes(replace)) console.log(`  = already applied: ${label}`);
    else if (!replace && found === 0) console.log(`  = already removed: ${label}`);
    else if (found === want) { text = text.split(find).join(replace); console.log(`  ✔ ${label}`); }
    else { console.log(`  ✖ expected ${want} match(es), found ${found}: ${label}`); failures++; }
  }
  if (!dry && text !== original) {
    const bak = full + ".pre-seo.bak";
    if (!fs.existsSync(bak)) fs.writeFileSync(bak, original);
    fs.writeFileSync(full, text);
  }
}
console.log(`\n${dry ? "Dry run complete" : "Done"}. ${failures ? failures + " edit(s) need a manual look (see ✖ above)." : "All edits matched."}`);
process.exit(failures ? 1 : 0);
