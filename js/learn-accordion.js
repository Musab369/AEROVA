/* AEROVA – Learn section accordion.
   Wraps each .learn-card in a native <details>/<summary>.
   Phones (<= 600px): collapsed, tap the heading to read. Larger screens: always open.
   The full text stays in the page HTML, so crawlers and no-JS visitors still get it. */
(function () {
  "use strict";
  var mq = window.matchMedia("(max-width: 600px)");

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
