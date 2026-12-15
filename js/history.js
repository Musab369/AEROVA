/* AEROVA – Historical Records section. Load this BEFORE js/script.js so its navigation picks the section up. */
(function () {
  "use strict";

  const anchor = document.getElementById("about");
  if (!anchor) return;

  const section = document.createElement("section");
  section.className = "section hist";
  section.id = "history";
  section.dataset.section = "";
  section.dataset.title = "Historical Records";
  section.setAttribute("aria-labelledby", "hist-title");
  section.innerHTML = `
    <header class="section__head"><div>
      <h2 class="section__title" id="hist-title">Historical Records</h2>
      <p class="section__sub">Highest and lowest values in AEROVA's stored data. These are modelled estimates, not official all-time records. <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Weather data by Open-Meteo.com</a> (CC BY 4.0).</p>
    </div></header>
    <div class="card hist-controls">
      <form class="hist-search" role="search">
        <input type="search" id="histQuery" placeholder="Search a city" aria-label="City for historical records" maxlength="100" />
        <button type="submit" class="btn btn--primary">Search</button>
        <button type="button" class="btn btn--ghost" id="histCurrent">Use selected city</button>
      </form>
      <ul class="hist-results" id="histResults" hidden></ul>
      <div class="hist-filters">
        <label>Year <select id="histYear"><option value="">All years</option></select></label>
        <label>Season <select id="histSeason"><option value="">All seasons</option>
          <option value="winter">Winter (Dec–Feb)</option><option value="summer">Summer (Mar–May)</option>
          <option value="monsoon">Monsoon (Jun–Sep)</option><option value="post_monsoon">Post-monsoon (Oct–Nov)</option></select></label>
        <label>Data <select id="histType"><option value="all">Temperature and AQI</option>
          <option value="temperature">Temperature</option><option value="air">Air quality</option></select></label>
      </div>
    </div>
    <p class="hist-status" id="histStatus" role="status">Search for a city to see its records.</p>
    <div id="histBody"></div>`;
  anchor.before(section);

  const planner = document.querySelector('.nav__link[href="#planner"]');
  if (planner) {
    const link = document.createElement("a");
    link.className = "nav__link";
    link.href = "#history";
    link.dataset.navLink = "";
    link.dataset.title = "Historical Records";
    link.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-cal"/></svg><span>Historical Records</span>';
    planner.after(link);
  }

  const $ = (id) => document.getElementById(id);
  const SEASONS = [["winter", "Winter"], ["summer", "Summer"], ["monsoon", "Monsoon"], ["post_monsoon", "Post-monsoon"]];
  const filled = new Set();
  let place = null, pending = null, seq = 0, visible = false, data = null;

  function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function svg(tag, attrs, text) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
    if (text !== undefined) n.textContent = text;
    return n;
  }
  const status = (text) => { $("histStatus").textContent = text; };
  const niceDate = (d) => new Date(d + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  async function call(url, options) {
    const res = await fetch(url, options);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error((body && body.error) || "Historical records are unavailable right now.");
    return body;
  }

  /* ---- loading ---- */
  async function choose(city) {
    const mine = ++seq;
    place = null; data = null;
    $("histBody").textContent = "";
    status("Finding " + city.city + "…");
    try {
      const { location } = await call("/api/history/location", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: city.city, lat: Number(city.lat), lon: Number(city.lon) })
      });
      if (mine !== seq) return;
      place = location;
      await refresh(mine);
      if (mine !== seq || filled.has(location.id)) return;
      let incomplete = false;
      for (const [dataset, label] of [["temperature", "temperature"], ["air-quality", "air quality"]]) {
        let step;
        do {
          status("Collecting " + label + " history. Stored values appear as they arrive.");
          step = await call("/api/history/" + dataset + "?id=" + location.id, { method: "POST" });
          if (mine !== seq) return;
          if (step.added) await refresh(mine, true);
          if (mine !== seq) return;
        } while (step.state === "partial");
        if (step.state === "waiting") incomplete = true;
      }
      await refresh(mine, true);
      if (mine !== seq) return;
      if (incomplete) status("Some years are still pending. Select the city again in a few minutes.");
      else filled.add(location.id);
    } catch (error) {
      if (mine === seq) status(error.message);
    }
  }

  let readSeq = 0;
  async function refresh(mine = seq, bust) {
    if (!place) return;
    const read = ++readSeq;
    const q = new URLSearchParams({ id: place.id, type: $("histType").value });
    if ($("histYear").value) q.set("year", $("histYear").value);
    if ($("histSeason").value) q.set("season", $("histSeason").value);
    if (bust) q.set("v", Date.now()); // skip the 5-minute cache after new data arrives
    const all = new URLSearchParams(q);
    all.delete("year"); all.delete("season"); // comparisons always show every year
    const [records, seasons] = await Promise.all([call("/api/history/records?" + q), call("/api/history/seasons?" + all)]);
    if (mine !== seq || read !== readSeq) return;
    data = { records, seasons };
    render();
  }

  /* ---- rendering ---- */
  function recordTile(label, record, unit) {
    const tile = node("div", "hist-record");
    tile.append(node("span", "hist-record__label", label),
      node("strong", "hist-record__value", record ? record.value + unit : "Unavailable"),
      node("span", "hist-record__date", record ? niceDate(record.date) + (record.category ? ", " + record.category : "") : "No stored data for this selection"));
    return tile;
  }

  function lineChart(title, rows, series) {
    const wrap = node("figure", "hist-chart"), legend = node("div", "hist-legend");
    const values = rows.flatMap((r) => series.map((s) => s.get(r))).filter((v) => v != null);
    if (!values.length) return null;
    const lo = Math.floor(Math.min(0, ...values) / 10) * 10, hi = Math.ceil(Math.max(...values) / 10) * 10 || 10;
    const x = (i) => 46 + (rows.length === 1 ? 280 : (i * 560) / (rows.length - 1));
    const y = (v) => 210 - ((v - lo) / (hi - lo || 1)) * 190;
    const chart = svg("svg", { viewBox: "0 0 620 240", role: "img", "aria-label": title });
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      chart.append(svg("line", { x1: 40, x2: 612, y1: y(v), y2: y(v), class: "hist-grid" }),
        svg("text", { x: 34, y: y(v) + 4, "text-anchor": "end" }, Math.round(v)));
    }
    rows.forEach((r, i) => chart.append(svg("text", { x: x(i), y: 232, "text-anchor": "middle" }, r.year + (r.complete ? "" : "*"))));
    series.forEach((s) => {
      let d = "", pen = "M";
      rows.forEach((r, i) => {
        const v = s.get(r);
        if (v == null) { pen = "M"; return; }
        d += pen + x(i) + " " + y(v) + " "; pen = "L";
        const dot = svg("circle", { cx: x(i), cy: y(v), r: 4, fill: s.color });
        dot.append(svg("title", {}, r.year + " " + s.name + ": " + v));
        chart.append(dot);
      });
      chart.append(svg("path", { d, fill: "none", stroke: s.color, "stroke-width": 2.5 }));
      const key = node("span", "", s.name);
      key.style.setProperty("--c", s.color);
      legend.append(key);
    });
    const scroll = node("div", "hist-scroll");
    scroll.append(chart);
    wrap.append(node("figcaption", "", title), scroll, legend);
    return wrap;
  }

  /* Year × season grid: colour strength shows how a cell compares with the others. */
  function seasonGrid(title, seasons, get, color) {
    const values = seasons.map(get).filter((v) => v != null);
    if (!values.length) return null;
    const lo = Math.min(...values), span = Math.max(...values) - lo || 1;
    const chosen = $("histSeason").value;
    const columns = SEASONS.filter(([key]) => !chosen || key === chosen);
    const table = node("table", "hist-table"), head = node("tr");
    table.append(node("caption", "", title));
    head.append(node("th", "", "Year"), ...columns.map(([, label]) => node("th", "", label)));
    table.append(head);
    const byYearSeason = new Map();
    seasons.forEach((item) => byYearSeason.set(item.year + ":" + item.season, item));
    [...new Set(seasons.map((s) => s.year))].sort((a, b) => b - a).forEach((year) => {
      const row = node("tr");
      row.append(node("th", "", year));
      columns.forEach(([key]) => {
        const s = byYearSeason.get(year + ":" + key), v = s ? get(s) : null;
        const cell = node("td", "", v == null ? "—" : v + (s.complete ? "" : "*"));
        if (v != null) cell.style.background = `color-mix(in srgb, ${color} ${Math.round(10 + ((v - lo) / span) * 50)}%, transparent)`;
        row.append(cell);
      });
      table.append(row);
    });
    const scroll = node("div", "hist-scroll");
    scroll.append(table);
    return scroll;
  }

  function yearOptions() {
    const select = $("histYear"), current = select.value;
    const { records, seasons } = data;
    const years = [records, seasons].flatMap((r) => ["temperature", "airQuality"].flatMap((k) =>
      ((r[k] && (r[k].yearly || r[k].seasons)) || []).map((i) => String(i.year))));
    const all = [...new Set([...years, ...(current ? [current] : [])])].sort().reverse();
    select.replaceChildren(new Option("All years", ""), ...all.map((y) => new Option(y, y)));
    select.value = current;
  }

  function panel(kind) {
    const records = data.records[kind];
    if (!records) return null;
    const temperature = kind === "temperature";
    const card = node("article", "card hist-panel");
    card.append(node("h3", "card__title", temperature ? "Temperature" : "Air quality (US AQI)"));
    if (!records.available) {
      card.append(node("p", "card__sub", "No historical data is stored for this location yet."));
      return card;
    }
    card.append(node("p", "card__sub", `${records.source}. Stored from ${niceDate(records.coverage.from)} to ${niceDate(records.coverage.to)}.`));
    const r = records.records, unit = temperature ? " °C" : "";
    const tiles = node("div", "hist-records");
    tiles.append(recordTile("Highest in stored data", r.highest, unit), recordTile("Lowest in stored data", r.lowest, unit),
      recordTile(temperature ? "Average" : "Average AQI", r.average == null ? null : { value: r.average, date: records.coverage.to }, unit));
    if (r.average != null) tiles.lastChild.lastChild.textContent = r.days + " days in this selection";
    card.append(tiles);

    const chosen = $("histSeason").value;
    const seasons = (data.seasons[kind] && data.seasons[kind].seasons) || [];
    // With a season selected, the yearly trend follows that season only.
    const trend = chosen ? seasons.filter((s) => s.season === chosen) : records.yearly;
    const series = temperature
      ? [{ name: "Highest", color: "var(--aq-unhealthy)", get: (i) => i.highest && i.highest.value },
         { name: "Average", color: "var(--warn)", get: (i) => i.average },
         { name: "Lowest", color: "var(--cyan)", get: (i) => i.lowest && i.lowest.value }]
      : [{ name: "Highest", color: "var(--aq-unhealthy)", get: (i) => i.highest && i.highest.value },
         { name: "Average", color: "var(--warn)", get: (i) => i.average },
         { name: "Lowest", color: "var(--aq-good)", get: (i) => i.lowest && i.lowest.value }];
    const blocks = [
      lineChart(temperature ? "Temperature by year (°C)" : "AQI by year", trend, series),
      seasonGrid(temperature ? "Average temperature by season (°C)" : "Average AQI by season", seasons, (s) => s.average,
        temperature ? "var(--warn)" : "var(--aq-unhealthy)")
    ];
    card.append(...blocks.filter(Boolean), node("p", "card__sub", "* Incomplete period. Winter is named after the year in which it ends."));
    return card;
  }

  function render() {
    yearOptions();
    const header = node("p", "hist-place", [place.city, place.state, place.country].filter(Boolean).join(", "));
    $("histBody").replaceChildren(header, ...["temperature", "airQuality"].map(panel).filter(Boolean));
    status("");
  }

  /* ---- events ---- */
  // Downloads start only when the section is actually on screen.
  function request(city) {
    pending = city;
    if (visible) { pending = null; choose(city); }
  }
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible && pending) request(pending);
  }).observe(section);

  // GPS positions are never stored. If we can't confirm it was a normal selection, do nothing.
  function savedCity() {
    try { return JSON.parse(localStorage.getItem("aerova.city")); } catch (_) { return null; }
  }
  window.addEventListener("aerova:locationchange", (event) => {
    setTimeout(() => { // script.js saves the city just after this event
      const saved = savedCity(), city = event.detail;
      if (saved && !saved.tracked && saved.lat === city.lat && saved.lon === city.lon) request(city);
    }, 0);
  });

  $("histCurrent").addEventListener("click", () => {
    const city = window.AEROVA_CURRENT_LOCATION, saved = savedCity();
    if (!city || (saved && saved.tracked)) status("Device locations aren't saved to history. Search for your city instead.");
    else choose(city);
  });

  section.querySelector(".hist-search").addEventListener("submit", async (event) => {
    event.preventDefault();
    const q = $("histQuery").value.trim(), list = $("histResults");
    if (q.length < 2) return;
    try {
      const found = await call("/api/weather?" + new URLSearchParams({ type: "geo/1.0/direct", q, limit: 5 }));
      list.replaceChildren(...found.map((g) => {
        const li = node("li"), button = node("button", "btn btn--ghost", [g.name, g.state, g.country].filter(Boolean).join(", "));
        button.type = "button";
        button.addEventListener("click", () => { list.hidden = true; choose({ city: g.name, lat: g.lat, lon: g.lon }); });
        li.append(button);
        return li;
      }));
      list.hidden = !found.length;
      if (!found.length) status("No city found. Check the spelling.");
    } catch (error) { status(error.message); }
  });

  ["histYear", "histSeason", "histType"].forEach((id) => $(id).addEventListener("change", () => {
    const mine = seq;
    refresh(mine).catch((error) => { if (mine === seq) status(error.message); });
  }));
})();
