/* =========================================================
   AEROVA – Guides Theme Sync & Hub Search/Category Filter
   ========================================================= */
(function () {
  "use strict";

  const THEME_KEY = "aerova.theme";
  const btn = document.getElementById("themeToggle");
  const iconUse = document.getElementById("themeIconUse");
  const meta = document.getElementById("themeMeta");

  function applyTheme(theme) {
    const dark = theme === "dark";
    if (dark) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    if (iconUse) iconUse.setAttribute("href", dark ? "#i-sun" : "#i-moon");
    if (meta) meta.setAttribute("content", dark ? "#0a1220" : "#d9ecea");
    if (btn) {
      const label = dark ? "Switch to light theme" : "Switch to dark theme";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.setAttribute("aria-pressed", String(dark));
    }
  }

  let current = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") current = saved;
  } catch (_) {}
  applyTheme(current);

  if (btn) {
    btn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
      applyTheme(next);
    });
  }

  // Hub search & category filtering (present only on /guides)
  const searchInput = document.getElementById("guideSearch");
  const clearBtn = document.getElementById("guideSearchClear");
  const statusEl = document.getElementById("guideFilterStatus");
  const pills = Array.from(document.querySelectorAll("[data-cat-filter]"));
  const sections = Array.from(document.querySelectorAll("[data-cat-section]"));
  const cards = Array.from(document.querySelectorAll("[data-guide-card]"));

  if (!searchInput || !cards.length) return;

  let activeCategory = "all";

  function applyFilter() {
    const q = searchInput.value.trim().toLowerCase();
    if (clearBtn) clearBtn.hidden = !q;

    let visibleCount = 0;
    cards.forEach((card) => {
      const cat = card.dataset.category || "";
      const haystack = (card.dataset.keywords || card.textContent || "").toLowerCase();
      const catMatch = activeCategory === "all" || cat === activeCategory;
      const queryMatch = !q || haystack.includes(q);
      const show = catMatch && queryMatch;
      card.hidden = !show;
      if (show) visibleCount++;
    });

    sections.forEach((sec) => {
      const secCards = Array.from(sec.querySelectorAll("[data-guide-card]"));
      const anyVisible = secCards.some((c) => !c.hidden);
      sec.hidden = !anyVisible;
    });

    if (statusEl) {
      if (!q && activeCategory === "all") {
        statusEl.textContent = "Showing all 5 guide categories (" + visibleCount + " resources).";
      } else if (visibleCount === 0) {
        statusEl.textContent = "No matching guides found for \"" + searchInput.value.trim() + "\". Try searching AQI, PM2.5, PM10, weather, or health.";
      } else {
        statusEl.textContent = "Showing " + visibleCount + " matching " + (visibleCount === 1 ? "resource" : "resources") + ".";
      }
    }
  }

  pills.forEach((pill) => {
    pill.addEventListener("click", () => {
      activeCategory = pill.dataset.catFilter || "all";
      pills.forEach((p) => {
        const on = p === pill;
        p.classList.toggle("is-active", on);
        p.setAttribute("aria-pressed", String(on));
      });
      applyFilter();
    });
  });

  searchInput.addEventListener("input", applyFilter);
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      applyFilter();
      searchInput.focus();
    });
  }
})();
