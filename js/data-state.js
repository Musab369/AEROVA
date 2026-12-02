(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AEROVA_DATA_STATE = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  function applyResult(previous, result) {
    const old = previous || { data: null, updatedAt: null };
    if (result && result.ok && result.data) {
      return {
        status: "live",
        data: result.data,
        updatedAt: result.updatedAt || null,
        error: ""
      };
    }
    return {
      status: old.data ? "stale" : "unavailable",
      data: old.data || null,
      updatedAt: old.updatedAt || null,
      error: result && result.error ? String(result.error) : "Data is unavailable."
    };
  }

  function summarize(status) {
    const current = status || {};
    const wxLive = current.weatherStatus === "live";
    const aqiLive = current.aqiStatus === "live";
    if (current.loading) return current.contentLoading ? "FETCHING LIVE DATA..." : "REFRESHING LIVE DATA...";
    if (wxLive && aqiLive) return "LIVE · WEATHER + AQI";
    if (!wxLive && !aqiLive && current.weatherStatus === "unavailable" && current.aqiStatus === "unavailable") return "DATA UNAVAILABLE · DEMO DATA";
    const wx = current.weatherStatus === "stale" ? "WEATHER STALE" : wxLive ? "WEATHER LIVE" : "WEATHER UNAVAILABLE";
    const aqi = current.aqiStatus === "stale" ? "AQI STALE" : aqiLive ? "AQI LIVE" : "AQI UNAVAILABLE";
    return wx + " · " + aqi;
  }

  return { applyResult, summarize };
});
