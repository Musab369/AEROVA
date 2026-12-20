/* AEROVA – Learn section accordion.
   Wraps each .learn-card in a native <details>/<summary>.
   Phones (<= 600px): collapsed, tap the heading to read. Larger screens: always open.
   The full text stays in the page HTML, so crawlers and no-JS visitors still get it. */
(function () {
  "use strict";
  var mq = window.matchMedia("(max-width: 600px)");

  /* Self-contained styles: guarantees the layout even if css/learn.css is cached or missing. */
  (function injectStyles() {
    if (document.getElementById("learn-accordion-css")) return;
    var s = document.createElement("style");
    s.id = "learn-accordion-css";
    s.textContent = `/* ===== Accordion cards + mobile fixes (added) ===== */
.learn-card p, .learn-card li, .learn-card dt, .learn-card dd, .learn-card td, .learn-card th { overflow-wrap: break-word; min-width: 0; }
.learn-stack, .learn-card, .learn-term { min-width: 0; }

details.learn-card { display: block; padding: 0; }
details.learn-card > summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  min-height: 56px; padding: clamp(14px, 2.4vw, 22px) clamp(16px, 2.4vw, 26px); border-radius: inherit;
}
details.learn-card > summary::-webkit-details-marker { display: none; }
details.learn-card > summary .card__title { margin: 0; font-size: 18px; line-height: 1.3; }
details.learn-card > summary::after {
  content: ""; flex: none; width: 9px; height: 9px; margin-right: 4px;
  border-right: 2px solid var(--text-dim); border-bottom: 2px solid var(--text-dim);
  transform: rotate(45deg); transition: transform 0.2s var(--ease);
}
details.learn-card[open] > summary::after { transform: rotate(-135deg); }
details.learn-card > summary:focus-visible { outline: 2px solid var(--emerald); outline-offset: -2px; }
.learn-body { display: flex; flex-direction: column; gap: 12px; padding: 0 clamp(16px, 2.4vw, 26px) clamp(16px, 2.4vw, 26px); min-width: 0; }

/* Tablet/desktop: always open, no toggle affordance */
@media (min-width: 601px) {
  details.learn-card > summary { pointer-events: none; cursor: default; }
  details.learn-card > summary::after { display: none; }
}

/* Phones: stack the comparison table so no column is cut off */
@media (max-width: 600px) {
  .learn-table-wrap { overflow: visible; border: 0; }
  .learn-table { min-width: 0; display: block; }
  .learn-table thead { display: none; }
  .learn-table tbody, .learn-table tr, .learn-table th, .learn-table td { display: block; }
  .learn-table tr { border: 1px solid var(--line); border-radius: 12px; margin-bottom: 10px; overflow: hidden; }
  .learn-table tbody th { white-space: normal; background: var(--surface-2); border-bottom: 1px solid var(--line); }
  .learn-table td { border-bottom: 1px solid var(--line); }
  .learn-table tr td:last-child { border-bottom: 0; }
  .learn-table td::before { content: attr(data-label); display: block; margin-bottom: 2px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-mute); }
}

/* ===== PM10 vs PM2.5 table: robust responsive fix (v2) ===== */
.learn-card .learn-table-wrap { overflow: visible; border: 0; max-width: 100%; }
.learn-card .learn-table { width: 100%; min-width: 0; table-layout: fixed; border: 1px solid var(--line); border-radius: var(--r-md); border-collapse: separate; border-spacing: 0; overflow: hidden; }
.learn-card .learn-table th, .learn-card .learn-table td { white-space: normal; overflow-wrap: anywhere; word-break: normal; hyphens: auto; }
.learn-card .learn-table tbody th { width: 24%; }

@media (max-width: 800px) {
  .learn-card .learn-table, .learn-card .learn-table tbody, .learn-card .learn-table tr,
  .learn-card .learn-table tbody th, .learn-card .learn-table td { display: block; width: 100%; box-sizing: border-box; }
  .learn-card .learn-table { border: 0; table-layout: auto; overflow: visible; }
  .learn-card .learn-table thead { display: none; }
  .learn-card .learn-table tr { border: 1px solid var(--line); border-radius: 12px; margin-bottom: 10px; overflow: hidden; background: var(--surface-2); }
  .learn-card .learn-table tbody th { width: 100%; background: var(--surface); border-bottom: 1px solid var(--line); }
  .learn-card .learn-table td { border-bottom: 1px solid var(--line); }
  .learn-card .learn-table tr td:last-child { border-bottom: 0; }
  .learn-card .learn-table td::before { content: attr(data-label); display: block; margin-bottom: 2px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-mute); }
}

/* grid blow-out fix: let cards shrink to the screen width */
#learn, #learn .learn-stack { min-width: 0; max-width: 100%; }
#learn .learn-stack { grid-template-columns: minmax(0, 1fr); }
#learn .learn-card, #learn .learn-body { min-width: 0; max-width: 100%; box-sizing: border-box; }
#learn .learn-toc ul { min-width: 0; }
`;
    document.head.appendChild(s);
  })();


  function enhance(card) {
    var heading = card.querySelector(":scope > .card__title");
    if (!heading) return null;
    var details = document.createElement("details");
    details.className = card.className;
    if (card.id) details.id = card.id;

    var summary = document.createElement("summary");
    summary.appendChild(heading); // keeps the h3, so the heading outline is unchanged

    var body = document.createElement("div");
    body.className = "learn-body";
    while (card.firstChild) body.appendChild(card.firstChild);

    details.append(summary, body);
    card.replaceWith(details);
    return details;
  }

  function labelTables(root) {
    root.querySelectorAll(".learn-table").forEach(function (table) {
      var heads = Array.prototype.map.call(table.querySelectorAll("thead th"), function (th) { return th.textContent.trim(); });
      table.querySelectorAll("tbody tr").forEach(function (row) {
        row.querySelectorAll("td").forEach(function (td, i) { td.setAttribute("data-label", heads[i + 1] || ""); });
      });
    });
  }

  function init() {
    var section = document.getElementById("learn");
    if (!section) return;
    var cards = Array.prototype.slice.call(section.querySelectorAll("article.learn-card"));
    var all = cards.map(enhance).filter(Boolean);
    labelTables(section);

    function sync() { all.forEach(function (d) { d.open = !mq.matches; }); }
    sync();
    (mq.addEventListener ? mq.addEventListener("change", sync) : mq.addListener(sync));

    // Open the target card when arriving via the contents list or a #hash link.
    function openFromHash() {
      var id = decodeURIComponent((location.hash || "").slice(1));
      var target = id && document.getElementById(id);
      if (target && target.tagName === "DETAILS" && section.contains(target)) {
        target.open = true;
        target.scrollIntoView({ block: "start" });
      }
    }
    section.querySelectorAll('.learn-toc a[href^="#"]').forEach(function (a) {
      a.addEventListener("click", function () {
        var t = document.getElementById(a.getAttribute("href").slice(1));
        if (t && t.tagName === "DETAILS") t.open = true;
      });
    });
    window.addEventListener("hashchange", openFromHash);
    if (location.hash) openFromHash();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
