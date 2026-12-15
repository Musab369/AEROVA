/* =========================================================
   AEROVA – Urban Air Quality Assistant
   Live weather, India station AQI, and international air-quality data

   Data flow
   1. The dashboard shows a loading state while live requests are pending.
   2. Weather and air-quality sources are requested and validated independently.
   3. Failed sources use labelled sample data only when no successful reading exists.

   Recommendations, planner and chat are RULE-BASED (no AI model).
   ========================================================= */
(function () {
  "use strict";

  document.documentElement.classList.add("js");

  const CFG = window.AEROVA_CONFIG || {};
  const DATA_STATE = window.AEROVA_DATA_STATE;
  const HOUR = 3600 * 1000;
  const WEATHER_CACHE_KEY = "aerova_last_weather";
  const AQI_CACHE_KEY = "aerova_last_aqi";

  /* ---------------------------------------------------------
     1. REFERENCE DATA
     --------------------------------------------------------- */
  const AQI_BANDS = [
    { max: 50,  key: "good",      label: "Good",                           color: "var(--aq-good)",
      health: "Air quality is satisfactory and poses little or no risk." },
    { max: 100, key: "moderate",  label: "Moderate",                       color: "var(--aq-moderate)",
      health: "Air quality is acceptable. Unusually sensitive people may notice symptoms; consider limiting prolonged outdoor exertion." },
    { max: 150, key: "sensitive", label: "Unhealthy for Sensitive Groups", color: "var(--aq-sensitive)",
      health: "Children, older adults and people with asthma or heart and lung disease may experience health effects. Limit prolonged outdoor exertion." },
    { max: 200, key: "unhealthy", label: "Unhealthy",                      color: "var(--aq-unhealthy)",
      health: "Everyone may begin to experience health effects, and sensitive groups may experience more serious effects. Limit prolonged outdoor exertion." },
    { max: 300, key: "very",      label: "Very Unhealthy",                 color: "var(--aq-very)",
      health: "Health alert: everyone may experience more serious effects. Avoid outdoor exertion." },
    { max: 500, key: "hazard",    label: "Hazardous",                      color: "var(--aq-hazard)",
      health: "Emergency conditions: everyone is likely to be affected. Stay indoors and avoid all outdoor exertion." }
  ];

  /* US EPA AQI breakpoints [conc low, conc high, AQI low, AQI high].
     OpenWeather and standard stations return µg/m³; `conv` converts to the unit EPA uses
     (µg/m³ for PM, ppb for O3/NO2/SO2, ppm for CO, at 25 °C). */
  const BREAKPOINTS = {
    pm2_5: { conv: 1,        bp: [[0, 9, 0, 50], [9.1, 35.4, 51, 100], [35.5, 55.4, 101, 150], [55.5, 125.4, 151, 200], [125.5, 225.4, 201, 300], [225.5, 325.4, 301, 400], [325.5, 500, 401, 500]] },
    pm10:  { conv: 1,        bp: [[0, 54, 0, 50], [55, 154, 51, 100], [155, 254, 101, 150], [255, 354, 151, 200], [355, 424, 201, 300], [425, 504, 301, 400], [505, 604, 401, 500]] },
    o3:    { conv: 0.509,    bp: [[0, 54, 0, 50], [55, 70, 51, 100], [71, 85, 101, 150], [86, 105, 151, 200], [106, 200, 201, 300], [201, 400, 301, 500]] },
    no2:   { conv: 0.532,    bp: [[0, 53, 0, 50], [54, 100, 51, 100], [101, 360, 101, 150], [361, 649, 151, 200], [650, 1249, 201, 300], [1250, 2049, 301, 500]] },
    so2:   { conv: 0.382,    bp: [[0, 35, 0, 50], [36, 75, 51, 100], [76, 185, 101, 150], [186, 304, 151, 200], [305, 604, 201, 300], [605, 1004, 301, 500]] },
    co:    { conv: 0.000873, bp: [[0, 4.4, 0, 50], [4.5, 9.4, 51, 100], [9.5, 12.4, 101, 150], [12.5, 15.4, 151, 200], [15.5, 30.4, 201, 300], [30.5, 50.4, 301, 500]] }
  };

  // scale converts OpenWeather's µg/m³ into the unit shown on the card
  const POLLUTANTS = [
    { key: "pm2_5", name: "PM2.5", full: "Fine particulate matter",   unit: "µg/m³", scale: 1 },
    { key: "pm10",  name: "PM10",  full: "Coarse particulate matter", unit: "µg/m³", scale: 1 },
    { key: "co",    name: "CO",    full: "Carbon monoxide",           unit: "mg/m³", scale: 0.001 },
    { key: "no2",   name: "NO₂",   full: "Nitrogen dioxide",          unit: "µg/m³", scale: 1 },
    { key: "so2",   name: "SO₂",   full: "Sulphur dioxide",           unit: "µg/m³", scale: 1 },
    { key: "o3",    name: "O₃",    full: "Ground-level ozone",        unit: "µg/m³", scale: 1 }
  ];
  const STATUS_LABEL = { good: "Good", moderate: "Moderate", high: "High" };

  /* ---- Sample data (fallback only; always labelled as sample) ---- */
  const SAMPLE_AQI = 164;
  const SAMPLE_COMPONENTS = { pm2_5: 78.4, pm10: 96, co: 1300, no2: 62, so2: 14, o3: 118 };
  const SAMPLE_WEATHER = { temp: 29, feels: 31, humidity: 58, wind: 9, visibility: 3.2, rainChance: 15, main: "Haze", desc: "Hazy" };
  const SAMPLE_HOURLY = [118, 112, 104, 98, 95, 101, 126, 158, 182, 171, 149, 138, 131, 127, 134, 146, 159, 176, 191, 183, 172, 168, 166, 164];
  const SAMPLE_DAY = [112, 105, 99, 94, 96, 104, 121, 135, 178, 171, 149, 128, 109, 98, 104, 121, 150, 176, 191, 183, 160, 128, 92, 88]; // AQI by hour of day

  const PLANNER_SLOTS = [
    { hour: 7,  time: "07:00", period: "Morning", icon: "i-sun",    title: "Morning routine",
      rec: { ok: "Air is fine. Open the windows for a while and enjoy a morning walk.",
             caution: "Keep windows closed and run an air purifier while you get ready. Keep any walk short.",
             avoid: "Keep windows closed and use a purifier. Skip the outdoor walk." } },
    { hour: 8,  time: "08:30", period: "Commute", icon: "i-bus",    title: "Work commute",
      rec: { ok: "Normal commute is fine. Walking or cycling are good options.",
             caution: "Prefer metro or a closed vehicle with recirculation on. A mask helps if you are sensitive.",
             avoid: "Wear an N95 mask. Prefer metro or a closed vehicle with recirculation on, and avoid walking along busy roads." } },
    { hour: 13, time: "13:00", period: "Midday",  icon: "i-coffee", title: "Midday break",
      rec: { ok: "A good window for a short walk or lunch outside.",
             caution: "Keep the break short and mask-on if you go outside. Indoor options are better.",
             avoid: "Stay indoors for your break and keep windows closed." } },
    { hour: 18, time: "18:00", period: "Evening", icon: "i-run",    title: "Evening exercise",
      rec: { ok: "Good conditions for outdoor exercise. Enjoy it.",
             caution: "Choose lighter exercise and avoid busy roads, or move indoors if you are sensitive.",
             avoid: "Move your workout indoors. Heavy breathing pulls pollutants deeper into the lungs." } },
    { hour: 22, time: "22:00", period: "Night",   icon: "i-moon",   title: "Night routine",
      rec: { ok: "Air is fine. A short ventilation before bed is a good idea.",
             caution: "Keep windows closed and run the purifier in the bedroom.",
             avoid: "Keep windows closed and run the purifier on low overnight." } }
  ];
  const SLOT_STATUS = {
    ok:      { text: "Good window" },
    caution: { text: "Use caution" },
    avoid:   { text: "Avoid exposure" }
  };

  /* ---------------------------------------------------------
     2. STATE & HELPERS
     --------------------------------------------------------- */
  const state = {
    data: null,            // composed view model for the dashboard
    city: null,            // { city, country, region, lat, lon }
    loading: true,
    initialLoading: true,
    contentLoading: true,
    dataKey: "",
    weatherStatus: "loading",
    aqiStatus: "loading",
    weatherData: null,
    aqiData: null,
    weatherUpdatedAt: null,
    aqiUpdatedAt: null,
    weatherError: "",
    aqiError: "",
    seq: 0,                // guards against out-of-order responses
    inFlightKey: "",
    shownAqi: 0,
    readNotifs: new Set(),
    chart: { range: 24 },
    refreshTimer: null
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function bandFor(aqi, scale) {
    const cpcb = scale === "cpcb" || (!scale && state.data && state.data.aqiScale === "cpcb");
    if (cpcb) {
      const bands = [
        { max: 50, key: "good", label: "Good", color: "var(--aq-good)", health: "Air quality is satisfactory and poses little or no risk." },
        { max: 100, key: "moderate", label: "Satisfactory", color: "var(--aq-moderate)", health: "Air quality is acceptable. Unusually sensitive people may notice symptoms." },
        { max: 200, key: "sensitive", label: "Moderate", color: "var(--aq-sensitive)", health: "Sensitive groups should reduce prolonged outdoor exertion." },
        { max: 300, key: "unhealthy", label: "Poor", color: "var(--aq-unhealthy)", health: "Everyone may experience health effects. Reduce outdoor exertion." },
        { max: 400, key: "very", label: "Very Poor", color: "var(--aq-very)", health: "Avoid prolonged outdoor activity and limit exposure." },
        { max: 500, key: "hazard", label: "Severe", color: "var(--aq-hazard)", health: "Health effects can affect everyone. Avoid outdoor exertion." }
      ];
      return bands.find((b) => aqi <= b.max) || bands[bands.length - 1];
    }
    if (scale === "global" && state.data && state.data.aqiStandard === "European AQI") {
      const bands = [
        { max: 20, label: "Good", color: "#16a34a", health: "Air quality is good." },
        { max: 40, label: "Fair", color: "#84cc16", health: "Air quality is fair." },
        { max: 60, label: "Moderate", color: "#eab308", health: "Air quality is moderate." },
        { max: 80, label: "Poor", color: "#f97316", health: "Air quality is poor. Consider reducing prolonged outdoor exertion." },
        { max: 100, label: "Very poor", color: "#dc2626", health: "Air quality is very poor. Reduce outdoor exertion." }
      ];
      return bands.find((b) => aqi <= b.max) || bands[bands.length - 1];
    }
    return AQI_BANDS.find((b) => aqi <= b.max) || AQI_BANDS[AQI_BANDS.length - 1];
  }
  function statusFor(sub) { return sub == null ? "unavailable" : sub <= 50 ? "good" : sub <= 100 ? "moderate" : "high"; }
  function isLive() { return state.aqiStatus === "live" && !!state.aqiData; }
  function isWeatherLive() { return state.weatherStatus === "live" && !!state.weatherData; }
  function aqiValueLabel() {
    if (state.aqiStatus === "live") return "Live";
    if (state.aqiData) return "Last successful reading";
    return "Sample data";
  }
  function formatLocalDateTime(date) {
    return date instanceof Date && !Number.isNaN(date.getTime())
      ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
      : "No successful update yet";
  }

  function iconSvg(id) { return '<svg class="icon" aria-hidden="true"><use href="#' + id + '"/></svg>'; }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  let toastTimer;
  function toast(message, ms, tone) {
    const t = $("#toast");
    t.textContent = message;
    t.classList.toggle("toast--primary", tone === "primary");
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; t.classList.remove("toast--primary"); }, ms || 3800);
  }

  function fmtValue(v) {
    if (v < 1) return v.toFixed(2);
    if (v < 100) return v.toFixed(1);
    return String(Math.round(v));
  }

  /* City-local time helpers: OpenWeather gives the city's UTC offset. */
  function localParts(date) {
    const s = new Date(date.getTime() + state.data.tz * 1000);
    return { h: s.getUTCHours(), m: s.getUTCMinutes() };
  }
  function fmtHour(date) {
    const { h } = localParts(date);
    return ((h + 11) % 12 + 1) + " " + (h >= 12 ? "PM" : "AM");
  }
  function fmtClock(date) {
    const { h, m } = localParts(date);
    return String((h + 11) % 12 + 1).padStart(2, "0") + ":" + String(m).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM");
  }

  /* ---------------------------------------------------------
     3. AQI CALCULATION (US EPA formula)
     --------------------------------------------------------- */
  function subIndex(key, microgramsPerM3) {
    const def = BREAKPOINTS[key];
    if (!def) return 0;
    const c = Math.max(0, (microgramsPerM3 || 0) * def.conv);
    for (const [cl, ch, il, ih] of def.bp) {
      if (c <= ch) return Math.max(il, Math.round(((ih - il) / (ch - cl)) * (c - cl) + il));
    }
    // Smooth linear extrapolation if concentration exceeds highest bracket (capped at 500)
    const last = def.bp[def.bp.length - 1];
    const [cl, ch, il, ih] = last;
    const extrapolated = Math.round(((ih - il) / (ch - cl)) * (c - cl) + il);
    return Math.min(500, Math.max(ih, extrapolated));
  }

  function computeAqi(components) {
    const subs = {};
    let primary = "pm2_5";
    POLLUTANTS.forEach((p) => {
      subs[p.key] = subIndex(p.key, components[p.key]);
      if (subs[p.key] > subs[primary]) primary = p.key;
    });
    return { aqi: subs[primary], primary, subs };
  }

  /* ---------------------------------------------------------
     4. DATA LAYER
     --------------------------------------------------------- */
  class ApiError extends Error {}

  function isFiniteNumber(value) {
    return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  }

  function locationCacheId(city) {
    return [city.city || "", Number(city.lat).toFixed(4), Number(city.lon).toFixed(4), city.stationName || ""].join("|").toLowerCase();
  }

  function validWeatherCache(data) {
    return !!(data && data.weather && isFiniteNumber(data.weather.temp) &&
      isFiniteNumber(data.weather.humidity) && typeof data.weather.main === "string" &&
      typeof data.weather.desc === "string" &&
      (!data.weather.hourly || (Array.isArray(data.weather.hourly) && data.weather.hourly.every((entry) => entry && isFiniteNumber(entry.temp)))) &&
      (!data.weather.weekly || (Array.isArray(data.weather.weekly) && data.weather.weekly.every((entry) => entry && isFiniteNumber(entry.min) && isFiniteNumber(entry.max)))));
  }

  function validAqiCache(data) {
    return !!(data && isFiniteNumber(data.aqi) && Number(data.aqi) >= 0 && Number(data.aqi) <= 500 &&
      data.subs && typeof data.subs === "object" && data.components && typeof data.components === "object" &&
      ["pm2_5", "pm10", "co", "no2", "so2", "o3"].every((key) => data.subs[key] == null || isFiniteNumber(data.subs[key])) &&
      (!data.hourly || (Array.isArray(data.hourly) && data.hourly.every((entry) => entry && Number.isFinite(new Date(entry.t).getTime()) && isFiniteNumber(entry.v)))) &&
      (!data.forecast || (Array.isArray(data.forecast) && data.forecast.every((entry) => entry && Number.isFinite(new Date(entry.t).getTime()) && isFiniteNumber(entry.v)))));
  }

  function reviveCachedData(source, data) {
    if (data.updatedAt) data.updatedAt = new Date(data.updatedAt);
    if (source === "aqi") {
      if (data.observationTime) data.observationTime = new Date(data.observationTime);
      ["hourly", "forecast"].forEach((key) => {
        if (Array.isArray(data[key])) data[key] = data[key].map((entry) => Object.assign({}, entry, { t: new Date(entry.t) }));
      });
    }
    return data;
  }

  function readCachedSource(source, city) {
    try {
      const key = source === "weather" ? WEATHER_CACHE_KEY : AQI_CACHE_KEY;
      const record = JSON.parse(localStorage.getItem(key));
      const validate = source === "weather" ? validWeatherCache : validAqiCache;
      const updatedAt = record && new Date(record.updatedAt);
      if (!record || record.location !== locationCacheId(city) || !validate(record.data) || !updatedAt || Number.isNaN(updatedAt.getTime())) return null;
      return { data: reviveCachedData(source, record.data), updatedAt };
    } catch (e) { return null; }
  }

  function saveCachedSource(source, city, data, updatedAt) {
    const validate = source === "weather" ? validWeatherCache : validAqiCache;
    if (!validate(data) || !(updatedAt instanceof Date) || Number.isNaN(updatedAt.getTime())) return;
    try {
      localStorage.setItem(source === "weather" ? WEATHER_CACHE_KEY : AQI_CACHE_KEY, JSON.stringify({
        location: locationCacheId(city), city: { city: city.city, country: city.country, region: city.region, lat: city.lat, lon: city.lon, stationName: city.stationName || "" },
        updatedAt: updatedAt.toISOString(), data
      }));
    } catch (e) { /* storage can be disabled or full; live data still works */ }
  }

  async function owm(path, params = {}) {
    if (window.location.protocol === "file:") {
      throw new ApiError("Live backend requires serving via Vercel ('vercel dev' or deployed URL), not file://.");
    }

    const query = new URLSearchParams({ type: path });
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        query.set(key, String(value));
      }
    });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);

    let res, text;
    try {
      res = await fetch("/api/weather?" + query.toString(), {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal
      });
      // Keep the deadline active through body reading; fetch() can resolve at
      // headers while the response body is still stalled.
      text = await res.text();
    } catch (e) {
      throw new ApiError(
        e.name === "AbortError"
          ? "Weather request timed out."
          : "Could not reach AEROVA weather server."
      );
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      data = null;
    }

    if (!res.ok) {
      if (res.status === 404 && !(data && data.error)) {
        throw new ApiError("Backend /api/weather not found (use 'vercel dev' locally or deploy to Vercel).");
      }
      throw new ApiError((data && data.error) || "Weather API error (" + res.status + ").");
    }

    if (!data) throw new ApiError("Invalid response from weather server.");
    return data;
  }

  /** Fetch CPCB station records through Aerova's serverless proxy. */
  async function airQualityFetch(params = {}) {
    if (window.location.protocol === "file:") {
      throw new ApiError("Live backend requires serving via Vercel ('vercel dev' or deployed URL), not file://.");
    }

    const query = new URLSearchParams(params);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);

    let res, text;
    try {
      res = await fetch("/api/airquality?" + query.toString(), {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal
      });
      // Include response body reading in the request deadline too.
      text = await res.text();
    } catch (e) {
      throw new ApiError(e.name === "AbortError" ? "Air quality station request timed out." : "Could not reach AEROVA air quality server.");
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (e) {
      data = null;
    }

    if (!res.ok) {
      if (res.status === 404 && !(data && data.error)) {
        throw new ApiError("Backend /api/airquality not found (use 'vercel dev' locally or deploy to Vercel).");
      }
      throw new ApiError((data && data.error) || "Air quality API error (" + res.status + ").");
    }

    if (!data || data.status !== "ok" || !Array.isArray(data.data)) {
      throw new ApiError((data && data.error) || "No air quality station data was returned for this location.");
    }
    return data.data;
  }

  async function globalAirQualityFetch(city, forceRefresh) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    let response, text;
    try {
      const params = new URLSearchParams({ lat: city.lat, lon: city.lon, type: "hybrid" });
      if (forceRefresh) params.set("refresh", "1");
      response = await fetch("/api/global-airquality?" + params, { method: "GET", cache: "no-store", signal: ctrl.signal });
      text = await response.text();
    } catch (error) {
      throw new ApiError(error.name === "AbortError" ? "Global air-quality request timed out." : "Could not reach AEROVA global air-quality server.");
    } finally { clearTimeout(timer); }
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    if (!response.ok || !data || data.status !== "ok") throw new ApiError((data && data.error) || "Global air-quality data is unavailable.");
    if (!isFiniteNumber(data.aqi) || Number(data.aqi) < 0 || Number(data.aqi) > 500 || !data.dataProvider || !data.dataType || !data.observationTime) {
      throw new ApiError("Global air-quality service returned an incomplete reading.");
    }
    return data;
  }

  function concentrationInMicrograms(value, unit, pollutantKey) {
    if (!isFiniteNumber(value)) return null;
    const n = Number(value);
    const u = String(unit || "").toLowerCase().replace(/μ/g, "µ").replace(/\s/g, "").replace(/³/g, "3");
    if (["µg/m3", "ug/m3", "µg/m^3", "ug/m^3"].includes(u)) return n;
    if (["mg/m3", "mg/m^3"].includes(u)) return n * 1000;
    if (["g/m3", "g/m^3"].includes(u)) return n * 1000000;
    const ppbFactors = { co: 1.145, no2: 1.88, so2: 2.62, o3: 1.96 };
    if (u === "ppb" && ppbFactors[pollutantKey]) return n * ppbFactors[pollutantKey];
    if (u === "ppm" && ppbFactors[pollutantKey]) return n * ppbFactors[pollutantKey] * 1000;
    return null;
  }

  const historyLocationCache = new Map();

  async function resolveHistoryLocation(city) {
    if (!city || city.tracked || !city.city || !isFiniteNumber(city.lat) || !isFiniteNumber(city.lon)) return null;
    const cacheKey = locationCacheId(city);
    if (historyLocationCache.has(cacheKey)) return historyLocationCache.get(cacheKey);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const res = await fetch("/api/history/location", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: city.city, lat: Number(city.lat), lon: Number(city.lon) }),
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.status === "ok" && data.location && data.location.id) {
        historyLocationCache.set(cacheKey, data.location);
        return data.location;
      }
    } catch (_) { /* fall back to transient coordinate lookup */ }
    finally { clearTimeout(timer); }
    return null;
  }

  async function fetchHourlyAqiTrend(city, forceRefresh, resolvedLocation) {
    if (window.location.protocol === "file:" || !city || !isFiniteNumber(city.lat) || !isFiniteNumber(city.lon)) return null;
    const location = resolvedLocation !== undefined ? resolvedLocation : await resolveHistoryLocation(city);
    const params = new URLSearchParams({ hours: "24" });
    if (location && location.id) params.set("id", location.id);
    else {
      params.set("lat", String(city.lat));
      params.set("lon", String(city.lon));
      if (city.country) params.set("country", String(city.country));
    }
    if (forceRefresh) params.set("refresh", "1");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch("/api/history/hourly-air-quality?" + params.toString(), {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.status !== "ok" || !Array.isArray(data.hours) || !data.hours.length) return null;
      const hourly = data.hours
        .map((h) => ({ t: new Date(h.observed_at), v: Math.round(Number(h.aqi)) }))
        .filter((h) => !Number.isNaN(h.t.getTime()) && Number.isFinite(h.v));
      if (!hourly.length) return null;
      const isIndiaTrend = data.aqiStandardCode === "india_naqi" || data.aqiStandard === "India AQI";
      return {
        locationId: location && location.id ? location.id : null,
        hourly,
        hourlySource: data.source || (isIndiaTrend ? "India CPCB station feed" : "OpenAQ"),
        hourlyStandard: data.aqiStandard || (isIndiaTrend ? "India AQI" : "US AQI"),
        hourlyScale: isIndiaTrend ? "cpcb" : "us",
        hourlyStored: !!data.stored
      };
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function persistLiveHourlySnapshot(locationId, snapshot) {
    if (!locationId || !snapshot || !isFiniteNumber(snapshot.aqi)) return Promise.resolve(false);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    return fetch("/api/history/hourly-air-quality?id=" + encodeURIComponent(locationId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
      signal: ctrl.signal
    }).then((res) => res.ok).catch(() => false).finally(() => clearTimeout(timer));
  }

  async function fetchGlobalAqiData(city, forceRefresh) {
    const [result, trend] = await Promise.all([
      globalAirQualityFetch(city, forceRefresh),
      fetchHourlyAqiTrend(city, forceRefresh).catch(() => null)
    ]);
    const values = result.pollutants || {}, units = result.pollutantUnits || {};
    const components = {};
    POLLUTANTS.forEach((p) => { components[p.key] = concentrationInMicrograms(values[p.key], units[p.key], p.key); });
    const calculated = computeAqi(components);
    const subs = {};
    POLLUTANTS.forEach((p) => { subs[p.key] = components[p.key] == null ? null : calculated.subs[p.key]; });
    const observed = new Date(result.observationTime);
    const updatedAt = new Date(result.lastSuccessfulUpdate || Date.now());
    const observedValid = !Number.isNaN(observed.getTime());
    if (trend && trend.locationId && result.dataType === "monitoring-station") {
      persistLiveHourlySnapshot(trend.locationId, {
        aqi: Number(result.aqi),
        aqiStandard: result.aqiStandard === "European AQI" ? "european_aqi" : "us_aqi",
        aqiSource: result.dataProvider || "OpenAQ",
        measurementType: "station",
        observedAt: (observedValid ? observed : updatedAt).toISOString(),
        pollutants: components
      });
    }
    const hasTrend = !!(trend && trend.hourly && trend.hourly.length);
    return {
      source: "live",
      aqiProvider: result.dataProvider,
      aqiDataType: result.dataType,
      aqiScale: "global",
      aqiStandard: result.aqiStandard,
      aqiCategory: result.category,
      aqi: Number(result.aqi),
      primary: calculated.primary,
      subs,
      components,
      stationName: result.stationName || result.location || city.city,
      updatedAt,
      observationTime: observedValid ? observed : null,
      hourly: hasTrend ? trend.hourly : [{ t: observedValid ? observed : updatedAt, v: Number(result.aqi) }],
      hourlySource: hasTrend ? trend.hourlySource : null,
      hourlyStandard: hasTrend ? trend.hourlyStandard : result.aqiStandard,
      hourlyScale: hasTrend ? trend.hourlyScale : "global",
      hourlyStored: hasTrend ? trend.hourlyStored : false,
      forecast: []
    };
  }

  async function cpcbCityStations(city, station) {
    const params = { type: "city", city };
    if (station) params.station = station;
    return airQualityFetch(params);
  }

  async function fetchWeatherData(city) {
    const coords = { lat: city.lat, lon: city.lon };
    const [wx, wxFc] = await Promise.all([
      owm("weather", Object.assign({ units: "metric" }, coords)),
      // OpenWeather's standard endpoint returns 3-hour intervals; 40 entries
      // are its full five-day forecast window.
      owm("forecast", Object.assign({ units: "metric", cnt: 40 }, coords)).catch(() => null)
    ]);
    const main = wx && wx.main;
    if (!main || !isFiniteNumber(main.temp) || !isFiniteNumber(main.humidity) || !Array.isArray(wx.weather) || !wx.weather[0]) {
      throw new ApiError("Weather service returned incomplete current conditions.");
    }

    const receivedAt = new Date();
    const tzOffset = Number.isFinite(Number(wx.timezone)) ? Number(wx.timezone) : 0;
    const localDayKey = new Date(receivedAt.getTime() + tzOffset * 1000).toISOString().slice(0, 10);
    const todayForecastTemps = (wxFc && Array.isArray(wxFc.list) ? wxFc.list : [])
      .filter((item) => {
        if (!item || !isFiniteNumber(item.dt) || !item.main) return false;
        const itemDayKey = new Date((Number(item.dt) + tzOffset) * 1000).toISOString().slice(0, 10);
        return itemDayKey === localDayKey;
      })
      .flatMap((item) => [
        isFiniteNumber(item.main.temp_min) ? Number(item.main.temp_min) : Number(item.main.temp),
        isFiniteNumber(item.main.temp_max) ? Number(item.main.temp_max) : Number(item.main.temp)
      ])
      .filter(Number.isFinite);
    // The current-weather endpoint's temp_min/temp_max are location-range
    // fields, not today's min/max. Build today's range from date-matched
    // forecast intervals plus the observed current temperature.
    if (todayForecastTemps.length) todayForecastTemps.push(Number(main.temp));
    const dailyTempMin = todayForecastTemps.length ? Math.round(Math.min.apply(null, todayForecastTemps)) : null;
    const dailyTempMax = todayForecastTemps.length ? Math.round(Math.max.apply(null, todayForecastTemps)) : null;
    const nextFc = wxFc && wxFc.list && wxFc.list.find((item) => item && item.main && isFiniteNumber(item.main.temp));
    const weatherHourly = (wxFc && Array.isArray(wxFc.list) ? wxFc.list : [])
      .filter((item) => item && isFiniteNumber(item.dt) && item.main && isFiniteNumber(item.main.temp))
      .slice(0, 8)
      .map((item) => {
        const dt = new Date((item.dt + tzOffset) * 1000);
        const h = dt.getUTCHours();
        return {
          time: ((h + 11) % 12 + 1) + " " + (h >= 12 ? "PM" : "AM"),
          temp: Math.round(item.main.temp),
          icon: weatherIcon((item.weather && item.weather[0] && item.weather[0].main) || "Clear"),
          pop: item.pop != null ? Math.round(item.pop * 100) : 0,
          desc: (item.weather && item.weather[0] && item.weather[0].description) || ""
        };
      });
    const weatherWeekly = buildWeeklyForecastFromFc(wxFc, main.temp, tzOffset);
    let sunriseStr = "", sunsetStr = "";
    if (wx.sys && isFiniteNumber(wx.sys.sunrise) && isFiniteNumber(wx.sys.sunset)) {
      const sRise = new Date((wx.sys.sunrise + tzOffset) * 1000);
      const sSet = new Date((wx.sys.sunset + tzOffset) * 1000);
      const rh = sRise.getUTCHours(), rm = sRise.getUTCMinutes();
      const sh = sSet.getUTCHours(), sm = sSet.getUTCMinutes();
      sunriseStr = String((rh + 11) % 12 + 1).padStart(2, "0") + ":" + String(rm).padStart(2, "0") + " " + (rh >= 12 ? "PM" : "AM");
      sunsetStr = String((sh + 11) % 12 + 1).padStart(2, "0") + ":" + String(sm).padStart(2, "0") + " " + (sh >= 12 ? "PM" : "AM");
    }
    return {
      updatedAt: receivedAt,
      tz: tzOffset,
      weather: {
        temp: Number(main.temp),
        feels: isFiniteNumber(main.feels_like) ? Number(main.feels_like) : null,
        humidity: Number(main.humidity),
        pressure: isFiniteNumber(main.pressure) ? Number(main.pressure) : null,
        tempMin: dailyTempMin,
        tempMax: dailyTempMax,
        wind: wx.wind && isFiniteNumber(wx.wind.speed) ? Number(wx.wind.speed) * 3.6 : null,
        visibility: isFiniteNumber(wx.visibility) ? Number(wx.visibility) / 1000 : null,
        rainChance: nextFc && nextFc.pop != null ? Math.round(nextFc.pop * 100) : null,
        sunriseStr, sunsetStr,
        main: wx.weather[0].main || "",
        desc: wx.weather[0].description || "",
        hourly: weatherHourly,
        weekly: weatherWeekly
      }
    };
  }

  async function fetchAqiData(city, opts) {
    if (city.country && String(city.country).trim().toLowerCase() !== "india") return fetchGlobalAqiData(city, !!(opts && opts.forceRefresh));
    const forceRefresh = !!(opts && opts.forceRefresh);
    const [stationResults, openWeatherPollution, location] = await Promise.all([
      city.stationName
        ? airQualityFetch({ type: "station", city: city.city, station: city.stationName })
        : airQualityFetch({ type: "station", lat: city.lat, lon: city.lon }),
      owm("air_pollution", { lat: city.lat, lon: city.lon }).catch(() => null),
      resolveHistoryLocation(city).catch(() => null)
    ]);
    if (!Array.isArray(stationResults)) throw new ApiError("Air-quality service returned an invalid station list.");
    const station = (stationResults || []).find((item) => item && item.station && (!city.stationName || item.station.toLowerCase() === city.stationName.toLowerCase()))
      || (stationResults || []).find((item) => item && item.station);
    const aqi = station && Number(station.aqi);
    if (!station || !Number.isFinite(aqi) || aqi < 0 || aqi > 500) {
      throw new ApiError("No valid CPCB air-quality station reading was returned for this location.");
    }
    const pollutantKeys = { pm2_5: "PM25", pm10: "PM10", no2: "NO2", so2: "SO2", co: "CO", o3: "OZONE" };
    const subs = {};
    POLLUTANTS.forEach((pollutant) => {
      const raw = station.pollutants && station.pollutants[pollutantKeys[pollutant.key]];
      const value = raw == null ? NaN : Number(raw);
      subs[pollutant.key] = Number.isFinite(value) ? value : null;
    });
    const primaryKey = String(station.main_pollutant || "").toUpperCase().replace(".", "");
    const primary = Object.keys(pollutantKeys).find((key) => pollutantKeys[key] === primaryKey)
      || POLLUTANTS.reduce((best, pollutant) => subs[pollutant.key] > subs[best] ? pollutant.key : best, "pm2_5");
    const observedAt = station.updated ? new Date(station.updated) : null;
    const observationTime = observedAt && !Number.isNaN(observedAt.getTime()) ? observedAt : null;
    const updatedAt = new Date();
    const pollution = openWeatherPollution && Array.isArray(openWeatherPollution.list)
      ? openWeatherPollution.list.find((item) => item && item.components)
      : null;
    const rawComponents = pollution && pollution.components || {};
    const components = {};
    ["pm2_5", "pm10", "co", "no2", "so2", "o3"].forEach((key) => {
      const value = rawComponents[key] == null ? NaN : Number(rawComponents[key]);
      const previousValue = state.aqiData && state.aqiData.components && state.aqiData.components[key];
      const previous = previousValue == null ? NaN : Number(previousValue);
      components[key] = Number.isFinite(value) && value >= 0
        ? value
        : Number.isFinite(previous) && previous >= 0 ? previous : null;
    });
    if (location && location.id) {
      await persistLiveHourlySnapshot(location.id, {
        aqi,
        aqiStandard: "india_naqi",
        aqiSource: "India CPCB station feed",
        measurementType: "station",
        observedAt: (observationTime || updatedAt).toISOString(),
        pollutants: components
      });
    }
    const trend = await fetchHourlyAqiTrend(city, forceRefresh, location).catch(() => null);
    const hasTrend = !!(trend && trend.hourly && trend.hourly.length);
    return {
      source: "live",
      aqiProvider: "CPCB Station",
      aqiScale: "cpcb",
      aqiStandard: "India AQI",
      aqi,
      primary,
      subs,
      components,
      stationName: station.station,
      stationCategory: station.category,
      updatedAt,
      observationTime,
      hourly: hasTrend ? trend.hourly : (observationTime ? [{ t: observationTime, v: aqi }] : []),
      hourlySource: hasTrend ? trend.hourlySource : "India CPCB station feed",
      hourlyStandard: hasTrend ? trend.hourlyStandard : "India AQI",
      hourlyScale: hasTrend ? trend.hourlyScale : "cpcb",
      hourlyStored: hasTrend ? trend.hourlyStored : false,
      forecast: []
    };
  }

  function generateSampleWeatherHourly(baseTemp) {
    const hours = ["12 AM", "3 AM", "6 AM", "9 AM", "12 PM", "3 PM", "6 PM", "9 PM"];
    const tempOffsets = [-4, -5, -3, 1, 4, 3, 0, -2];
    const icons = ["i-moon", "i-moon", "i-sun", "i-sun", "i-cloud", "i-sun", "i-cloud", "i-moon"];
    const pops = [5, 5, 10, 15, 20, 15, 10, 5];
    return hours.map((h, i) => ({
      time: h,
      temp: Math.round(baseTemp + tempOffsets[i]),
      icon: icons[i],
      pop: pops[i],
      desc: i === 4 ? "Partly cloudy" : "Clear"
    }));
  }

  function generateSampleWeatherWeekly(baseTemp) {
    const days = ["Today", "Tomorrow", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const conds = ["Partly cloudy", "Hazy sun", "Mostly sunny", "Sunny & clear", "Scattered clouds", "Passing shower", "Clear"];
    const icons = ["i-cloud", "i-sun", "i-sun", "i-sun", "i-cloud", "i-drop", "i-sun"];
    const rain = [15, 10, 5, 0, 20, 45, 10];
    const minDeltas = [-6, -7, -5, -6, -4, -5, -6];
    const maxDeltas = [3, 4, 3, 5, 2, 1, 3];
    return days.slice(0, 5).map((day, i) => ({
      day,
      cond: conds[i],
      icon: icons[i],
      rain: rain[i],
      min: Math.round(baseTemp + minDeltas[i]),
      max: Math.round(baseTemp + maxDeltas[i])
    }));
  }

  function buildWeeklyForecastFromFc(wxFc, baseTemp, tzOffset) {
    const records = wxFc && Array.isArray(wxFc.list)
      ? wxFc.list.filter((item) => item && isFiniteNumber(item.dt) && item.main && isFiniteNumber(item.main.temp))
      : [];
    if (!records.length) {
      return [];
    }
    const daysMap = new Map();
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    records.forEach((item) => {
      const dt = new Date((Number(item.dt) + tzOffset) * 1000);
      const dayKey = dt.toISOString().slice(0, 10);
      const dayName = dayNames[dt.getUTCDay()];
      if (!daysMap.has(dayKey)) {
        daysMap.set(dayKey, {
          day: dayName,
          temps: [],
          pops: [],
          main: item.weather && item.weather[0] ? item.weather[0].main : "Clear",
          desc: item.weather && item.weather[0] ? item.weather[0].description : "Clear"
        });
      }
      const dObj = daysMap.get(dayKey);
      dObj.temps.push(Number(item.main.temp));
      if (isFiniteNumber(item.pop)) dObj.pops.push(Number(item.pop) * 100);
    });
    const result = [];
    let idx = 0;
    for (const [, val] of daysMap) {
      if (idx >= 5) break;
      const min = Math.round(Math.min.apply(null, val.temps));
      const max = Math.round(Math.max.apply(null, val.temps));
      const popAvg = val.pops.length ? Math.round(val.pops.reduce((a, b) => a + b, 0) / val.pops.length) : 0;
      result.push({
        day: idx === 0 ? "Today" : idx === 1 ? "Tomorrow" : val.day,
        cond: cap(val.desc),
        icon: weatherIcon(val.main),
        rain: popAvg,
        min,
        max
      });
      idx++;
    }
    return result;
  }

  const CITY_PROFILES = {
    "Patna":     { aqi: 182, pm2_5: 114.5, pm10: 168, temp: 27, cond: "Hazy sunshine", humidity: 58, wind: 6.5 },
    "Katihar":   { aqi: 317, pm2_5: 234.0, pm10: 304, temp: 26, cond: "Smoky haze · Hazardous", humidity: 49, wind: 5.8 },
    "New Delhi": { aqi: 248, pm2_5: 198.5, pm10: 274, temp: 28, cond: "Hazy · Smoky", humidity: 55, wind: 6 },
    "Mumbai":    { aqi: 138, pm2_5: 50.8, pm10: 112, temp: 31, cond: "Humid · Partly cloudy", humidity: 76, wind: 14 },
    "Bengaluru": { aqi: 62,  pm2_5: 17.2, pm10: 48, temp: 24, cond: "Clear · Mild breeze", humidity: 62, wind: 12 },
    "Kolkata":   { aqi: 195, pm2_5: 141.2, pm10: 210, temp: 27, cond: "Foggy · Poor air", humidity: 68, wind: 8 },
    "Lahore":    { aqi: 317, pm2_5: 234.0, pm10: 304, temp: 26, cond: "Smoky haze · Hazardous", humidity: 49, wind: 5.8 },
    "Beijing":   { aqi: 115, pm2_5: 41.5, pm10: 85, temp: 16, cond: "Clear sky", humidity: 38, wind: 16 }
  };

  function buildSample(targetCity) {
    const c = targetCity || state.city || { city: "New Delhi" };
    const name = c.city || "New Delhi";
    let prof = CITY_PROFILES[name];
    if (!prof) {
      let hash = 0;
      for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) & 0xffff;
      const baseAqi = 48 + (hash % 255);
      prof = {
        aqi: baseAqi,
        pm2_5: Math.round(baseAqi * 0.74 * 10) / 10,
        pm10: Math.round(baseAqi * 1.18),
        temp: 18 + (hash % 16),
        cond: baseAqi > 200 ? "Smoky haze" : baseAqi > 100 ? "Hazy sunshine" : "Clear & fresh",
        humidity: 40 + (hash % 45),
        wind: 5 + (hash % 15)
      };
    }

    const now = new Date();
    const base = new Date(now); base.setMinutes(0, 0, 0);
    const tz = -now.getTimezoneOffset() * 60;
    const comps = {
      pm2_5: prof.pm2_5,
      pm10: prof.pm10,
      co: Math.round(prof.aqi * 8.5),
      no2: Math.round(prof.aqi * 0.42),
      so2: Math.round(prof.aqi * 0.12),
      o3: Math.round(prof.aqi * 0.6)
    };
    const calc = computeAqi(comps);

    const hourly = SAMPLE_HOURLY.map((v, i) => {
      const scaled = Math.max(20, Math.round(prof.aqi * (v / 164)));
      return { t: new Date(base.getTime() - (SAMPLE_HOURLY.length - 1 - i) * HOUR), v: scaled };
    });
    if (hourly.length) hourly[hourly.length - 1].v = prof.aqi;

    const forecast = [];
    for (let i = 1; i <= 24; i++) {
      const t = new Date(base.getTime() + i * HOUR);
      const scaled = Math.max(20, Math.round(prof.aqi * (SAMPLE_DAY[new Date(t.getTime() + tz * 1000).getUTCHours()] / 164)));
      forecast.push({ t, v: scaled });
    }

    const wx = {
      temp: prof.temp,
      feels: prof.temp + 1,
      tempMin: prof.temp - 5,
      tempMax: prof.temp + 4,
      humidity: prof.humidity,
      pressure: 1014,
      wind: prof.wind,
      visibility: prof.aqi > 200 ? 2.5 : 8.0,
      rainChance: 12,
      sunriseStr: "06:48 AM",
      sunsetStr: "05:32 PM",
      main: prof.aqi > 150 ? "Haze" : "Clear",
      desc: prof.cond,
      hourly: generateSampleWeatherHourly(prof.temp),
      weekly: generateSampleWeatherWeekly(prof.temp)
    };

    return {
      source: "sample",
      tz,
      updated: now,
      aqi: prof.aqi,
      primary: "pm2_5",
      subs: calc.subs,
      components: comps,
      weather: wx,
      hourly,
      forecast
    };
  }

  // Next-24h peak and cleanest hour from the forecast
  function forecastExtremes(d) {
    const limit = Date.now() + 24 * HOUR;
    const next = d.forecast.filter((e) => e.t.getTime() <= limit && e.t.getTime() > Date.now());
    if (!next.length) return { peak: null, best: null };
    return {
      peak: next.reduce((a, b) => (b.v > a.v ? b : a)),
      best: next.reduce((a, b) => (b.v < a.v ? b : a))
    };
  }

  function composeData() {
    const sample = buildSample(state.city);
    const aqi = state.aqiData || {};
    const weather = state.weatherData || {};
    state.data = Object.assign({}, sample, aqi, {
      source: isLive() && isWeatherLive() ? "live" : "partial",
      aqiProvider: state.aqiData ? liveSourceLabel() : "Sample data",
      tz: weather.tz != null ? weather.tz : sample.tz,
      updated: state.aqiUpdatedAt || sample.updated,
      weather: weather.weather || sample.weather,
      hourly: state.aqiData ? state.aqiData.hourly : sample.hourly,
      forecast: state.aqiData ? state.aqiData.forecast : sample.forecast
    });
  }

  function updateSourceViews(source) {
    if (source === "weather") renderWeather();
    else {
      renderAqi();
      renderPollutants();
      renderChart();
      renderRecommendations();
      renderPlanner();
      renderNotifications();
    }
    renderTags();
    setChip();
    renderMisc();
  }

  async function loadCity(opts) {
    const quiet = !!(opts && opts.quiet);
    const forceRefresh = !!(opts && opts.forceRefresh);
    const city = state.city;
    const key = [city.city, city.lat, city.lon, city.stationName || ""].join("|");
    if (state.loading && state.inFlightKey === key) return;
    const cityChanged = !!state.dataKey && state.dataKey !== key;
    if (cityChanged) {
      state.weatherData = null;
      state.aqiData = null;
      state.weatherUpdatedAt = null;
      state.aqiUpdatedAt = null;
      state.weatherError = "";
      state.aqiError = "";
      state.data = buildSample(city);
    }
    // Rehydrate the selected location's two sources independently before any
    // network request. A cache for another location is never eligible.
    if (!state.weatherData) {
      const cached = readCachedSource("weather", city);
      if (cached) { state.weatherData = cached.data; state.weatherUpdatedAt = cached.updatedAt; state.weatherStatus = "stale"; }
    }
    if (!state.aqiData) {
      const cached = readCachedSource("aqi", city);
      if (cached) { state.aqiData = cached.data; state.aqiUpdatedAt = cached.updatedAt; state.aqiStatus = "stale"; }
    }
    const seq = ++state.seq;
    state.inFlightKey = key;
    state.loading = true;
    const firstLoad = state.initialLoading || cityChanged;
    state.contentLoading = firstLoad;
    state.weatherStatus = state.weatherData ? "stale" : "loading";
    state.aqiStatus = state.aqiData ? "stale" : "loading";
    if (firstLoad && (state.weatherData || state.aqiData)) {
      composeData();
      renderAll(true);
    }
    if (!firstLoad) {
      renderTags();
      setChip();
    }

    const tasks = [
      fetchWeatherData(city).then((data) => {
        if (seq !== state.seq) return { source: "weather", ok: false, ignored: true };
        const next = DATA_STATE.applyResult({ data: state.weatherData, updatedAt: state.weatherUpdatedAt }, { ok: true, data, updatedAt: data.updatedAt });
        state.weatherData = next.data;
        state.weatherUpdatedAt = next.updatedAt;
        state.weatherStatus = next.status;
        state.weatherError = next.error;
        saveCachedSource("weather", city, data, next.updatedAt);
        composeData();
        if (!firstLoad) updateSourceViews("weather");
        return { source: "weather", ok: true };
      }).catch((error) => {
        if (seq !== state.seq) return { source: "weather", ok: false, ignored: true };
        const next = DATA_STATE.applyResult({ data: state.weatherData, updatedAt: state.weatherUpdatedAt }, { ok: false, error: error instanceof Error ? error.message : "Weather data is unavailable." });
        state.weatherData = next.data;
        state.weatherUpdatedAt = next.updatedAt;
        state.weatherStatus = next.status;
        state.weatherError = next.error;
        composeData();
        if (!firstLoad) updateSourceViews("weather");
        return { source: "weather", ok: false, error: state.weatherError };
      }),
      fetchAqiData(city, { forceRefresh }).then((data) => {
        if (seq !== state.seq) return { source: "aqi", ok: false, ignored: true };
        const next = DATA_STATE.applyResult({ data: state.aqiData, updatedAt: state.aqiUpdatedAt }, { ok: true, data, updatedAt: data.updatedAt });
        state.aqiData = next.data;
        state.aqiUpdatedAt = next.updatedAt;
        state.aqiStatus = next.status;
        state.aqiError = next.error;
        saveCachedSource("aqi", city, data, next.updatedAt);
        composeData();
        if (!firstLoad) updateSourceViews("aqi");
        return { source: "aqi", ok: true };
      }).catch((error) => {
        if (seq !== state.seq) return { source: "aqi", ok: false, ignored: true };
        const next = DATA_STATE.applyResult({ data: state.aqiData, updatedAt: state.aqiUpdatedAt }, { ok: false, error: error instanceof Error ? error.message : "Air-quality data is unavailable." });
        state.aqiData = next.data;
        state.aqiUpdatedAt = next.updatedAt;
        state.aqiStatus = next.status;
        state.aqiError = next.error;
        composeData();
        if (!firstLoad) updateSourceViews("aqi");
        return { source: "aqi", ok: false, error: state.aqiError };
      })
    ];

    const results = await Promise.all(tasks);
    if (seq !== state.seq) return;
    state.loading = false;
    state.inFlightKey = "";
    state.initialLoading = false;
    state.contentLoading = false;
    state.dataKey = key;
    composeData();
    renderAll(firstLoad);
    if (!firstLoad) {
      window.dispatchEvent(new CustomEvent("aerova:dashboardrefresh", {
        detail: { city: city.city, country: city.country || "", lat: city.lat, lon: city.lon, stationName: city.stationName || "" }
      }));
    }

    const failures = results.filter((result) => !result.ok && !result.ignored);
    if (failures.length) {
      const details = failures.map((result) => result.error).filter(Boolean).join(" ");
      console.warn("AEROVA live data status:", details);
      if (!quiet) {
        const fallbackUsed = (!state.weatherData && state.weatherStatus === "unavailable") || (!state.aqiData && state.aqiStatus === "unavailable");
        toast(details + (fallbackUsed ? " Showing clearly labelled demo data for the unavailable source." : " Keeping the last successful readings."), 6000);
      }
    } else if (!quiet) {
      toast("Weather and air-quality data updated for " + city.city + ".");
    }
  }

  function syncAssistantContext() {
    if (!state.data || !state.city) return;
    const d = state.data;
    const w = d.weather || {};
    const primaryObj = POLLUTANTS.find((p) => p.key === d.primary) || POLLUTANTS[0];
    try {
      localStorage.setItem("aerova.latestAqi", String(d.aqi));
      localStorage.setItem("aerova.latestContext", JSON.stringify({
        city: state.city.city,
        aqi: d.aqi,
        temp: w.temp != null ? Math.round(w.temp) : null,
        humidity: w.humidity != null ? Math.round(w.humidity) : null,
        wind: w.wind != null ? Math.round(w.wind) : null,
        pm25: d.components && d.components.pm2_5 != null ? Number(d.components.pm2_5.toFixed(1)) : null,
        mainPollutant: primaryObj ? primaryObj.name : "PM2.5",
        source: state.aqiStatus === "live" && state.weatherStatus === "live" ? "live" :
          state.aqiStatus === "stale" || state.weatherStatus === "stale" ? "cached" : "sample",
        aqiSource: state.aqiStatus,
        weatherSource: state.weatherStatus,
        provider: state.aqiData && state.aqiData.aqiProvider || d.aqiProvider || null,
        dataType: state.aqiData && state.aqiData.aqiDataType || null,
        aqiStandard: state.aqiData && state.aqiData.aqiStandard || d.aqiStandard || null,
        pm25Provider: d.aqiScale === "cpcb" ? "OpenWeather" : state.aqiData && state.aqiData.aqiProvider || null,
        observationTime: state.aqiData && state.aqiData.observationTime instanceof Date ? state.aqiData.observationTime.toISOString() : null,
        updated: state.aqiUpdatedAt ? state.aqiUpdatedAt.toISOString() : null
      }));
    } catch (e) { /* storage unavailable */ }
  }

  /* ---------------------------------------------------------
     5. RENDERING
     --------------------------------------------------------- */
  function renderAll(first) {
    renderTags();
    setChip();
    renderLocation();
    renderAqi();
    renderWeather();
    renderPollutants(first);
    renderChart();
    renderRecommendations(first);
    renderPlanner(first);
    renderNotifications();
    renderMisc();
    syncAssistantContext();
  }

  /* ---- Source labels ---- */
  function liveSourceLabel() {
    const provider = state.aqiData && state.aqiData.aqiProvider || "CPCB Station";
    const dataType = state.aqiData && state.aqiData.aqiDataType;
    if (provider === "CPCB Station") return state.aqiStatus === "live" && state.aqiData ? "Live · CPCB Station" : state.aqiData ? "Last successful CPCB station reading" : "CPCB air-quality data";
    const kind = dataType === "model-based" ? "model" : dataType === "monitoring-station" && provider !== "CPCB Station" ? "monitoring station" : "station";
    if (state.aqiStatus === "live" && state.aqiData) return "Live · " + provider + " " + kind;
    return state.aqiData ? "Last successful " + provider + " reading" : provider + " air-quality data";
  }
  function currentAqiProviderLabel() {
    if (!state.aqiData) return "CPCB station";
    const provider = state.aqiData.aqiProvider || "CPCB station";
    if (provider === "CPCB Station") return "CPCB station";
    return state.aqiData.aqiDataType === "model-based" ? provider + " model" : provider + " station";
  }

  function statusLabel(source) {
    const status = source === "weather" ? state.weatherStatus : state.aqiStatus;
    const name = source === "weather" ? "WEATHER" : "AQI";
    if (status === "loading") return "FETCHING LIVE DATA...";
    if (status === "refreshing") return "REFRESHING " + name + "...";
    if (status === "live") return "Live Data";
    if (status === "stale") return "Showing Last Available Data";
    return state[source === "weather" ? "weatherData" : "aqiData"] ? name + " UNAVAILABLE" : "DEMO DATA · " + name + " UNAVAILABLE";
  }

  function renderTags() {
    $$("[data-source-tag]").forEach((t) => {
      const source = t.closest("#weather") ? "weather" : "aqi";
      const status = source === "weather" ? state.weatherStatus : state.aqiStatus;
      t.textContent = statusLabel(source);
      t.classList.toggle("tag--live", status === "live");
      t.classList.toggle("tag--sample", status === "unavailable" || status === "stale");
      t.classList.toggle("tag--demo", status === "loading" || status === "refreshing");
    });
    const aqiBadge = $("#aqiMainStatus");
    if (aqiBadge) {
      aqiBadge.dataset.status = state.aqiStatus;
      aqiBadge.querySelector(".aqi-status-text").textContent = statusLabel("aqi");
      aqiBadge.querySelector(".live-dot").hidden = !isLive();
    }
    const heroAqiBadge = $("#aqiLiveBadge");
    if (heroAqiBadge) {
      heroAqiBadge.querySelector(".aqi-status-text").textContent = statusLabel("aqi");
      heroAqiBadge.classList.toggle("is-live", isLive());
      const pulse = heroAqiBadge.querySelector(".pulse-ring");
      if (pulse) pulse.hidden = !isLive();
    }
    const wxBadge = $("#wxStatusTag");
    if (wxBadge) {
      wxBadge.textContent = statusLabel("weather");
      wxBadge.className = isWeatherLive() ? "tag tag--live-pulse" : "tag tag--sample";
      if (state.weatherStatus === "loading" || state.weatherStatus === "refreshing") wxBadge.classList.add("tag--demo");
    }
  }

  function setChip() {
    const chip = $("#dataChip");
    const wxLive = isWeatherLive();
    const aqiLive = isLive();
    const label = DATA_STATE.summarize({
      weatherStatus: state.weatherStatus,
      aqiStatus: state.aqiStatus,
      loading: state.loading,
      contentLoading: state.contentLoading
    });
    $("#chipFull").textContent = label;
    $("#chipShort").textContent = state.loading ? "..." : wxLive && aqiLive ? "LIVE" : wxLive ? "WX LIVE" : aqiLive ? "AQI LIVE" : "OFFLINE";
    chip.classList.toggle("chip--live", wxLive && aqiLive && !state.loading);
    chip.classList.toggle("chip--demo", !wxLive && !aqiLive && !state.loading);
    chip.classList.toggle("chip--loading", state.loading);
    chip.title = label;
  }

  function renderMisc() {
    const live = isLive() && isWeatherLive();
    const d = state.data;
    const provider = state.aqiData && state.aqiData.aqiProvider || "CPCB station";
    const globalAqi = !!(state.aqiData && state.aqiData.aqiDataType);
    const hasSavedReadings = !!(state.weatherData || state.aqiData);
    const mainSub = $("#mainPageSub");
    if (mainSub && mainSub.firstChild) {
      const prefix = state.aqiData
        ? (isLive() ? "Live air-quality information for " : "Showing the latest available air-quality information for ")
        : state.aqiStatus === "unavailable" ? "Air-quality data is unavailable for " : "Loading air-quality data for ";
      mainSub.firstChild.textContent = prefix;
    }

    // Sidebar note + footer
    $("#demoNote").classList.toggle("demo-note--live", live);
    $("#demoNoteText").textContent = state.loading
      ? "Checking live weather and air-quality readings…"
      : live
        ? "Live readings are available for your selected location."
        : hasSavedReadings
          ? "Showing the latest available readings. Sample data fills any gaps."
          : "Live data is unavailable. Showing sample readings.";
    $("#footNote").textContent = live
      ? (globalAqi
        ? "Weather: OpenWeather · Air quality: " + provider + " (" + (state.aqiData.aqiDataType === "model-based" ? "estimate" : "station reading") + ") · Observed: " + formatLocalDateTime(state.aqiData.observationTime) + "."
        : "Weather: OpenWeather · Air quality: CPCB monitoring stations · Latest station observation: " + formatLocalDateTime(state.aqiData.observationTime) + ".")
      : "Some live readings are unavailable. The latest available readings are kept, with sample data used for any gaps.";

    // Recommendation / planner labels
    $("#recoTag").textContent = state.aqiData ? (isLive() ? "Live AQI" : "Latest available reading") : "Sample guidance";
    $("#planTag").textContent = state.aqiData ? (state.data.forecast.length ? "Forecast-based" : "Current reading only") : "Demonstration content";
    $("#recoNotice").textContent = state.aqiData
      ? "These tips use the latest available air-quality information for your location."
      : "Sample tips are shown because local air-quality data is unavailable.";
    if ($("#trend-title")) {
      $("#trend-title").textContent = "AQI trend · last " + state.chart.range + " hours";
    }
    if ($("#trendSubTitle")) {
      const hasHourlyTrend = !!(state.aqiData && state.aqiData.hourlySource && Array.isArray(d.hourly) && d.hourly.length > 0);
      const isCpcbTrend = state.aqiData && state.aqiData.hourlyScale === "cpcb";
      const shownCount = Array.isArray(d.hourly) ? Math.min(d.hourly.length, state.chart.range) : 0;
      $("#trendSubTitle").textContent = hasHourlyTrend
        ? (isCpcbTrend
          ? (shownCount >= state.chart.range
            ? "Last " + state.chart.range + " hours · " + state.aqiData.hourlySource + " (India AQI)" + (state.aqiData.hourlyStored ? " · Synced with database." : ".")
            : "CPCB Station (India AQI) · " + shownCount + " recorded hour" + (shownCount === 1 ? "" : "s") + " in database (CPCB feed provides current hour only; hourly history grows as readings are saved).")
          : "Last " + state.chart.range + " hours · " + state.aqiData.hourlySource + " (" + (state.aqiData.hourlyStandard || "US AQI") + ")" +
            (state.aqiData.hourlyStored ? " · Synced with database." : "."))
        : state.aqiData
          ? (isLive()
            ? (globalAqi ? provider + " supplies the current " + (state.aqiData.aqiDataType === "model-based" ? "model estimate" : "station reading") + "; historical hourly observations are not available here." : "The CPCB feed supplies the current station reading; historical hourly observations are not available here.")
            : (globalAqi ? "Showing the last successful " + provider + " reading; historical hourly observations are not available here." : "Showing the last successful CPCB station reading; historical hourly observations are not available here."))
          : "DEMO DATA · Sample hourly values are shown because live AQI is unavailable.";
    }

    // Chat suggestion with the current AQI (present on assistant.html, absent on index.html)
    const sug = $("#suggestAqi");
    if (sug) {
      const q = "What does AQI " + d.aqi + " mean?";
      sug.textContent = q;
      sug.dataset.q = q;
    }
  }

  /* ---- Location card & Commercial Header ---- */
  function renderLocation() {
    const city = state.city;
    if ($("#locCity")) $("#locCity").textContent = city.city;
    if ($("#locCountry")) $("#locCountry").textContent = city.country;
    if ($("#locRegion")) $("#locRegion").textContent = city.region;
    if ($("#locTime")) $("#locTime").textContent = state.aqiUpdatedAt ? "AQI updated " + formatLocalDateTime(state.aqiUpdatedAt) : statusLabel("aqi");

    // Commercial Header & Breadcrumbs
    if ($("#crumbCity")) $("#crumbCity").textContent = city.city;
    if ($("#crumbRegion")) $("#crumbRegion").textContent = city.region || "Region";
    if ($("#crumbCountry")) $("#crumbCountry").textContent = city.country || "Country";
    if ($("#pageCityTitle")) $("#pageCityTitle").textContent = city.city;
    if ($("#pageCitySub")) $("#pageCitySub").textContent = city.city;
    if ($("#mapCityPin")) $("#mapCityPin").textContent = city.city;

    if ($("#weatherUpdatedTime")) $("#weatherUpdatedTime").textContent = state.weatherUpdatedAt ? formatLocalDateTime(state.weatherUpdatedAt) : "Not updated yet";
    if ($("#aqiUpdatedTime")) {
      const lastUpdate = state.aqiUpdatedAt ? formatLocalDateTime(state.aqiUpdatedAt) : "Not updated yet";
      const observation = state.aqiData && state.aqiData.observationTime;
      const observedAt = observation instanceof Date && !Number.isNaN(observation.getTime())
        ? formatLocalDateTime(observation)
        : state.aqiData ? "observation time unavailable" : "";
      $("#aqiUpdatedTime").textContent = lastUpdate + (observedAt ? " · observed " + observedAt : "");
    }
  }

  /* ---- AQI card ---- */
  function countUp(node, from, to, duration) {
    if (prefersReducedMotion || from === to) { node.textContent = to; return; }
    const start = performance.now();
    function frame(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = Math.round(from + (to - from) * eased);
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function renderAqi() {
    const d = state.data;
    if ($("#aqiStandardLabel")) $("#aqiStandardLabel").textContent = "AQI · " + (d.aqiStandard === "European AQI" ? "Europe" : d.aqiStandard === "India AQI" || d.aqiScale === "cpcb" ? "India" : "US");
    const band = bandFor(d.aqi);
    const circ = 2 * Math.PI * 84;
    const ratio = Math.min(1, d.aqi / 500);
    const gauge = $("#gaugeValue");
    const marker = $("#scaleMarker");

    if (gauge) {
      gauge.style.strokeDasharray = circ.toFixed(1);
      gauge.style.stroke = band.color;
      gauge.style.filter = "drop-shadow(0 0 10px color-mix(in srgb, " + band.color + " 55%, transparent))";
    }
    // double rAF so the CSS transition runs even on the first render
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (gauge) gauge.style.strokeDashoffset = (circ * (1 - ratio)).toFixed(1);
      if (marker) marker.style.left = (ratio * 100).toFixed(1) + "%";
    }));
    if (marker && marker.firstElementChild) marker.firstElementChild.textContent = d.aqi;

    countUp($("#aqiNumber"), state.shownAqi, d.aqi, 1300);
    state.shownAqi = d.aqi;

    const aqiPill = $("#aqiPill");
    if (aqiPill) {
      aqiPill.style.setProperty("--pill-c", band.color);
      $("#aqiLabel").textContent = band.label;
    }
    const heroCard = $("#megaHeroCard");
    if (heroCard) {
      heroCard.style.setProperty("--hero-ambient", "color-mix(in srgb, " + band.color + " 22%, transparent)");
      heroCard.style.setProperty("--pill-c", band.color);
    }

    if ($("#heroPm25Val") && d.components && d.components.pm2_5 != null) {
      $("#heroPm25Val").textContent = d.components.pm2_5.toFixed(1) + " µg/m³";
    } else if ($("#heroPm25Val") && d.aqiScale === "cpcb") {
      $("#heroPm25Val").textContent = (d.subs.pm2_5 == null ? "—" : d.subs.pm2_5) + " AQI index";
    }
    if ($("#heroPm10Val") && d.components && d.components.pm10 != null) {
      $("#heroPm10Val").textContent = Math.round(d.components.pm10) + " µg/m³";
    } else if ($("#heroPm10Val") && d.aqiScale === "cpcb") {
      $("#heroPm10Val").textContent = (d.subs.pm10 == null ? "—" : d.subs.pm10) + " AQI index";
    }

    $("#aqiPrimary").textContent = (POLLUTANTS.find((p) => p.key === d.primary) || POLLUTANTS[0]).name;
    $("#aqiText").textContent = "At AQI " + d.aqi + ": " + band.health;
    const gaugeEl = $("#gauge");
    if (gaugeEl) gaugeEl.setAttribute("aria-label", "AQI " + d.aqi + " out of " + (d.aqiStandard === "European AQI" ? "100" : "500") + ", " + band.label);
  }

  /* ---- Weather card ---- */
  function weatherIcon(main) {
    if (/clear/i.test(main)) return "i-sun";
    if (/rain|drizzle|thunder|snow/i.test(main)) return "i-drop";
    if (/mist|haze|smoke|dust|fog|sand|ash|squall|tornado/i.test(main)) return "i-wind";
    return "i-cloud";
  }
  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : "—"; }

  function renderWeather() {
    const w = state.data.weather;
    const r = (n) => (n == null || Number.isNaN(n) ? "—" : String(Math.round(n)));

    // Hero capsule elements (preserved)
    if ($("#wxTemp")) $("#wxTemp").textContent = r(w.temp);
    if ($("#wxCond")) $("#wxCond").textContent = cap(w.desc);
    if ($("#wxFeels")) $("#wxFeels").textContent = r(w.feels) + " °C";
    if ($("#wxHum")) $("#wxHum").textContent = r(w.humidity) + " %";
    if ($("#wxWind")) $("#wxWind").textContent = r(w.wind) + " km/h";
    if ($("#wxVis")) $("#wxVis").textContent = w.visibility == null ? "—" : (w.visibility >= 10 ? "10+" : w.visibility.toFixed(1)) + " km";
    if ($("#wxRain")) $("#wxRain").textContent = w.rainChance == null || Number.isNaN(w.rainChance) ? "—" : Math.round(w.rainChance) + " %";
    if ($("#wxIconUse")) $("#wxIconUse").setAttribute("href", "#" + weatherIcon(w.main));

    // Detailed Weather Dashboard elements
    if ($("#weatherTempMain")) $("#weatherTempMain").textContent = r(w.temp);
    if ($("#weatherCondMain")) $("#weatherCondMain").textContent = cap(w.desc);
    if ($("#weatherIconMain")) $("#weatherIconMain").setAttribute("href", "#" + weatherIcon(w.main));
    if ($("#wxSectionCity")) $("#wxSectionCity").textContent = state.city.city;
    if ($("#wxLocationFull")) $("#wxLocationFull").textContent = state.city.city + (state.city.country ? ", " + state.city.country : "");
    if ($("#wxHighLow")) $("#wxHighLow").textContent = "High: " + r(w.tempMax) + " °C · Low: " + r(w.tempMin) + " °C";

    if ($("#wxFeelsDetail")) $("#wxFeelsDetail").textContent = r(w.feels) + " °C";
    if ($("#wxHumidityDetail")) $("#wxHumidityDetail").textContent = r(w.humidity) + " %";
    if ($("#wxWindDetail")) $("#wxWindDetail").textContent = r(w.wind) + " km/h";
    if ($("#wxVisibilityDetail")) $("#wxVisibilityDetail").textContent = w.visibility == null ? "—" : (w.visibility >= 10 ? "10+" : w.visibility.toFixed(1)) + " km";
    if ($("#wxRainDetail")) $("#wxRainDetail").textContent = w.rainChance == null || Number.isNaN(w.rainChance) ? "—" : Math.round(w.rainChance) + " %";
    if ($("#wxPressureDetail")) $("#wxPressureDetail").textContent = w.pressure == null ? "—" : w.pressure + " hPa";

    if ($("#wxSunriseTime")) $("#wxSunriseTime").textContent = w.sunriseStr || "—";
    if ($("#wxSunsetTime")) $("#wxSunsetTime").textContent = w.sunsetStr || "—";

    // Sun progress indicator (city local time)
    const orbitDot = $("#sunOrbitDot");
    if (orbitDot) {
      const lp = localParts(new Date());
      const nowH = lp.h + lp.m / 60;
      const progress = Math.max(5, Math.min(95, Math.round(((nowH - 6) / 12) * 100)));
      orbitDot.style.left = progress + "%";
    }

    // Secondary hero pollutant chips
    if ($("#heroNo2Val") && state.data.components && state.data.components.no2 != null) {
      $("#heroNo2Val").textContent = Math.round(state.data.components.no2) + " µg/m³";
    } else if ($("#heroNo2Val") && state.data.aqiScale === "cpcb") {
      $("#heroNo2Val").textContent = (state.data.subs.no2 == null ? "—" : state.data.subs.no2) + " AQI index";
    }
    if ($("#heroO3Val") && state.data.components && state.data.components.o3 != null) {
      $("#heroO3Val").textContent = Math.round(state.data.components.o3) + " µg/m³";
    } else if ($("#heroO3Val") && state.data.aqiScale === "cpcb") {
      $("#heroO3Val").textContent = (state.data.subs.o3 == null ? "—" : state.data.subs.o3) + " AQI index";
    }
    if ($("#stationName")) {
      if (!state.aqiData) $("#stationName").textContent = "Demo station · " + state.city.city;
      else if (state.data.aqiDataType === "model-based") $("#stationName").textContent = (state.data.aqiProvider || "Global provider") + " · Model-based";
      else if (state.data.aqiDataType === "monitoring-station") $("#stationName").textContent = (state.data.stationName || "Monitoring station") + " · " + (state.data.aqiProvider || "Station data");
      else $("#stationName").textContent = state.data.stationName || "CPCB monitoring station";
    }
    // Render 24h Hourly Weather Strip
    renderHourlyWeather(w.hourly || []);

    // Render 7-Day Extended Forecast List
    renderWeeklyWeather(w.weekly || []);
  }

  function renderHourlyWeather(items) {
    const strip = $("#wxHourlyStrip");
    if (!strip) return;
    strip.textContent = "";
    items.forEach((item, idx) => {
      const card = el("div", "wx-hour-card" + (idx === 0 ? " is-now" : ""));
      const time = el("span", "wx-hour-time", idx === 0 ? "Now" : item.time);
      const iconWrap = el("span", "wx-hour-icon");
      iconWrap.innerHTML = iconSvg(item.icon);
      const temp = el("strong", "wx-hour-temp", item.temp + "°");
      card.append(time, iconWrap, temp);
      if (item.pop > 0) {
        const pop = el("span", "wx-hour-pop", item.pop + "%");
        card.append(pop);
      }
      strip.append(card);
    });
  }

  function renderWeeklyWeather(items) {
    const list = $("#wxWeeklyList");
    if (!list) return;
    list.textContent = "";
    if (!items.length) return;
    const globalMin = Math.min.apply(null, items.map((i) => i.min));
    const globalMax = Math.max.apply(null, items.map((i) => i.max));
    const span = Math.max(1, globalMax - globalMin);

    items.forEach((item) => {
      const row = el("div", "wx-day-row");
      const day = el("span", "wx-day-name", item.day);
      const iconWrap = el("span", "wx-day-icon");
      iconWrap.innerHTML = iconSvg(item.icon);
      const cond = el("span", "wx-day-cond", item.cond);

      const popWrap = el("span", "wx-day-pop");
      if (item.rain > 0) {
        popWrap.innerHTML = iconSvg("i-drop") + "<span>" + item.rain + "%</span>";
      }

      const tempRange = el("div", "wx-day-range");
      const minEl = el("span", "wx-day-min", item.min + "°");
      const bar = el("div", "wx-range-bar");
      const fill = el("span", "wx-range-fill");
      const leftPct = Math.round(((item.min - globalMin) / span) * 100);
      const widthPct = Math.max(12, Math.round(((item.max - item.min) / span) * 100));
      fill.style.left = leftPct + "%";
      fill.style.width = widthPct + "%";
      bar.append(fill);
      const maxEl = el("span", "wx-day-max", item.max + "°");
      tempRange.append(minEl, bar, maxEl);

      row.append(day, iconWrap, cond, popWrap, tempRange);
      list.append(row);
    });
  }

  /* ---- Pollutants ---- */
  function renderPollutants(first) {
    const d = state.data;
    const grid = $("#pollutantGrid");
    grid.textContent = "";

    POLLUTANTS.forEach((p) => {
      const sub = d.subs[p.key];
      const status = statusFor(sub);
      const cpcb = d.aqiScale === "cpcb";
      const concentration = d.components && d.components[p.key];
      const concentrationAvailable = concentration != null && Number.isFinite(Number(concentration));
      const rawValue = concentrationAvailable ? concentration : cpcb ? sub : null;
      const value = rawValue == null ? null : rawValue * (concentrationAvailable ? p.scale : 1);
      const unit = concentrationAvailable ? p.unit : cpcb ? "AQI index" : p.unit;
      const scaleMax = cpcb || d.aqiScale === "global" ? 500 : 200;
      const pct = sub == null ? 0 : Math.min(100, Math.round((sub / scaleMax) * 100));

      const card = el("article", "card pol pol--" + status + (first ? " reveal is-visible" : ""));
      card.dataset.pol = p.key;
      const valueText = value == null ? "—" : fmtValue(value);
      card.setAttribute("aria-label", p.name + " " + valueText + " " + unit + ", " + (STATUS_LABEL[status] || "Unavailable"));

      const top = el("div", "pol__top");
      const names = el("div");
      names.append(el("h3", "pol__name", p.name), el("p", "pol__full", p.full));
      const badge = el("span", "pol__badge pol__badge--" + status);
      badge.append(document.createElement("i"), document.createTextNode(STATUS_LABEL[status] || "Unavailable"));
      top.append(names, badge);

      const val = el("div", "pol__value");
      val.append(el("span", "pol__num", valueText), el("span", "pol__unit", unit));

      const bar = el("div", "bar");
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-valuemin", "0");
      bar.setAttribute("aria-valuemax", String(scaleMax));
      bar.setAttribute("aria-valuenow", String(sub == null ? 0 : Math.min(scaleMax, Math.max(0, Number(sub)))));
      bar.setAttribute("aria-label", p.name + " AQI sub-index " + (sub == null ? "unavailable" : sub));
      const fill = el("span", "bar__fill");
      fill.dataset.width = pct + "%";
      bar.append(fill);

      const foot = el("div", "pol__foot");
      const detail = concentrationAvailable
        ? (sub == null ? (cpcb ? "OpenWeather concentration · CPCB sub-index unavailable" : "Concentration reported · AQI sub-index unavailable") : cpcb ? "OpenWeather concentration · CPCB sub-index shown in bar" : "AQI sub-index " + sub)
        : sub == null ? "No reported reading" : cpcb ? "CPCB pollutant sub-index · concentration unavailable" : "AQI sub-index " + sub;
      foot.append(el("span", "", detail), el("span", "", aqiValueLabel()));

      card.append(top, val, bar, foot);
      grid.append(card);
    });

    if (!first) requestAnimationFrame(animateBars);
  }

  function animateBars() {
    $$(".bar__fill").forEach((f, i) => {
      setTimeout(() => { f.style.width = f.dataset.width; }, prefersReducedMotion ? 0 : i * 90);
    });
  }

  /* ---- Trend chart ---- */
  function renderChart() {
    const d = state.data;
    const plot = $("#chartPlot");
    const tip = $("#chartTip");
    const chart = $("#trendChart");
    const hasHourlyTrend = !!(d.hourlySource && Array.isArray(d.hourly) && d.hourly.length > 0);
    const chartScale = d.hourlyScale || (d.aqiScale === "cpcb" ? "cpcb" : "global");
    if (chart) chart.setAttribute("aria-label", hasHourlyTrend
      ? "Last " + state.chart.range + " hours " + (d.hourlyStandard || "US AQI") + " chart from " + d.hourlySource
      : state.aqiData
        ? (isLive() ? "Current " + currentAqiProviderLabel() + " AQI reading" : "Last successful " + currentAqiProviderLabel() + " AQI reading")
        : "Hourly AQI chart using clearly labelled demo data");
    plot.textContent = "";
    tip.hidden = true;

    const data = d.hourly.slice(-state.chart.range);
    const maxV = Math.max.apply(null, data.map((e) => e.v).concat([0]));
    const yMax = Math.max(200, Math.ceil(maxV / 100) * 100);

    const y = el("div", "chart__y");
    y.setAttribute("aria-hidden", "true");
    [1, 0.75, 0.5, 0.25, 0].forEach((f) => y.append(el("span", "", String(Math.round(yMax * f)))));
    plot.append(y);

    const isMobile = window.innerWidth <= 480;
    const labelEvery = isMobile
      ? (state.chart.range > 12 ? 6 : state.chart.range > 6 ? 3 : 2)
      : (state.chart.range > 12 ? 3 : state.chart.range > 6 ? 2 : 1);

    data.forEach((entry, i) => {
      const fromEnd = data.length - 1 - i;
      const band = bandFor(entry.v, chartScale);
      const isNow = fromEnd === 0;

      const col = el("div", "col");
      col.tabIndex = 0;
      col.setAttribute("role", "img");
      col.setAttribute("aria-label", fmtHour(entry.t) + ": AQI " + entry.v + ", " + band.label + (isLive() ? "" : state.aqiData ? " (last successful reading)" : " (sample data)"));
      col.style.setProperty("--c", band.color);
      if (isNow) col.classList.add("is-now");

      const bar = el("span", "col__bar");
      bar.dataset.h = Math.min(100, (entry.v / yMax) * 100).toFixed(1) + "%";

      const label = el("span", "col__label", isNow ? "Now" : fmtHour(entry.t));
      if (!isNow && (fromEnd % labelEvery !== 0 || fromEnd < labelEvery)) col.classList.add("is-hidden-label");

      col.append(bar, label);
      plot.append(col);

      const show = () => showTip(col, entry, band, isNow);
      col.addEventListener("mouseenter", show);
      col.addEventListener("focus", show);
      col.addEventListener("click", show);
      col.addEventListener("mouseleave", hideTip);
      col.addEventListener("blur", hideTip);
      col.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" && col.nextElementSibling) { e.preventDefault(); col.nextElementSibling.focus(); }
        if (e.key === "ArrowLeft" && col.previousElementSibling && col.previousElementSibling.classList.contains("col")) { e.preventDefault(); col.previousElementSibling.focus(); }
      });
    });

    requestAnimationFrame(() => {
      $$(".col__bar", plot).forEach((b, i) => {
        setTimeout(() => { b.style.height = b.dataset.h; }, prefersReducedMotion ? 0 : i * 28);
      });
    });
  }

  function showTip(col, entry, band, isNow) {
    const tip = $("#chartTip");
    const wrap = $("#trendChart");
    const d = state.data || {};
    const hasHourlyTrend = !!(d.hourlySource && Array.isArray(d.hourly) && d.hourly.length > 0);
    $$(".col.is-active").forEach((c) => c.classList.remove("is-active"));
    col.classList.add("is-active");

    tip.textContent = "";
    tip.append(
      el("strong", "", (hasHourlyTrend ? (d.hourlyStandard || "US AQI") + " " : "AQI ") + entry.v),
      el("span", "", (isNow ? "Now · " : "") + fmtHour(entry.t) + " · " + band.label),
      el("em", "", hasHourlyTrend
        ? d.hourlySource + (d.hourlyStored ? " · Database" : "")
        : (aqiValueLabel() === "Sample data" ? "Sample data" : liveSourceLabel()))
    );
    tip.hidden = false;

    const wrapRect = wrap.getBoundingClientRect();
    const colRect = col.getBoundingClientRect();
    const barH = parseFloat(col.firstElementChild.dataset.h) / 100;
    let x = colRect.left - wrapRect.left + colRect.width / 2;
    const half = Math.max(tip.offsetWidth / 2, 60);
    x = Math.max(half + 8, Math.min(wrapRect.width - half - 8, x));
    const yPos = colRect.bottom - wrapRect.top - colRect.height * barH - 10;
    tip.style.left = x + "px";
    tip.style.top = Math.max(tip.offsetHeight + 4, yPos) + "px";
  }

  function hideTip() {
    $("#chartTip").hidden = true;
    $$(".col.is-active").forEach((c) => c.classList.remove("is-active"));
  }

  function initChart() {
    $$(".segmented button").forEach((btn) => {
      btn.addEventListener("click", () => {
        $$(".segmented button").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.chart.range = parseInt(btn.dataset.range, 10);
        renderMisc();
        renderChart();
      });
    });
    document.addEventListener("click", (e) => { if (!e.target.closest(".col")) hideTip(); });

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.data) renderChart();
      }, 150);
    }, { passive: true });
  }

  /* ---- Recommendations (rule-based on current AQI) ---- */
  function recommendationsFor(d) {
    const ex = forecastExtremes(d);
    const peakText = ex.peak ? " The forecast peaks around " + fmtHour(ex.peak.t) + " (AQI " + ex.peak.v + ")." : "";
    const bestText = ex.best ? " The cleanest hour ahead is around " + fmtHour(ex.best.t) + " (AQI " + ex.best.v + ")." : "";

    if (d.aqi > 150) {
      return [
        { icon: "i-home",   priority: "high",   title: "Stay indoors when possible", desc: "Limit time outside, especially prolonged exertion. Choose indoor activities until the air improves." },
        { icon: "i-mask",   priority: "high",   title: "Wear a protective mask", desc: "If you must go out, a well-fitted N95 / FFP2 respirator filters most fine particles (PM2.5)." },
        { icon: "i-window", priority: "medium", title: "Keep windows closed during peak pollution", desc: "Close windows while pollution is high and ventilate briefly when readings dip." + peakText },
        { icon: "i-wind",   priority: "medium", title: "Run an air purifier", desc: "Use a HEPA purifier in the room where you spend the most time, such as the bedroom." },
        { icon: "i-run",    priority: "medium", title: "Move workouts indoors", desc: "Heavy breathing pulls more pollutants deeper into the lungs. Swap outdoor runs for an indoor session." + bestText },
        { icon: "i-plant",  priority: "low",    title: "Avoid adding indoor smoke", desc: "Skip incense, candles and aerosol sprays, and use a cooking extractor to keep indoor air cleaner." }
      ];
    }
    if (d.aqi > 100) {
      return [
        { icon: "i-run",    priority: "medium", title: "Reduce prolonged outdoor exertion", desc: "Sensitive groups (children, older adults, people with asthma or heart and lung conditions) should keep outdoor activity light." + bestText },
        { icon: "i-mask",   priority: "medium", title: "Consider a mask near traffic", desc: "A well-fitted N95 / FFP2 respirator helps if you are sensitive and spending time near busy roads." },
        { icon: "i-window", priority: "low",    title: "Ventilate in cleaner hours", desc: "Open windows when readings are lowest and keep them closed around the peak." + peakText },
        { icon: "i-wind",   priority: "low",    title: "Use a purifier if you are sensitive", desc: "A HEPA purifier in the bedroom can make a noticeable difference for sensitive people." },
        { icon: "i-info",   priority: "medium", title: "Keep medication handy", desc: "If you have asthma or another lung condition, carry your prescribed reliever and follow your doctor's plan." }
      ];
    }
    return [
      { icon: "i-run",    priority: "low", title: "Enjoy outdoor activity", desc: d.aqi <= 50 ? "Air quality is good. It is a fine time for a walk, run or ride." : "Air quality is acceptable. Most people can be active outdoors." },
      { icon: "i-window", priority: "low", title: "Ventilate your home", desc: "Open windows to refresh indoor air while outdoor air is clean." + peakText },
      { icon: "i-spark",  priority: "low", title: "Keep an eye on changes", desc: "Air quality can shift through the day. Check back before outdoor plans." + peakText },
      { icon: "i-plant",  priority: "low", title: "Unusually sensitive?", desc: d.aqi > 50 ? "If you are unusually sensitive to pollution, take it easier during long outdoor exertion." : "No special precautions needed today." }
    ];
  }

  function renderRecommendations(first) {
    const grid = $("#recoGrid");
    grid.textContent = "";
    recommendationsFor(state.data).forEach((r) => {
      const card = el("article", "card reco reco--" + r.priority + (first ? " reveal is-visible" : ""));
      const top = el("div", "reco__top");
      const ic = el("span", "reco__icon");
      ic.innerHTML = iconSvg(r.icon); // trusted static markup
      top.append(ic, el("span", "priority", r.priority + " priority"));
      card.append(top, el("h3", "reco__title", r.title), el("p", "reco__desc", r.desc));
      grid.append(card);
    });
  }

  /* ---- Planner (uses the hourly forecast) ---- */
  function slotAqi(d, hour) {
    const from = Date.now() - 30 * 60 * 1000;
    const hit = d.forecast.find((e) => e.t.getTime() >= from && localParts(e.t).h === hour);
    return hit ? hit.v : null;
  }

  function renderPlanner(first) {
    const d = state.data;
    const list = $("#timeline");
    list.textContent = "";

    PLANNER_SLOTS.forEach((s) => {
      const aqi = slotAqi(d, s.hour);
      const status = aqi == null ? "caution" : aqi <= 100 ? "ok" : aqi <= 150 ? "caution" : "avoid";
      const li = el("li", "slot slot--" + status + (first ? " reveal is-visible" : ""));

      const time = el("div", "slot__time");
      time.append(el("strong", "", s.time), el("span", "", s.period));

      const node = el("span", "slot__node");
      node.innerHTML = iconSvg(s.icon);
      node.setAttribute("aria-hidden", "true");

      const card = el("div", "card slot__card");
      const head = el("div", "slot__head");
      head.append(el("h3", "slot__title", s.title));
      const st = el("span", "slot__status");
      st.append(document.createElement("i"), document.createTextNode(SLOT_STATUS[status].text + (aqi != null ? " · AQI " + aqi : "")));
      head.append(st);

      const rec = el("p", "slot__rec");
      const ric = el("span");
      ric.innerHTML = iconSvg("i-spark");
      rec.append(ric, document.createTextNode(s.rec[status]));

      card.append(head, rec);
      li.append(time, node, card);
      list.append(li);
    });
  }

  /* ---- Notifications (generated from the data) ---- */
  function renderNotifications() {
    const d = state.data;
    const band = bandFor(d.aqi);
    const ex = forecastExtremes(d);
    const tag = isLive() ? "AQI live" : state.aqiData ? "Last successful AQI" : "Sample alert";
    const tone = d.aqi <= 50 ? "ok" : d.aqi <= 100 ? "warn" : "bad";
    const items = [
      { tone, text: "AQI is " + d.aqi + " (" + band.label + ") in " + state.city.city, sub: tag + " · " + (state.aqiUpdatedAt ? formatLocalDateTime(state.aqiUpdatedAt) : "demo data") }
    ];
    if (ex.peak) items.push({ tone: ex.peak.v > 150 ? "bad" : ex.peak.v > 100 ? "warn" : "ok", text: "AQI expected to peak near " + ex.peak.v + " around " + fmtHour(ex.peak.t), sub: tag + " · next 24 hours" });
    if (ex.best) items.push({ tone: "ok", text: "Cleanest air expected around " + fmtHour(ex.best.t) + " (AQI " + ex.best.v + ")", sub: tag + " · next 24 hours" });

    const list = $("#notifList");
    list.textContent = "";
    items.forEach((n) => {
      const id = state.city.city + "|" + n.text;
      const li = el("li", "notif" + (state.readNotifs.has(id) ? "" : " is-unread"));
      li.dataset.id = id;
      const dot = el("span", "notif__dot notif__dot--" + n.tone);
      const body = el("div");
      body.append(el("p", "", n.text), el("small", "", n.sub));
      li.append(dot, body);
      list.append(li);
    });
    $("#notifFoot").textContent = state.aqiData
      ? "Alerts are based on the " + (isLive() ? "latest" : "last successful") + " " + currentAqiProviderLabel() + " response."
      : "Notifications use DEMO DATA because live AQI is unavailable.";
    refreshBadge();
  }

  function refreshBadge() {
    const unread = $$(".notif.is-unread").length;
    const badge = $("#notifBadge");
    badge.textContent = unread;
    badge.hidden = unread === 0;
    $("#notifBtn").setAttribute("aria-label", unread ? "Notifications (" + unread + " unread)" : "Notifications (none unread)");
  }

  /* ---------------------------------------------------------
     6. NAVIGATION: mobile menu, smooth scroll, scroll-spy
     --------------------------------------------------------- */
  function initNavigation() {
    const sidebar = $("#sidebar");
    const scrim = $("#scrim");
    const toggle = $("#menuToggle");
    const closeBtn = $("#menuClose");
    const mq = window.matchMedia("(max-width: 960px)");
    let sectionScrollFrame = 0;
    let previousScrollBehavior = "";

    function stopSectionScroll() {
      cancelAnimationFrame(sectionScrollFrame);
      sectionScrollFrame = 0;
      document.documentElement.style.scrollBehavior = previousScrollBehavior;
    }

    function scrollToSection(target) {
      stopSectionScroll();
      if (prefersReducedMotion) {
        window.scrollTo(0, target.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0));
        return;
      }
      const offset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      previousScrollBehavior = document.documentElement.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = "auto";
      const start = window.scrollY;
      const end = Math.max(0, target.getBoundingClientRect().top + start - offset);
      const distance = end - start;
      const duration = Math.min(420, Math.max(220, Math.abs(distance) * 0.35));
      const startedAt = performance.now();
      const animate = (now) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        window.scrollTo(0, start + distance * eased);
        if (progress < 1) sectionScrollFrame = requestAnimationFrame(animate);
        else stopSectionScroll();
      };
      sectionScrollFrame = requestAnimationFrame(animate);
    }

    ["wheel", "touchstart"].forEach((eventName) => window.addEventListener(eventName, stopSectionScroll, { passive: true }));
    document.addEventListener("keydown", (event) => {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(event.key)) stopSectionScroll();
    });

    function setMenu(open, restoreFocus = true) {
      const wasOpen = sidebar.classList.contains("is-open");
      sidebar.classList.toggle("is-open", open);
      scrim.hidden = !open;
      document.body.classList.toggle("menu-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      if (mq.matches) sidebar.toggleAttribute("inert", !open);
      if (open) closeBtn.focus(); else if (mq.matches && wasOpen && restoreFocus) toggle.focus({ preventScroll: true });
    }

    function syncInert() {
      if (mq.matches) sidebar.toggleAttribute("inert", !sidebar.classList.contains("is-open"));
      else { sidebar.removeAttribute("inert"); sidebar.classList.remove("is-open"); scrim.hidden = true; document.body.classList.remove("menu-open"); toggle.setAttribute("aria-expanded", "false"); }
    }
    syncInert();
    (mq.addEventListener ? mq.addEventListener("change", syncInert) : mq.addListener(syncInert));

    toggle.addEventListener("click", () => setMenu(!sidebar.classList.contains("is-open")));
    closeBtn.addEventListener("click", () => setMenu(false));
    scrim.addEventListener("click", () => setMenu(false));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { setMenu(false); closeDropdowns(); }
    });

    const sections = $$("[data-section]");
    function setActive(id) {
      let title = "";
      $$(".nav__link").forEach((l) => {
        const on = l.getAttribute("href") === "#" + id;
        l.classList.toggle("is-active", on);
        if (on) { l.setAttribute("aria-current", "true"); title = l.dataset.title; } else l.removeAttribute("aria-current");
      });
      if (title) $("#pageTitle").textContent = title;
    }

    $$("[data-nav-link]").forEach((a) => {
      a.addEventListener("click", (e) => {
        const id = a.getAttribute("href");
        const target = id && id.startsWith("#") ? $(id) : null;
        if (!target) return;
        e.preventDefault();
        const scrollToTarget = () => scrollToSection(target);
        const mobileMenuOpen = mq.matches && sidebar.classList.contains("is-open");
        if (mobileMenuOpen) {
          setMenu(false);
          requestAnimationFrame(scrollToTarget);
        } else {
          scrollToTarget();
        }
        history.replaceState(null, "", id);
        setActive(id.slice(1));
      });
    });

    let ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        if (!sections.length) { ticking = false; return; }
        const line = window.innerHeight * 0.35;
        let current = sections[0].id;
        sections.forEach((s) => { if (s.getBoundingClientRect().top <= line) current = s.id; });
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = sections[sections.length - 1].id;
        setActive(current);
        ticking = false;
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  /* ---------------------------------------------------------
     7. DROPDOWNS: location selector + notifications
     --------------------------------------------------------- */
  function closeDropdowns() {
    $("#locationMenu").hidden = true;
    $("#locationBtn").setAttribute("aria-expanded", "false");
    $("#notifPanel").hidden = true;
    $("#notifBtn").setAttribute("aria-expanded", "false");
  }

  function toggleDropdown(btn, menu) {
    const willOpen = menu.hidden;
    closeDropdowns();
    menu.hidden = !willOpen;
    btn.setAttribute("aria-expanded", String(willOpen));
  }

  /* ---- Location: recently searched, suggested cities, city search (OpenWeather Geocoding), "use my location" ---- */
  const CITY_KEY = "aerova.city";
  const RECENT_KEY = "aerova.recentCities";
  const MAX_RECENT = 5;

  function countryName(code) {
    try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code; } catch (e) { return code || ""; }
  }
  function cityFromItem(li) {
    return { city: li.dataset.city, country: li.dataset.country, region: li.dataset.region, lat: Number(li.dataset.lat), lon: Number(li.dataset.lon) };
  }
  function cityFromGeo(g) {
    const country = countryName(g.country);
    return { city: g.name, country, region: g.state || country, lat: g.lat, lon: g.lon };
  }
  function sameCity(a, b) {
    return !!a && !!b && Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
  }
  function isValidCity(c) {
    return !!c && typeof c.city === "string" && c.city.length > 0 && isFinite(c.lat) && isFinite(c.lon);
  }
  // Remember the last chosen city (never a tracked GPS position) between visits
  function loadSavedCity() {
    try {
      const c = JSON.parse(localStorage.getItem(CITY_KEY));
      if (isValidCity(c)) return c;
    } catch (e) { /* storage unavailable */ }
    return null;
  }
  function saveCity(c) { try { localStorage.setItem(CITY_KEY, JSON.stringify(c)); } catch (e) { /* ignore */ } }

  function loadRecentCities() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY));
      if (Array.isArray(list)) return list.filter(isValidCity).slice(0, MAX_RECENT);
    } catch (e) { /* storage unavailable */ }
    return [];
  }
  function saveRecentCities(list) { try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (e) { /* ignore */ } }

  function initLocation() {
    const btn = $("#locationBtn");
    const menu = $("#locationMenu");
    const recentGroup = $("#recentGroup");
    const recentList = $("#recentList");
    const recentEmpty = $("#recentEmpty");
    const clearRecent = $("#clearRecent");
    const list = $("#locList");
    const heading = $("#locHeading");
    const empty = $("#locEmpty");
    const search = $("#locSearch");
    const form = $("#locSearchForm");
    const track = $("#trackBtn");

    const suggested = $$("li", list).map(cityFromItem);
    let recentCities = loadRecentCities();
    state.city = loadSavedCity() || suggested[0];
    $("#locationLabel").textContent = state.city.stationName || state.city.city;
    $("#locCity").textContent = state.city.city;
    $("#locCountry").textContent = state.city.country;
    $("#locRegion").textContent = state.city.region;

    let searchSeq = 0;
    let timer = null;
    let inSearch = false;

    function renderOptions(targetList, cities) {
      targetList.textContent = "";
      cities.forEach((c) => {
        const li = el("li");
        li.setAttribute("role", "option");
        li.tabIndex = 0;
        li.setAttribute("aria-selected", String(sameCity(c, state.city)));
        const box = el("span", "loc-item");
        const sub = c.stationName
          ? ["CPCB station", c.aqi != null ? "AQI " + c.aqi : "", c.city, c.region, c.country].filter(Boolean).join(" · ")
          : [c.region && c.region !== c.country ? c.region : "", c.country].filter(Boolean).join(", ");
        box.append(el("strong", "", c.stationName || c.city), el("small", "", sub));
        li.append(box);
        li._city = c;
        targetList.append(li);
      });
    }

    function renderList(cities, title) {
      heading.textContent = title;
      empty.hidden = true;
      list.hidden = false;
      renderOptions(list, cities);
    }

    function showEmpty(message) {
      list.hidden = true;
      empty.textContent = message;   // textContent: user-typed text is never parsed as HTML
      empty.hidden = false;
    }

    function addRecentCity(city) {
      if (!isValidCity(city) || city.tracked) return;
      const clean = { city: city.city, country: city.country, region: city.region, lat: city.lat, lon: city.lon, stationName: city.stationName, aqi: city.aqi };
      recentCities = [clean].concat(recentCities.filter((c) => !sameCity(c, clean))).slice(0, MAX_RECENT);
      saveRecentCities(recentCities);
    }

    function showDefaultLists() {
      inSearch = false;
      recentGroup.hidden = false;
      const hasRecent = recentCities.length > 0;
      recentList.hidden = !hasRecent;
      recentEmpty.hidden = hasRecent;
      clearRecent.hidden = !hasRecent;
      if (hasRecent) renderOptions(recentList, recentCities);
      else recentList.textContent = "";

      // If the current city came from GPS (not in suggested or recent), keep it visible at the top
      const known = suggested.some((c) => sameCity(c, state.city)) || recentCities.some((c) => sameCity(c, state.city));
      const base = known ? suggested : [state.city].concat(suggested);
      renderList(base, "Suggested cities");
    }

    async function choose(city, opts) {
      if (!city) return;
      if (opts && opts.fromSearch) addRecentCity(city);
      state.city = city;
      window.AEROVA_CURRENT_LOCATION = { city: city.city, country: city.country || "", lat: city.lat, lon: city.lon, stationName: city.stationName || "" };
      window.dispatchEvent(new CustomEvent("aerova:locationchange", { detail: window.AEROVA_CURRENT_LOCATION }));
      saveCity(city); // Always persist to localStorage

      $("#locationLabel").textContent = city.stationName || city.city;
      closeDropdowns();

      try {
        await loadCity();
      } finally {
        setTrackBusy(false);
      }
    }

    async function runSearch(q) {
      const seq = ++searchSeq;
      inSearch = true;
      recentGroup.hidden = true;
      heading.textContent = "Searching…";
      try {
        const res = await owm("geo/1.0/direct", { q, limit: 6 });
        if (seq !== searchSeq) return null;
        const seen = new Set();
        const cities = [];
        (res || []).forEach((g) => {
          const c = cityFromGeo(g);
          const k = c.lat.toFixed(2) + "," + c.lon.toFixed(2);
          if (!seen.has(k)) { seen.add(k); cities.push(c); }
        });
        if (!cities.length) {
          heading.textContent = "Search results";
          showEmpty("No cities found for “" + q + "”. Check the spelling or add the country, e.g. “Pune, IN”.");
          return [];
        }
        const stationRecommendations = [];
        const indianCities = cities.filter((city) => city.country.toLowerCase() === "india");
        const stationLists = await Promise.all(indianCities.map((city) => cpcbCityStations(city.city).catch(() => [])));
        if (seq !== searchSeq) return null;
        stationLists.forEach((stations, index) => {
          const city = indianCities[index];
          stations.forEach((station) => {
            stationRecommendations.push({
              city: station.city || city.city,
              country: "India",
              region: station.state || city.region,
              lat: station.latitude,
              lon: station.longitude,
              stationName: station.station,
              aqi: station.aqi
            });
          });
        });
        const results = stationRecommendations.concat(cities);
        renderList(results, stationRecommendations.length ? "Air quality stations & cities" : "Search results");
        return results;
      } catch (err) {
        if (seq !== searchSeq) return null;
        heading.textContent = "Search results";
        showEmpty(err instanceof ApiError ? err.message : "Search failed. Please try again.");
        return null;
      }
    }

    search.addEventListener("input", () => {
      clearTimeout(timer);
      const q = search.value.trim();
      if (q.length < 2) { searchSeq++; showDefaultLists(); return; }
      timer = setTimeout(() => runSearch(q), 350);
    });

    // Enter picks the first match
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearTimeout(timer);
      const q = search.value.trim();
      if (q.length < 2) return;
      const cities = await runSearch(q);
      if (cities && cities.length) choose(cities[0], { fromSearch: true });
    });

    function visibleOptions() {
      return $$(".loc-list li", menu).filter((li) => !li.closest("[hidden]"));
    }

    search.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        const first = visibleOptions()[0];
        if (first) { e.preventDefault(); first.focus(); }
      }
    });

    // Recently searched / suggested / search result rows (delegated, because lists are re-rendered)
    menu.addEventListener("click", (e) => {
      const li = e.target.closest(".loc-list li");
      if (li && li._city) choose(li._city, { fromSearch: inSearch && li.parentElement === list });
    });
    menu.addEventListener("keydown", (e) => {
      const li = e.target.closest(".loc-list li");
      if (!li) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        choose(li._city, { fromSearch: inSearch && li.parentElement === list });
        return;
      }
      const opts = visibleOptions();
      const idx = opts.indexOf(li);
      if (e.key === "ArrowDown" && idx >= 0 && idx < opts.length - 1) {
        e.preventDefault();
        opts[idx + 1].focus();
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        (idx > 0 ? opts[idx - 1] : search).focus();
      }
    });

    clearRecent.addEventListener("click", () => {
      recentCities = [];
      saveRecentCities([]);
      showDefaultLists();
      search.focus();
    });

    // "Use my current location": only runs when the user clicks
    function setTrackBusy(busy) {
      track.classList.toggle("is-busy", busy);
      $("#trackLabel").textContent = busy ? "Finding your location…" : "Use my current location";

      const headerLocate = $("#headerLocateBtn");
      if (headerLocate) {
        headerLocate.classList.toggle("is-busy", busy);
        headerLocate.setAttribute("aria-busy", String(busy));
        const txt = $("#headerLocateText") || headerLocate.querySelector("span");
        if (txt) txt.textContent = busy ? "Locating…" : "Locate me";
      }
    }

    async function requestUserLocation() {
      if (!navigator.geolocation) {
        toast("Your browser does not support location. Search for your city instead.");
        return;
      }
      setTrackBusy(true);
      navigator.geolocation.getCurrentPosition(async (pos) => {
        const lat = pos.coords.latitude, lon = pos.coords.longitude;
        let city = { city: "Your location", country: "Detected by your browser", region: lat.toFixed(2) + ", " + lon.toFixed(2), lat, lon, tracked: true };
        try {
          const rev = await owm("geo/1.0/reverse", { lat, lon, limit: 1 });
          if (rev && rev[0]) {
            const country = countryName(rev[0].country);
            city = { city: rev[0].name, country, region: rev[0].state || country, lat, lon, tracked: true };
          }
        } catch (e) {
          try {
            const res = await fetch("https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + lat + "&longitude=" + lon + "&localityLanguage=en");
            const geo = await res.json();
            if (geo && (geo.city || geo.locality)) {
              city = {
                city: geo.city || geo.locality,
                country: geo.countryName || "India",
                region: geo.principalSubdivision || geo.countryName || "Region",
                lat,
                lon,
                tracked: true
              };
            }
          } catch (err2) { /* keep coordinate label */ }
        }
        try {
          await choose(city);
        } finally {
          setTrackBusy(false);
        }
      }, (err) => {
        setTrackBusy(false);
        const msg = err.code === 1
          ? "Location access was blocked. Allow it in your browser's site settings, or search for your city."
          : err.code === 3
            ? "Finding your location timed out. Try again or search for your city."
            : "Your location is not available right now. Search for your city instead.";
        toast(msg, 6500);
      }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
    }

    track.addEventListener("click", requestUserLocation);
    const headerLocate = $("#headerLocateBtn");
    if (headerLocate) {
      headerLocate.addEventListener("click", (e) => {
        e.stopPropagation();
        requestUserLocation();
      });
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleDropdown(btn, menu);
      if (!menu.hidden) {
        showDefaultLists();
        search.value = "";
        // Don't pop the on-screen keyboard on touch devices
        if (window.matchMedia("(pointer: fine)").matches) search.focus();
      }
    });
    menu.addEventListener("click", (e) => e.stopPropagation());

    showDefaultLists();
  }

  function initNotifications() {
    const btn = $("#notifBtn");
    const panel = $("#notifPanel");

    btn.addEventListener("click", (e) => { e.stopPropagation(); toggleDropdown(btn, panel); });
    panel.addEventListener("click", (e) => e.stopPropagation());

    // Items are re-rendered with the data, so use event delegation
    $("#notifList").addEventListener("click", (e) => {
      const n = e.target.closest(".notif");
      if (!n) return;
      n.classList.remove("is-unread");
      state.readNotifs.add(n.dataset.id);
      refreshBadge();
    });
    $("#markRead").addEventListener("click", () => {
      $$(".notif").forEach((n) => { n.classList.remove("is-unread"); state.readNotifs.add(n.dataset.id); });
      refreshBadge();
      toast("All notifications marked as read.");
    });
  }

  function initProfile() {
    const msg = () => toast("Designed & Developed by Musab", undefined, "primary");
    $("#profileBtn").addEventListener("click", msg);
    $("#avatarBtn").addEventListener("click", msg);
  }

  const THEME_KEY = "aerova.theme";
  function initTheme() {
    const btn = $("#themeToggle");
    const icon = $("#themeIconUse");
    const meta = $("#themeMeta");

    function apply(theme) {
      const dark = theme === "dark";
      if (dark) document.documentElement.dataset.theme = "dark";
      else delete document.documentElement.dataset.theme;
      icon.setAttribute("href", dark ? "#i-sun" : "#i-moon");
      const label = dark ? "Switch to light theme" : "Switch to dark theme";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-pressed", String(dark));
      if (meta) meta.setAttribute("content", dark ? "#0a1220" : "#d9ecea");
    }

    let current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark" || saved === "light") current = saved;
    } catch (e) { /* storage unavailable */ }
    apply(current);

    btn.addEventListener("click", () => {
      current = current === "dark" ? "light" : "dark";
      apply(current);
      btn.classList.remove("is-to-dark", "is-to-light");
      void btn.offsetWidth;
      btn.classList.add(current === "dark" ? "is-to-dark" : "is-to-light");
      try { localStorage.setItem(THEME_KEY, current); } catch (e) { /* ignore */ }
    });
  }

  /* ---------------------------------------------------------
     8. CHAT (rule-based, uses the data on the page; no AI model)
     --------------------------------------------------------- */
  function safeOutsideReply(d) {
    const band = bandFor(d.aqi);
    const head = "<p>Right now the AQI in " + state.city.city + " is <strong>" + d.aqi + " (" + band.label + ")</strong>.</p>";
    if (d.aqi <= 50) return head + "<p>Air quality is good, so it is fine to be outside and active.</p>";
    if (d.aqi <= 100) return head + "<p>Most people can go outside as normal. If you are unusually sensitive, take it easier during long or intense activity.</p>";
    if (d.aqi <= 150) return head + "<ul><li>Sensitive groups (children, older adults, people with asthma or heart and lung disease) should limit prolonged outdoor exertion.</li><li>Everyone else can go out but should avoid heavy exertion near busy roads.</li></ul>";
    if (d.aqi <= 200) return head + "<ul><li>Avoid prolonged or heavy exertion outside.</li><li>If you go out, wear a well-fitted N95 / FFP2 mask.</li><li>Children, older adults and people with asthma or heart conditions should stay in.</li></ul>";
    return head + "<ul><li>Stay indoors with windows closed if you can.</li><li>Avoid all outdoor exertion.</li><li>If you must go out, wear a well-fitted N95 / FFP2 mask.</li></ul>";
  }

  const REPLIES = [
    { match: /safe.*(outside|out)|go outside|outdoor|outside|go out/i, html: safeOutsideReply },
    { match: /indoor|improve.*air|purif|ventilat|window/i, html: () =>
      "<p>A few ways to improve indoor air when outdoor air is poor:</p><ul><li>Keep windows closed during peak pollution hours.</li><li>Run a HEPA air purifier in the room you use most.</li><li>Avoid indoor smoke: incense, candles and cooking fumes without an extractor.</li><li>Damp-mop instead of dry sweeping to reduce dust.</li><li>Indoor plants add comfort but only have a small effect on air quality.</li></ul>" },
    { match: /aqi\s*\d+|what does.*aqi|aqi mean|what is.*aqi/i, html: (d) => {
      const b = bandFor(d.aqi);
      const name = (POLLUTANTS.find((p) => p.key === d.primary) || POLLUTANTS[0]).name;
      return "<p>An AQI of <strong>" + d.aqi + "</strong> falls in the <strong>" + b.label + "</strong> band. " + b.health + "</p><p>The main pollutant right now is <strong>" + name + "</strong>.</p>";
    } },
    { match: /weather|temperature|humid|wind|visib|rain|hot|cold/i, html: (d) => {
      const w = d.weather;
      const r = (n) => (n == null ? "—" : Math.round(n));
      const rain = w.rainChance != null ? ", and a " + Math.round(w.rainChance) + "% chance of rain" : "";
      return "<p>In " + state.city.city + " it is <strong>" + r(w.temp) + " °C</strong> (feels like " + r(w.feels) + " °C), " + (w.desc || "no description").toLowerCase() + ", with " + r(w.humidity) + "% humidity, wind around " + r(w.wind) + " km/h" + rain + ".</p>";
    } },
    { match: /mask|n95|respirator/i, html: () =>
      "<p>For fine particles, an <strong>N95 / FFP2</strong> respirator that seals well on your face works best. Cloth and surgical masks filter far less PM2.5. Replace it when it is damp, dirty or hard to breathe through.</p>" },
    { match: /exercise|\brun(ning)?\b|workout|\bjog|\bwalk|\bgym/i, html: (d) => {
      const ex = forecastExtremes(d);
      const tail = ex.best ? " The cleanest hour in the next 24 hours looks like " + fmtHour(ex.best.t) + " (AQI " + ex.best.v + ")." : "";
      return d.aqi > 150
        ? "<p>With AQI at " + d.aqi + ", move workouts indoors today." + tail + "</p>"
        : d.aqi > 100
          ? "<p>With AQI at " + d.aqi + ", keep outdoor exercise light, especially if you are sensitive." + tail + "</p>"
          : "<p>With AQI at " + d.aqi + ", outdoor exercise is fine for most people." + tail + "</p>";
    } },
    { match: /pm\s*2\.?5|pm2|particulate|pollutant/i, html: (d) => {
      if (d.aqiScale === "cpcb") {
        return "<p><strong>PM2.5</strong> is fine particulate matter. The CPCB feed reports its pollutant AQI sub-index as <strong>" + fmtValue(d.subs.pm2_5) + "</strong>; this feed does not provide the particle concentration in µg/m³.</p>";
      }
      const c = d.components.pm2_5;
      if (c == null) return "<p><strong>PM2.5 concentration</strong> was not reported by the current air-quality source. The AQI remains available from " + (d.aqiProvider || "the selected provider") + ".</p>";
      return "<p><strong>PM2.5</strong> means particles smaller than 2.5 micrometres. They come from vehicles, burning and industry, and can enter the lungs and bloodstream. The current reading is <strong>" + fmtValue(c) + " µg/m³</strong>.</p>";
    } },
    { match: /\b(hello|hi|hey|namaste)\b/i, html: () =>
      "<p>Hello! I'm the AEROVA assistant. Ask me about today's air, the weather, masks, exercise or indoor air quality.</p>" },
    { match: /thank/i, html: () => "<p>You're welcome. Stay safe and breathe easy!</p>" }
  ];

  const FALLBACK = "<p>I'm a rule-based assistant with a small set of answers. Try one of the suggested questions, or ask about the weather, masks, exercise, PM2.5 or indoor air.</p>";

  function initChat() {
    const log = $("#chatLog");
    const form = $("#chatForm");
    const input = $("#chatInput");
    if (!log || !form || !input) return; // Chat is hosted on assistant.html
    let busy = false;

    function addMessage(kind, content, isHtml) {
      const row = el("div", "msg msg--" + kind);
      const av = el("span", "msg__avatar");
      if (kind === "bot") av.innerHTML = iconSvg("i-logo"); else av.textContent = "AK";
      av.setAttribute("aria-hidden", "true");
      const bubble = el("div", "msg__bubble");
      if (isHtml) bubble.innerHTML = content;  // built only from the trusted templates above and numbers we computed
      else bubble.textContent = content;       // user text is always inserted as text (XSS-safe)
      row.append(av, bubble);
      log.append(row);
      log.scrollTop = log.scrollHeight;
      return bubble;
    }

    function reply(question) {
      const bubble = addMessage("bot", "", false);
      const dots = el("span", "typing");
      dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
      dots.setAttribute("aria-label", "Assistant is typing");
      bubble.append(dots);
      log.scrollTop = log.scrollHeight;

      setTimeout(() => {
        const hit = REPLIES.find((r) => r.match.test(question));
        bubble.innerHTML = hit ? hit.html(state.data) : FALLBACK;
        bubble.append(el("small", "", isLive() && isWeatherLive()
          ? "Rule-based reply using live " + currentAqiProviderLabel() + " AQI and OpenWeather data · not medical advice"
          : "Demo reply · sample data, not medical advice"));
        log.scrollTop = log.scrollHeight;
        busy = false;
      }, prefersReducedMotion ? 0 : 650 + Math.random() * 400);
    }

    function send(text) {
      const q = text.trim();
      if (!q || busy) return;
      busy = true;
      addMessage("user", q, false);
      input.value = "";
      reply(q);
    }

    form.addEventListener("submit", (e) => { e.preventDefault(); send(input.value); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(input.value); }
    });
    $$(".suggest").forEach((b) => b.addEventListener("click", () => send(b.dataset.q)));

    addMessage("bot", "<p>Hi! I'm the AEROVA assistant. I'm <strong>rule-based</strong>, with no AI model connected, but my answers use the air quality and weather data shown on this page.</p><p>Try a suggested question below.</p>", true);
  }

  /* ---------------------------------------------------------
     9. REVEAL ON SCROLL
     --------------------------------------------------------- */
  function initReveal() {
    const items = $$(".reveal");
    if (!("IntersectionObserver" in window) || prefersReducedMotion) {
      items.forEach((i) => i.classList.add("is-visible"));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const node = entry.target;
          node.classList.add("is-visible");
          io.unobserve(node);
          setTimeout(() => { node.classList.remove("reveal", "is-visible"); node.style.transitionDelay = ""; }, 1200);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    setTimeout(() => items.forEach((i) => i.classList.add("is-visible")), 2500); // safety net
    items.forEach((item, i) => {
      item.style.transitionDelay = Math.min((i % 6) * 70, 350) + "ms";
      io.observe(item);
    });
  }

  function observeOnce(target, cb, threshold) {
    let done = false;
    const fire = () => { if (!done) { done = true; cb(); } };
    if (!("IntersectionObserver" in window)) { fire(); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { io.disconnect(); fire(); } });
    }, { threshold: threshold || 0.2 });
    io.observe(target);
    setTimeout(fire, 2500);
  }

  function initProDashboard() {
    const refreshBtn = $("#refreshBtn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", async () => {
        if (state.loading) return;
        refreshBtn.disabled = true;
        refreshBtn.classList.add("is-refreshing");
        refreshBtn.setAttribute("aria-busy", "true");
        refreshBtn.setAttribute("aria-label", "Refreshing weather and air quality");
        refreshBtn.title = "Refreshing data";
        try {
          await loadCity({ forceRefresh: true });
        } finally {
          refreshBtn.disabled = false;
          refreshBtn.classList.remove("is-refreshing");
          refreshBtn.removeAttribute("aria-busy");
          refreshBtn.setAttribute("aria-label", "Refresh weather and air quality");
          refreshBtn.title = "Refresh data";
        }
      });
    }

    // Share button
    const shareBtn = $("#shareBtn");
    if (shareBtn) {
      shareBtn.addEventListener("click", () => {
        const locationParts = [state.city && state.city.city];
        if (state.city && state.city.region && state.city.region !== state.city.city && state.city.region !== state.city.country) locationParts.push(state.city.region);
        if (state.city && state.city.country) locationParts.push(state.city.country);
        const place = locationParts.filter(Boolean).join(", ") || "Selected location";
        const lines = [place];
        const aqiData = state.aqiData;
        if (aqiData && Number.isFinite(Number(aqiData.aqi))) {
          const aqiBand = bandFor(Number(aqiData.aqi), aqiData.aqiScale === "cpcb" ? "cpcb" : "global");
          lines.push("AQI: " + aqiData.aqi + " · " + aqiBand.label);
        } else {
          lines.push("AQI: currently unavailable");
        }
        const weather = state.weatherData && state.weatherData.weather;
        if (weather) {
          const weatherParts = [];
          if (isFiniteNumber(weather.temp)) weatherParts.push(Math.round(Number(weather.temp)) + "°C");
          if (weather.desc || weather.main) weatherParts.push((weather.desc || weather.main).trim());
          if (weatherParts.length) lines.push(weatherParts.join(" · "));
        } else {
          lines.push("Weather: currently unavailable");
        }
        lines.push("", "Tap the link below to see the 5-day forecast.");
        const shareText = lines.join("\n");
        if (navigator.share) {
          navigator.share({
            title: place + " AQI & Weather | AEROVA",
            text: shareText,
            url: window.location.href
          }).catch(() => {});
        } else if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(shareText + "\n" + window.location.href).then(() => {
            toast("AQI and weather details copied to clipboard!");
          }).catch(() => {
            toast("Share details: " + shareText);
          });
        } else {
          toast("Share details: " + shareText);
        }
      });
    }

    // Filter pills (AQI, History, PM2.5, PM10, etc.)
    const pills = $$("#paramPills .filter-pill");
    pills.forEach((btn) => {
      btn.addEventListener("click", () => {
        pills.forEach((p) => p.classList.remove("is-active"));
        btn.classList.add("is-active");
        const param = btn.dataset.param;
        if (param === "aqi") {
          window.location.hash = "overview";
        } else if (param === "history") {
          window.location.hash = "air-quality";
          const trend = $("#trendChart");
          if (trend) trend.scrollIntoView({ behavior: "smooth" });
        } else {
          window.location.hash = "air-quality";
          const targetCard = $('[data-pol="' + param + '"]');
          if (targetCard) {
            targetCard.scrollIntoView({ behavior: "smooth", block: "center" });
            targetCard.style.outline = "2px solid #0284c7";
            setTimeout(() => { targetCard.style.outline = ""; }, 1800);
          }
        }
      });
    });

    // Weather view switcher
    const toggleWeather = $("#toggleWeatherView");
    if (toggleWeather) {
      toggleWeather.addEventListener("click", () => {
        const target = $("#weather") || $("#heroWeatherCapsule");
        if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  /* ---------------------------------------------------------
     10. BOOT
     --------------------------------------------------------- */
  function init() {
    $$(".grid--overview .card").forEach((c) => c.classList.add("reveal"));

    initTheme();
    initNavigation();
    initLocation();
    window.AEROVA_CURRENT_LOCATION = { city: state.city.city, country: state.city.country || "", lat: state.city.lat, lon: state.city.lon, stationName: state.city.stationName || "" };
    initNotifications();
    initProfile();
    initChart();
    initProDashboard();

    // Keep sample data out of view while the first provider requests are pending.
    state.data = buildSample(state.city);
    state.loading = true;
    renderTags();
    setChip();
    initChat();
    initReveal();
    observeOnce($("#pollutantGrid"), animateBars, 0.15);
    document.addEventListener("click", closeDropdowns);

    // Show toast if just reloaded after city change or locate me
    try {
      const pendingToast = sessionStorage.getItem("aerova.toast");
      if (pendingToast) {
        sessionStorage.removeItem("aerova.toast");
        setTimeout(() => toast(pendingToast, 4000), 250);
      }
    } catch (e) {}

    loadCity();

    // Background refresh + refresh when the tab becomes visible again
    const minutes = Math.max(2, Number(CFG.REFRESH_MINUTES) || 10);
    state.refreshTimer = setInterval(() => { if (!document.hidden) loadCity({ quiet: true }); }, minutes * 60 * 1000);
    document.addEventListener("visibilitychange", () => {
      const latest = Math.max(state.weatherUpdatedAt ? state.weatherUpdatedAt.getTime() : 0, state.aqiUpdatedAt ? state.aqiUpdatedAt.getTime() : 0);
      if (!document.hidden && !state.loading && (!latest || Date.now() - latest > minutes * 60 * 1000)) loadCity({ quiet: true });
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
