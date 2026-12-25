/* "Share Weather & AQI Report" dialog. Always reports the dashboard's selected city. */
(function () {
  "use strict";

  const R = window.AEROVA_REPORT;
  const card = window.AEROVA_REPORT_CARD;
  const trigger = document.getElementById("shareReportBtn");
  const dialog = document.getElementById("shareDialog");
  if (!R || !card || !trigger || !dialog) return;

  const $ = (id) => document.getElementById(id);
  const canvas = $("srCanvas");
  const status = $("srStatus");
  const actions = $("srActions");
  let session = 0;      // ignores async work from a dialog that was closed
  let current = null;   // { report, url, message, file }

  let fontsReady;
  function loadFonts() {
    if (!("FontFace" in window)) return Promise.resolve();
    fontsReady = fontsReady || Promise.all([["Regular", "400", ""], ["Bold", "700", "Bold"]].map(([name, weight, suffix]) =>
      new FontFace(card.FONT + suffix, "url(/assets/fonts/Inter-" + name + ".ttf)", { weight }).load()
        .then((face) => document.fonts.add(face))
    )).catch(() => {}); // system fonts are an acceptable fallback
    return fontsReady;
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const source = () => (window.AEROVA_REPORT_SOURCE ? window.AEROVA_REPORT_SOURCE() : null);

  async function prepare() {
    const mine = ++session;
    current = null;
    actions.hidden = true;
    canvas.hidden = true;
    status.textContent = "Preparing your report…";

    let data = source();
    for (let i = 0; i < 40 && data && data.loading; i++) {
      await wait(500);
      if (mine !== session) return;
      data = source();
    }
    if (!data || data.loading) { status.textContent = "Data is still loading. Close this and try again in a moment."; return; }
    const report = R.build(data);
    if (!report) { status.textContent = "Weather and AQI are both unavailable for this city, so there is nothing to share yet. Refresh and try again."; return; }

    await loadFonts();
    if (mine !== session) return;
    card.draw(canvas.getContext("2d"), report);
    canvas.hidden = false;

    const info = R.describe(report);
    canvas.setAttribute("aria-label", info.place + ": " + info.description);
    const base = /^https?:$/.test(location.protocol) ? location.origin : R.SITE;
    const url = base + "/share?data=" + R.encode(report);
    const message = info.place + " weather & air quality: " + info.summary + " (snapshot " + R.formatTime(report.t, report.z) + ")";

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (mine !== session) return;
    const slug = (report.c.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "")) || "city";
    const filename = "aerova-" + slug + "-report.png";
    // The file is prepared now so the share tap still counts as a user gesture.
    const file = blob && typeof File === "function" ? new File([blob], filename, { type: "image/png" }) : null;
    current = { report, url, message, file, blob, filename };

    $("srWhatsApp").href = "https://wa.me/?text=" + encodeURIComponent(message + "\n" + url);
    $("srTelegram").href = "https://t.me/share/url?url=" + encodeURIComponent(url) + "&text=" + encodeURIComponent(message);
    $("srUrl").value = url;
    $("srNativeLink").hidden = !navigator.share;
    $("srNativeImage").hidden = !(file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
    $("srDownload").disabled = !blob;

    const stale = R.staleWarnings(report);
    const missing = [!report.w && "weather", !report.a && "AQI"].filter(Boolean);
    status.textContent = [
      stale.length ? "Warning: the " + stale.join(" and ") + " data is not current. The report says so." : "",
      missing.length ? "The " + missing.join(" and ") + " data is unavailable and is marked that way." : "",
      $("srNativeImage").hidden ? "This browser can't share image files. Download the PNG and attach it instead." : ""
    ].filter(Boolean).join(" ");
    actions.hidden = false;
  }

  function share(payload) {
    navigator.share(payload).catch((error) => {
      if (error && error.name !== "AbortError") status.textContent = "Sharing failed. Use Download PNG or Copy link instead.";
    });
  }

  trigger.addEventListener("click", () => {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    prepare();
  });
  $("srClose").addEventListener("click", () => (dialog.close ? dialog.close() : dialog.removeAttribute("open")));
  dialog.addEventListener("click", (e) => { if (e.target === dialog && dialog.close) dialog.close(); });
  dialog.addEventListener("close", () => { session++; });

  $("srDownload").addEventListener("click", () => {
    if (!current || !current.blob) return;
    const href = URL.createObjectURL(current.blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = current.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  });
  $("srNativeImage").addEventListener("click", () => {
    if (current) share({ files: [current.file], title: "AEROVA report", text: current.message + "\n" + current.url });
  });
  $("srNativeLink").addEventListener("click", () => {
    if (current) share({ title: "AEROVA report", text: current.message, url: current.url });
  });
  $("srCopy").addEventListener("click", async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.url);
      status.textContent = "Report link copied.";
    } catch (_) {
      $("srUrl").focus();
      $("srUrl").select();
      status.textContent = "Couldn't copy automatically. The link is selected so you can copy it.";
    }
  });
})();
