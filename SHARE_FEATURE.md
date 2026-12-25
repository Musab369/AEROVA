# Share Weather & AQI Report

## 1. Files created
- `js/report-core.js`: report payload, validation, encoding, stale rules
- `js/report-card.js`: 1200×630 card drawing (browser and server)
- `js/share.js`: share dialog and actions
- `css/share.css`: button, dialog and report page styles
- `api/share.js`: server-rendered report page with Open Graph and Twitter tags
- `api/report-image.js`: PNG preview image
- `assets/fonts/`: Inter Regular and Bold, with licence
- `tests/report.test.js`
- `SHARE_FEATURE.md`

## 2. Files modified
- `index.html`: button, dialog, script and stylesheet tags
- `js/script.js`: read-only report source, per-city data tagging, weather observation time
- `vercel.json`: rewrites and function settings
- `server.js`: local routes for `/share` and `/share-image`
- `package.json`, `package-lock.json`: new dependency
- `.gitignore`: fixed the `node_modeules/` typo (files already committed stay tracked)

## 3. Dependencies
`@napi-rs/canvas` (server-side PNG rendering). Used instead of `@vercel/og` so one drawing routine serves both the download and the preview.

## 4. Endpoints
- `GET /share?data=…` → `/api/share` (200, 400 invalid, 410 expired)
- `GET /share-image?data=…` → `/api/report-image` (PNG; a notice image for bad or expired links)

## 5. Vercel configuration
Two rewrites; `maxDuration` for both functions; `includeFiles: assets/fonts/**` for the image function.

## 6. Environment variables
None new. The existing `OPENWEATHER_API_KEY` is still needed for the dashboard.

## 7. Local testing
    npm install
    node --test tests/*.js
    node server.js        # http://localhost:3000, needs .env.local

## 8. Deployment
Run from your AEROVA folder, with the patch file copied into it:

    git checkout -b share-report
    git apply aerova-share-report.patch
    npm install
    node --test tests/*.js
    git add .gitignore SHARE_FEATURE.md index.html server.js vercel.json package.json package-lock.json js css/share.css api assets/fonts tests/report.test.js
    git commit -m "Add weather and AQI report sharing"
    git push -u origin share-report

Open the Vercel preview for the branch and share a report. If it works, go live:

    git checkout main
    git merge share-report
    git push origin main

The project then has 11 serverless functions (Vercel's Hobby plan allows 12).

## Behaviour
- Pollutants: India shows the CPCB station's sub-indices; elsewhere µg/m³ (CO in mg/m³). The Indian dashboard cards can show model concentrations instead, so those figures differ by design.
- Demo/sample values are never shared. A failed source shows "Unavailable".
- Weather older than 1 hour or AQI older than 3 hours is flagged, as is any last-successful reading.
- The report page warns after 1 hour. Links expire after 7 days.

## 9. Limitations
- **Links can be forged.** Values travel in the URL, so someone can edit them and produce an AEROVA-branded report with false numbers. The page says values are unverified; the preview image does not. Preventing this needs the server to fetch and sign (or store) the report itself.
- Not tested against the live weather/AQI APIs (mocked responses only), on Vercel, on physical Android/iOS devices, or with real social crawlers.
- The bundled Inter font does not cover scripts such as Devanagari, Arabic or Chinese.
- AQI category bands are repeated in `js/report-core.js`; change both places if they change.
- CPCB timestamps without a time zone are read in the viewer's browser time zone (existing dashboard behaviour).
- Social platforms cache previews.
