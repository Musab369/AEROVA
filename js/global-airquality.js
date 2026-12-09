(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const POLLUTANTS = [["pm2_5", "PM2.5"], ["pm10", "PM10"], ["co", "CO"], ["no2", "NO₂"], ["so2", "SO₂"], ["o3", "O₃"]];
  const cache = new Map();
  let map, markerLayer, requestTimer, lastStationCenter = null;

  async function request(lat, lon, type) {
    const key = type + ":" + lat.toFixed(3) + ":" + lon.toFixed(3);
    if (cache.has(key)) return cache.get(key);
    let saved = null;
    try { const raw = localStorage.getItem("aerova_global_" + key); if (raw) saved = JSON.parse(raw).data; } catch (_) { /* storage may be unavailable */ }
    try {
      const response = await fetch("/api/global-airquality?" + new URLSearchParams({ lat, lon, type }), { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || data.status !== "ok") throw new Error(data && data.error || "Global air-quality data is unavailable.");
      cache.set(key, data);
      try { localStorage.setItem("aerova_global_" + key, JSON.stringify({ data, cachedAt: new Date().toISOString() })); } catch (_) { /* continue without persistent cache */ }
      return data;
    } catch (error) {
      if (saved && saved.status === "ok") { saved.stale = true; saved.cacheFallback = true; cache.set(key, saved); return saved; }
      throw error;
    }
  }
  function band(aqi) {
    return aqi <= 50 ? ["Good", "#22c55e"] : aqi <= 100 ? ["Moderate", "#eab308"] : aqi <= 150 ? ["Unhealthy for sensitive groups", "#f97316"] : aqi <= 200 ? ["Unhealthy", "#ef4444"] : aqi <= 300 ? ["Very unhealthy", "#a855f7"] : ["Hazardous", "#7f1d1d"];
  }
  function message(text, isError) { const node = $("globalAqiMessage"); node.textContent = text; node.classList.toggle("is-error", !!isError); }
  function fmtTime(value) { const d = value && new Date(value); return d && Number.isFinite(d.getTime()) ? d.toLocaleString() : "Time unavailable"; }
  function renderReading(data, label) {
    $("globalAqiSummary").hidden = false;
    $("globalAqiPlace").textContent = label || data.location || (data.latitude.toFixed(3) + ", " + data.longitude.toFixed(3));
    $("globalAqiSource").textContent = data.dataType === "monitoring-station" ? "Monitoring station · " + data.dataProvider : "Model-based · " + data.dataProvider;
    const [category, color] = band(Number(data.aqi));
    $("globalAqiValue").textContent = String(data.aqi);
    $("globalAqiValue").style.color = color;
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
  async function loadStations(force) {
    const center = map.getCenter();
    if (!force && lastStationCenter && map.distance(center, lastStationCenter) < 18000) return;
    lastStationCenter = center;
    try {
      const result = await request(center.lat, center.lng, "stations");
      markerLayer.clearLayers();
      (result.stations || []).forEach((station) => {
        const color = station.aqi == null ? "#94a3b8" : band(station.aqi)[1];
        const marker = L.circleMarker([station.latitude, station.longitude], { radius: 7, color, fillColor: color, fillOpacity: 0.86, weight: 2 });
        marker.bindPopup(popupNode(station)); marker.addTo(markerLayer);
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
  async function showHybrid(lat, lon, label, countryCode) {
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
          Object.entries(station.pollutants || {}).forEach(([key, value]) => { pollutants[key.toLowerCase()] = value; pollutantUnits[key.toLowerCase()] = "AQI sub-index"; });
          const reading = { status: "ok", location: station.station, latitude: station.latitude, longitude: station.longitude, aqi: station.aqi, aqiStandard: "India AQI", category: station.category || "", pollutants, pollutantUnits, dataProvider: "India CPCB station feed", dataType: "monitoring-station", observationTime: station.updated };
          renderReading(reading, label || station.station);
          try { localStorage.setItem(cacheKey, JSON.stringify(reading)); } catch (_) { /* optional cache */ }
          message("Using the existing India AQI station provider. Pollutant values are station sub-indices, not concentrations.");
          return;
        } catch (indiaError) {
          try { const saved = JSON.parse(localStorage.getItem(cacheKey)); if (saved && saved.status === "ok") { saved.stale = true; renderReading(saved, label || saved.location); message("India station service is unavailable. Showing the last successful India station reading with its original observation time.", true); return; } } catch (_) { /* no cached India reading */ }
          throw indiaError;
        }
      }
      const result = await request(lat, lon, "hybrid");
      renderReading(result, label || result.location);
      if (result.dataType === "monitoring-station") message("Using a valid nearby OpenAQ station observation. Station data is distinct from model estimates.");
      else message("No suitable recent station observation was available. Showing the Open-Meteo CAMS model estimate.");
    } catch (error) { message(error.message, true); }
  }
  function showSelectedLocation(location) {
    if (!location || !Number.isFinite(Number(location.lat)) || !Number.isFinite(Number(location.lon))) return;
    const lat = Number(location.lat), lon = Number(location.lon);
    const title = [location.city, location.country].filter(Boolean).join(", ") || "Selected location";
    const countryCode = String(location.countryCode || (String(location.country || "").toLowerCase() === "india" ? "in" : ""));
    map.setView([lat, lon], 10);
    showHybrid(lat, lon, title, countryCode);
    loadStations(true);
  }
  function init() {
    if (!$("globalAqiMap") || !window.L) { message("The interactive map could not be loaded. Check your connection and reload.", true); return; }
    map = L.map("globalAqiMap", { worldCopyJump: true }).setView([20, 0], 2);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    markerLayer = L.layerGroup().addTo(map);
    map.on("click", (e) => showModel(e.latlng.lat, e.latlng.lng));
    map.on("moveend", () => { clearTimeout(requestTimer); requestTimer = setTimeout(() => loadStations(false), 650); });
    window.addEventListener("aerova:locationchange", (event) => showSelectedLocation(event.detail));
    // Follow the location selected by AEROVA's existing top navbar search.
    const selected = window.AEROVA_CURRENT_LOCATION;
    if (selected) showSelectedLocation(selected);
    else { message("Choose a location from the top navbar to load air quality."); loadStations(true); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
