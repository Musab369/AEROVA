(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const POLLUTANTS = [["pm2_5", "PM2.5"], ["pm10", "PM10"], ["co", "CO"], ["no2", "NO₂"], ["so2", "SO₂"], ["o3", "O₃"]];
  const cache = new Map();
  const inFlight = new Map();
  const lastStationCenters = new WeakMap();
  const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
  const LEAFLET_CSS_SRI = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
  const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
  const LEAFLET_JS_SRI = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";

  let map, markerLayer, miniMap, miniMarkerLayer, requestTimer, leafletPromise;
  let heroMapPromise = null, globalMapPromise = null;
  let latestLocation = null, latestForceRefresh = false, hybridLocationKey = "";

  function isVisible(node) {
    return !!(node && node.getClientRects().length);
  }
  function scheduleIdle(fn) {
    if ("requestIdleCallback" in window) requestIdleCallback(fn, { timeout: 1500 });
    else setTimeout(fn, 150);
  }
  function loadLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (leafletPromise) return leafletPromise;
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[href="' + LEAFLET_CSS + '"]')) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = LEAFLET_CSS;
        link.integrity = LEAFLET_CSS_SRI;
        link.crossOrigin = "";
        document.head.appendChild(link);
      }
      const existing = document.querySelector('script[src="' + LEAFLET_JS + '"]');
      if (existing) {
        if (window.L) { resolve(window.L); return; }
        existing.addEventListener("load", () => resolve(window.L), { once: true });
        existing.addEventListener("error", () => reject(new Error("Leaflet failed to load")), { once: true });
        return;
      }
      const script = document.createElement("script");
      script.src = LEAFLET_JS;
      script.integrity = LEAFLET_JS_SRI;
      script.crossOrigin = "";
      script.async = true;
      script.onload = () => (window.L ? resolve(window.L) : reject(new Error("Leaflet unavailable")));
      script.onerror = () => reject(new Error("Leaflet failed to load"));
      document.head.appendChild(script);
    }).catch((err) => {
      leafletPromise = null;
      throw err;
    });
    return leafletPromise;
  }

  async function request(lat, lon, type, forceRefresh) {
    const key = type + ":" + lat.toFixed(3) + ":" + lon.toFixed(3);
    if (!forceRefresh && cache.has(key)) return cache.get(key);
    if (inFlight.has(key)) return inFlight.get(key);
    let saved = null;
    try { const raw = localStorage.getItem("aerova_global_" + key); if (raw) saved = JSON.parse(raw).data; } catch (_) { /* storage may be unavailable */ }
    const pending = (async () => { try {
      const params = new URLSearchParams({ lat, lon, type });
      if (forceRefresh) params.set("refresh", "1");
      const response = await fetch("/api/global-airquality?" + params, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "ok") throw new Error(data && data.error || "Global air-quality data is unavailable.");
      cache.set(key, data);
      try { localStorage.setItem("aerova_global_" + key, JSON.stringify({ data, cachedAt: new Date().toISOString() })); } catch (_) { /* continue without persistent cache */ }
      return data;
    } catch (error) {
      if (saved && saved.status === "ok") { saved.stale = true; saved.cacheFallback = true; cache.set(key, saved); return saved; }
      throw error;
    } })();
    inFlight.set(key, pending);
    try { return await pending; } finally { inFlight.delete(key); }
  }
  function band(aqi, standard, category) {
    if (standard === "India AQI") {
      const label = String(category || "").toLowerCase();
      const color = label.includes("good") ? "#22c55e"
        : label.includes("satisfactory") ? "#84cc16"
          : label.includes("moderate") ? "#eab308"
            : label.includes("poor") ? "#f97316"
              : label.includes("very") ? "#ef4444" : "#7e22ce";
      const textColor = label.includes("good") ? "var(--aq-good)"
        : label.includes("satisfactory") ? "var(--aq-good)"
          : label.includes("moderate") ? "var(--aq-moderate)"
            : label.includes("poor") ? "var(--aq-sensitive)"
              : label.includes("very") ? "var(--aq-unhealthy)" : "var(--aq-very)";
      return [category || "India AQI", color, textColor];
    }
    return aqi <= 50 ? ["Good", "#22c55e", "var(--aq-good)"]
      : aqi <= 100 ? ["Moderate", "#eab308", "var(--aq-moderate)"]
        : aqi <= 150 ? ["Unhealthy for sensitive groups", "#f97316", "var(--aq-sensitive)"]
          : aqi <= 200 ? ["Unhealthy", "#ef4444", "var(--aq-unhealthy)"]
            : aqi <= 300 ? ["Very unhealthy", "#a855f7", "var(--aq-very)"]
              : ["Hazardous", "#7f1d1d", "var(--aq-hazard)"];
  }
  function message(text, isError) { const node = $("globalAqiMessage"); node.textContent = text; node.classList.toggle("is-error", !!isError); }
  function fmtTime(value) { const d = value && new Date(value); return d && Number.isFinite(d.getTime()) ? d.toLocaleString() : "Time unavailable"; }
  function renderReading(data, label) {
    $("globalAqiSummary").hidden = false;
    $("globalAqiPlace").textContent = label || data.location || (data.latitude.toFixed(3) + ", " + data.longitude.toFixed(3));
    $("globalAqiSource").textContent = data.dataType === "monitoring-station" ? "Monitoring station · " + data.dataProvider : "Model-based · " + data.dataProvider;
    const [category, , textColor] = band(Number(data.aqi), data.aqiStandard, data.category);
    $("globalAqiValue").textContent = String(data.aqi);
    $("globalAqiValue").style.color = textColor;
    $("globalAqiDetail").textContent = (data.category || category) + " · " + (data.aqiStandard || "US AQI");
    const pollutants = data.pollutants || {};
    $("globalAqiPollutants").replaceChildren(...POLLUTANTS.filter(([key]) => pollutants[key] != null && Number.isFinite(Number(pollutants[key]))).map(([key, name]) => {
      const span = document.createElement("span"); span.textContent = name + " " + Number(pollutants[key]).toPrecision(4) + " " + ((data.pollutantUnits || {})[key] || "µg/m³"); return span;
    }));
    $("globalAqiTimes").textContent = "Observation: " + fmtTime(data.observationTime) + (data.stale ? " · Cached response" : "") + (data.lastSuccessfulUpdate ? " · Retrieved: " + fmtTime(data.lastSuccessfulUpdate) : "");
  }
  function popupNode(station) {
    const wrap = document.createElement("div"), title = document.createElement("strong"), source = document.createElement("p"), time = document.createElement("p"), list = document.createElement("ul");
    title.textContent = station.name;
    source.textContent = station.aqi == null ? "OpenAQ monitoring station · no measured AQI available" : "OpenAQ monitoring station · estimated US AQI " + station.aqi + " (PM2.5)";
    station.measurements.forEach((m) => { const li = document.createElement("li"); li.textContent = m.parameter + ": " + m.value + " " + (m.unit || "unit unavailable"); list.appendChild(li); });
    const latest = station.measurements.map((m) => m.observedAt).filter(Boolean).sort().at(-1);
    time.textContent = "Observation: " + fmtTime(latest);
    wrap.append(title, source, list, time); return wrap;
  }
  async function loadStations(force, targetMap, targetLayer, forceRefresh) {
    const activeMap = targetMap || map, activeLayer = targetLayer || markerLayer;
    if (!activeMap || !activeLayer) return;
    const center = activeMap.getCenter(), lastStationCenter = lastStationCenters.get(activeMap);
    if (!force && lastStationCenter && activeMap.distance(center, lastStationCenter) < 18000) return;
    lastStationCenters.set(activeMap, center);
    try {
      const result = await request(center.lat, center.lng, "stations", forceRefresh);
      activeLayer.clearLayers();
      (result.stations || []).forEach((station) => {
        const color = station.aqi == null ? "#94a3b8" : band(station.aqi)[1];
        const marker = L.circleMarker([station.latitude, station.longitude], { radius: 7, color, fillColor: color, fillOpacity: 0.86, weight: 2 });
        marker.bindPopup(popupNode(station)); marker.addTo(activeLayer);
      });
      if (!(result.stations || []).length) message("No nearby OpenAQ stations returned for this map area. Click anywhere to view model data.");
      else message((result.stations.length) + " nearby monitoring stations shown. Click a location for model-based AQI.");
    } catch (error) { message("Station data unavailable: " + error.message + " Click the map for model-based AQI.", true); }
  }
  async function showModel(lat, lon, label) {
    message("Loading model-based air quality…");
    try {
      const result = await request(lat, lon, "model");
      renderReading(result, label);
      message("Model estimate from Open-Meteo CAMS. Station observations remain separately marked on the map.");
    } catch (error) { message(error.message, true); }
  }
  async function showHybrid(lat, lon, label, countryCode, forceRefresh) {
    message("Checking nearby monitoring stations, then the model fallback…");
    try {
      // Keep the existing India station provider authoritative inside the India map area.
      if (countryCode === "in") {
        const cacheKey = "aerova_india_global_" + lat.toFixed(3) + ":" + lon.toFixed(3);
        try {
          const res = await fetch("/api/airquality?" + new URLSearchParams({ type: "station", lat, lon }), { cache: "no-store" });
          const body = await res.json().catch(() => null);
          if (!res.ok) throw new Error(body && body.error || "India station data is unavailable.");
          const station = body && body.data && body.data.find((item) => Number.isFinite(Number(item.aqi)));
          if (!station) throw new Error("No valid India AQI station reading is available for this location.");
          const pollutants = {}, pollutantUnits = {};
          const indiaPollutantKeys = { PM25: "pm2_5", PM2_5: "pm2_5", PM10: "pm10", CO: "co", NO2: "no2", SO2: "so2", OZONE: "o3", O3: "o3" };
          Object.entries(station.pollutants || {}).forEach(([key, value]) => {
            const canonical = indiaPollutantKeys[key.toUpperCase().replace(".", "")];
            if (canonical) { pollutants[canonical] = value; pollutantUnits[canonical] = "CPCB AQI sub-index"; }
          });
          const reading = { status: "ok", location: station.station, latitude: station.latitude, longitude: station.longitude, aqi: station.aqi, aqiStandard: "India AQI", category: station.category || "", pollutants, pollutantUnits, dataProvider: "India CPCB station feed", dataType: "monitoring-station", observationTime: station.updated };
          renderReading(reading, label || station.station);
          try { localStorage.setItem(cacheKey, JSON.stringify(reading)); } catch (_) { /* optional cache */ }
          message("Data from local monitoring stations. Values reflect regional AQI ratings.");
          return;
        } catch (indiaError) {
          try { const saved = JSON.parse(localStorage.getItem(cacheKey)); if (saved && saved.status === "ok") { saved.stale = true; renderReading(saved, label || saved.location); message("India station service is unavailable. Showing the last successful India station reading with its original observation time.", true); return; } } catch (_) { /* no cached India reading */ }
          throw indiaError;
        }
      }
      const result = await request(lat, lon, "hybrid", forceRefresh);
      renderReading(result, label || result.location);
      if (result.dataType === "monitoring-station") message("Using a valid nearby OpenAQ station observation. Station data is distinct from model estimates.");
      else message("No suitable recent station observation was available. Showing the Open-Meteo CAMS model estimate.");
    } catch (error) { message(error.message, true); }
  }
  function locationMeta(location) {
    const lat = Number(location.lat), lon = Number(location.lon);
    const title = [location.city, location.country].filter(Boolean).join(", ") || "Selected location";
    const countryCode = String(location.countryCode || (String(location.country || "").toLowerCase() === "india" ? "in" : ""));
    return { lat, lon, title, countryCode, key: lat.toFixed(3) + ":" + lon.toFixed(3) + ":" + countryCode };
  }
  function attachMapHandlers(activeMap, activeLayer, isMain) {
    activeMap.on("click", (e) => {
      activeMap.scrollWheelZoom.enable();
      showModel(e.latlng.lat, e.latlng.lng);
    });
    activeMap.on("moveend", () => {
      clearTimeout(requestTimer);
      requestTimer = setTimeout(() => loadStations(false, activeMap, activeLayer), 650);
    });
    if (isMain && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      activeMap.on("mouseout", () => activeMap.scrollWheelZoom.disable());
    }
  }
  async function ensureHeroMap() {
    if (miniMap) return miniMap;
    if (heroMapPromise) return heroMapPromise;
    if (!$("heroGlobalAqiMap")) return null;
    heroMapPromise = loadLeaflet().then((L) => {
      if (miniMap || !$("heroGlobalAqiMap")) return miniMap;
      const meta = latestLocation && Number.isFinite(Number(latestLocation.lat)) && Number.isFinite(Number(latestLocation.lon)) ? locationMeta(latestLocation) : null;
      miniMap = L.map("heroGlobalAqiMap", { worldCopyJump: true, zoomControl: false, scrollWheelZoom: false }).setView(meta ? [meta.lat, meta.lon] : [20, 0], meta ? 10 : 2);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, updateWhenIdle: true, keepBuffer: 1, attribution: '&copy; OpenStreetMap' }).addTo(miniMap);
      miniMarkerLayer = L.layerGroup().addTo(miniMap);
      attachMapHandlers(miniMap, miniMarkerLayer, false);
      loadStations(true, miniMap, miniMarkerLayer, latestForceRefresh);
      return miniMap;
    }).catch(() => {
      heroMapPromise = null;
      message("The interactive map could not be loaded. Check your connection and reload.", true);
      return null;
    });
    return heroMapPromise;
  }
  async function ensureGlobalMap() {
    const globalSection = $("global-air-quality");
    if (!isVisible(globalSection) || !$("globalAqiMap")) return null;
    if (map) return map;
    if (globalMapPromise) return globalMapPromise;
    globalMapPromise = loadLeaflet().then((L) => {
      if (map || !$("globalAqiMap") || !isVisible(globalSection)) return map;
      const meta = latestLocation && Number.isFinite(Number(latestLocation.lat)) && Number.isFinite(Number(latestLocation.lon)) ? locationMeta(latestLocation) : null;
      map = L.map("globalAqiMap", { worldCopyJump: true, scrollWheelZoom: false }).setView(meta ? [meta.lat, meta.lon] : [20, 0], meta ? 10 : 2);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, updateWhenIdle: true, keepBuffer: 1, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
      markerLayer = L.layerGroup().addTo(map);
      attachMapHandlers(map, markerLayer, true);
      if (meta) {
        if (hybridLocationKey !== meta.key || latestForceRefresh) {
          hybridLocationKey = meta.key;
          showHybrid(meta.lat, meta.lon, meta.title, meta.countryCode, latestForceRefresh);
        }
      } else {
        message("Select a city to load its air quality.");
      }
      loadStations(true, map, markerLayer, latestForceRefresh);
      return map;
    }).catch(() => {
      globalMapPromise = null;
      message("The interactive map could not be loaded. Check your connection and reload.", true);
      return null;
    });
    return globalMapPromise;
  }
  function showSelectedLocation(location, forceRefresh) {
    if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) return;
    latestLocation = location;
    latestForceRefresh = !!forceRefresh;
    const { lat, lon, title, countryCode, key } = locationMeta(location);
    if (miniMap) {
      miniMap.setView([lat, lon], 10);
      loadStations(true, miniMap, miniMarkerLayer, forceRefresh);
    }
    const globalSection = $("global-air-quality");
    if (map) {
      map.setView([lat, lon], 10);
      loadStations(true, map, markerLayer, forceRefresh);
    }
    if (isVisible(globalSection) && (map || globalMapPromise)) {
      hybridLocationKey = key;
      showHybrid(lat, lon, title, countryCode, forceRefresh);
    } else if (isVisible(globalSection) && !forceRefresh && hybridLocationKey !== key) {
      // Wait until the global section approaches the viewport before fetching summary data.
      hybridLocationKey = "";
    }
  }
  function init() {
    if (!$("globalAqiMap") || !$("heroGlobalAqiMap")) return;
    latestLocation = window.AEROVA_CURRENT_LOCATION || null;

    window.addEventListener("aerova:locationchange", (event) => showSelectedLocation(event.detail));
    window.addEventListener("aerova:dashboardrefresh", (event) => showSelectedLocation(event.detail, true));

    const heroCard = $("heroMapCard");
    const globalSection = $("global-air-quality");
    let observersStarted = false;
    const startObservers = () => {
      if (observersStarted) return;
      observersStarted = true;
      if ("IntersectionObserver" in window) {
        if (heroCard) {
          const heroIo = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting)) { heroIo.disconnect(); ensureHeroMap(); }
          }, { rootMargin: "40px" });
          heroIo.observe(heroCard);
        }
        if (globalSection) {
          const globalIo = new IntersectionObserver((entries) => {
            if (entries.some((e) => e.isIntersecting && isVisible(globalSection))) {
              globalIo.disconnect();
              ensureGlobalMap();
            }
          }, { rootMargin: "120px" });
          globalIo.observe(globalSection);
        }
      } else {
        ensureHeroMap();
        ensureGlobalMap();
      }
    };

    // Defer Leaflet (external JS/CSS + map tiles) until user interaction or post-load idle so mobile FCP/LCP stay fast.
    const scheduleMapBoot = () => {
      const trigger = () => startObservers();
      const events = ["pointerdown", "keydown", "scroll"];
      const onInteract = () => {
        events.forEach((ev) => window.removeEventListener(ev, onInteract));
        trigger();
      };
      events.forEach((ev) => window.addEventListener(ev, onInteract, { once: true, passive: true }));
      setTimeout(() => scheduleIdle(trigger), 3500);
    };
    if (document.readyState === "complete") scheduleMapBoot();
    else window.addEventListener("load", scheduleMapBoot, { once: true });

    if (heroCard) heroCard.addEventListener("pointerdown", () => ensureHeroMap(), { once: true, passive: true });
    document.querySelectorAll('.map-expand-btn, .nav__link[href="#global-air-quality"]').forEach((trigger) => {
      trigger.addEventListener("click", () => ensureGlobalMap());
    });

    let resizeRaf = 0;
    window.addEventListener("resize", () => {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (map) map.invalidateSize();
        if (miniMap) miniMap.invalidateSize();
      });
    }, { passive: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
