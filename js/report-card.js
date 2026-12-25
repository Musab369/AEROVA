/* Draws the 1200 × 630 report card on a 2D canvas context.
   The same code renders the browser download and the social preview. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./report-core.js"));
  else root.AEROVA_REPORT_CARD = factory(root.AEROVA_REPORT);
})(typeof window !== "undefined" ? window : null, function (R) {
  "use strict";

  const WIDTH = 1200, HEIGHT = 630;
  const FONT = "AerovaReport";
  const WHITE = "#f4fbfc", DIM = "#a9cbd1", PANEL = "rgba(255,255,255,0.07)", LINE = "rgba(255,255,255,0.14)";

  const font = (size, bold) => (bold ? "bold " : "") + size + "px " + FONT + (bold ? "Bold" : "") + ", sans-serif";

  function box(ctx, x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  }

  // Shrinks the text, then truncates it, so it never leaves its box.
  function fit(ctx, str, x, y, maxWidth, size, bold, color) {
    let s = size;
    ctx.font = font(s, bold);
    while (s > Math.max(14, size * 0.55) && ctx.measureText(str).width > maxWidth) ctx.font = font(--s, bold);
    let out = str;
    while (out.length > 1 && ctx.measureText(out).width > maxWidth) out = out.replace(/.…$|.$/, "…");
    ctx.fillStyle = color;
    ctx.fillText(out, x, y);
    return ctx.measureText(out).width;
  }

  // Same mark as the #i-logo symbol in index.html.
  function logo(ctx, x, y) {
    box(ctx, x, y, 56, 56, 16, "#0f7b85");
    ctx.save();
    ctx.translate(x + 4, y + 4);
    ctx.scale(1.5, 1.5);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    [21, 14.6].forEach((base) => {
      ctx.beginPath();
      ctx.moveTo(6, base);
      ctx.bezierCurveTo(10.2, base, 11.3, base - 3.4, 14.7, base - 3.4);
      ctx.bezierCurveTo(18.1, base - 3.4, 19.8, base, 24, base);
      ctx.stroke();
    });
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(25, 8, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function background(ctx) {
    const g = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    g.addColorStop(0, "#07182c");
    g.addColorStop(0.55, "#0a2f45");
    g.addColorStop(1, "#0b5159");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  function header(ctx) {
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    logo(ctx, 48, 36);
    fit(ctx, "AEROVA", 120, 68, 300, 30, true, WHITE);
    fit(ctx, "Weather & Air Quality Report", 121, 91, 400, 17, false, DIM);
  }

  function draw(ctx, r) {
    background(ctx);
    header(ctx);

    const stale = R.staleWarnings(r);
    ctx.textAlign = "right";
    fit(ctx, "Snapshot · not a live reading", 1152, 60, 500, 18, true, WHITE);
    fit(ctx, R.formatTime(r.t, r.z), 1152, 88, 500, 17, false, DIM);
    ctx.textAlign = "left";

    fit(ctx, r.c, 48, 158, 760, 50, true, WHITE);
    fit(ctx, r.n || " ", 49, 189, 760, 22, false, DIM);
    if (stale.length) {
      box(ctx, 852, 142, 300, 44, 22, "rgba(245,158,11,0.18)", "#f59e0b");
      ctx.textAlign = "center";
      fit(ctx, "Older " + stale.join(" + ") + " data", 1002, 170, 270, 18, true, "#fcd34d");
      ctx.textAlign = "left";
    }

    // Weather panel
    box(ctx, 48, 208, 540, 232, 22, PANEL, LINE);
    fit(ctx, "TEMPERATURE", 80, 240, 300, 15, true, DIM);
    if (r.w) {
      fit(ctx, r.w.tp + "°C", 76, 320, 480, 82, true, WHITE);
      const ds = r.w.ds ? r.w.ds.charAt(0).toUpperCase() + r.w.ds.slice(1) : "Condition unavailable";
      fit(ctx, ds, 80, 354, 476, 24, false, WHITE);
    } else {
      fit(ctx, "Unavailable", 80, 310, 476, 48, true, WHITE);
    }
    [["HUMIDITY", r.w && r.w.hu != null ? r.w.hu + "%" : "Unavailable", 80],
     ["WIND", r.w && r.w.wd != null ? r.w.wd + " km/h" : "Unavailable", 330]].forEach(([label, value, x]) => {
      fit(ctx, label, x, 391, 220, 14, true, DIM);
      fit(ctx, value, x, 423, 226, 27, true, WHITE);
    });

    // Air quality panel
    const band = r.a && R.band(r.a.q, r.a.s);
    box(ctx, 612, 208, 540, 232, 22, PANEL, band ? band.color : LINE);
    fit(ctx, "AIR QUALITY INDEX" + (r.a ? " · " + R.STANDARD_LABEL[r.a.s].toUpperCase() : ""), 644, 240, 476, 15, true, DIM);
    if (r.a) {
      fit(ctx, String(r.a.q), 640, 320, 300, 82, true, band.color);
      box(ctx, 644, 339, 16, 16, 8, band.color);
      fit(ctx, band.label, 672, 356, 448, 27, true, WHITE);
      const source = r.a.k === "m" ? "Model estimate, not a station reading" : r.a.st ? "Station: " + r.a.st : "Monitoring station reading";
      fit(ctx, source, 644, 391, 476, 17, false, DIM);
      // Scale bar with the reading marked
      const max = r.a.s === "eu" ? 100 : 500;
      const g = ctx.createLinearGradient(644, 0, 1120, 0);
      ["#22c55e", "#eab308", "#f97316", "#ef4444", "#a855f7", "#e11d48"].forEach((c, i) => g.addColorStop(i / 5, c));
      box(ctx, 644, 411, 476, 10, 5, g);
      box(ctx, 644 + 470 * Math.min(1, r.a.q / max), 403, 6, 26, 3, WHITE);
    } else {
      fit(ctx, "Unavailable", 644, 310, 476, 48, true, WHITE);
    }

    // Pollutants
    box(ctx, 48, 452, 1104, 98, 18, PANEL, LINE);
    if (r.a) {
      fit(ctx, R.pollutantHeading(r.a), 80, 477, 1040, 13, true, DIM);
      R.pollutants(r.a).forEach((p, i) => {
        const x = 80 + i * 180;
        fit(ctx, p.name, x, 503, 165, 15, false, DIM);
        fit(ctx, p.text, x, 533, 165, 23, true, WHITE);
      });
    } else {
      fit(ctx, "Pollutant information unavailable", 80, 509, 1040, 22, true, WHITE);
    }

    fit(ctx, "Weather " + R.updatedLine(r.w, r.z), 48, 580, 760, 16, false, DIM);
    fit(ctx, "AQI " + R.updatedLine(r.a, r.z), 48, 606, 760, 16, false, DIM);
    ctx.textAlign = "right";
    fit(ctx, R.SITE.replace("https://", ""), 1152, 606, 320, 18, true, "#5eead4");
    ctx.textAlign = "left";
  }

  // Shown by the preview image when a link is invalid or expired.
  function drawNotice(ctx, title, detail) {
    background(ctx);
    header(ctx);
    fit(ctx, title, 48, 320, 1104, 52, true, WHITE);
    fit(ctx, detail, 48, 375, 1104, 26, false, DIM);
    fit(ctx, R.SITE.replace("https://", ""), 48, 590, 600, 20, true, "#5eead4");
  }

  return { WIDTH, HEIGHT, FONT, draw, drawNotice };
});
