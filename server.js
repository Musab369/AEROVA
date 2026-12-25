/**
 * AEROVA – Local Development Server
 * Serves static files and proxies /api/* routes to the Vercel serverless functions.
 * 
 * Usage:  node server.js
 * Then open http://localhost:3000
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

// ── Load .env.local ──
const envPath = path.join(__dirname, ".env.local");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

// ── Load serverless function handlers ──
const apiRoutes = {
  "/share": require("./api/share"),
  "/share-image": require("./api/report-image"),
  "/api/weather": require("./api/weather"),
  "/api/airquality": require("./api/airquality"),
  "/api/global-airquality": require("./api/global-airquality"),
  "/api/history/location": require("./api/history/location"),
  "/api/history/temperature": require("./api/history/temperature"),
  "/api/history/air-quality": require("./api/history/air-quality"),
  "/api/history/hourly-air-quality": require("./api/history/hourly-air-quality"),
  "/api/history/records": require("./api/history/records"),
  "/api/history/seasons": require("./api/history/seasons")
};

// ── MIME types for static files ──
const MIME = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".xml": "application/xml",
  ".txt": "text/plain",
};

const PORT = process.env.PORT || 3000;

http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = parsed.pathname;

  // ── API routes ──
  const apiHandler = apiRoutes[pathname];
  if (apiHandler) {
    if (pathname.startsWith("/api/")) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    req.query = Object.fromEntries(parsed.searchParams.entries());
    try {
      await apiHandler(req, res);
    } catch (err) {
      console.error("API handler error (" + pathname + "):", err);
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Internal server error" }));
    }
    return;
  }

  // ── Static files (supports extensionless clean URLs) ──
  let filePath = pathname === "/" ? "/index.html" : pathname;
  let fullPath = path.resolve(__dirname, "." + filePath);

  // Security: prevent directory traversal and block hidden files (.env.local, .git, .vercel)
  const segments = filePath.split("/").filter(Boolean);
  if (
    (!fullPath.startsWith(__dirname + path.sep) && fullPath !== __dirname) ||
    segments.some((s) => s.startsWith("."))
  ) {
    res.statusCode = 403;
    res.end("Forbidden");
    return;
  }

  if (!path.extname(fullPath) && !fs.existsSync(fullPath) && fs.existsSync(fullPath + ".html")) {
    fullPath = fullPath + ".html";
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("Not found: " + pathname);
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.setHeader("Content-Type", MIME[ext] || "application/octet-stream");
    res.end(data);
  });
}).listen(PORT, () => {
  console.log("");
  console.log("  ✅ AEROVA dev server running at: http://localhost:" + PORT);
  console.log("");
  if (!process.env.OPENWEATHER_API_KEY) {
    console.log("  ⚠️  OPENWEATHER_API_KEY is not set in .env.local");
    console.log("     Weather data will NOT load. Get a free key at:");
    console.log("     https://home.openweathermap.org/api_keys");
    console.log("");
  }
});
