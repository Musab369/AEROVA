(() => {
  const themeMeta = document.getElementById("themeMeta");

  function applyTheme(value) {
    const dark = value === "dark";
    if (dark) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    if (themeMeta) themeMeta.content = dark ? "#0a1220" : "#d9ecea";
  }

  let savedTheme = "light";
  try {
    const stored = localStorage.getItem("aerova.theme");
    if (stored === "dark" || stored === "light") savedTheme = stored;
  } catch (_) {
    // Use the light theme when browser storage is unavailable.
  }
  applyTheme(savedTheme);

  window.addEventListener("storage", (event) => {
    if (event.key !== "aerova.theme") return;
    applyTheme(event.newValue === "dark" ? "dark" : "light");
  });
})();
