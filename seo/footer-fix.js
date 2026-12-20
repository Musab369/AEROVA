// Run from project root: node seo/footer-fix.js
// Removes the leading word "AEROVA" from the footer Privacy Policy / Terms & Conditions link text.
const fs = require("fs");
const f = "index.html";
let t = fs.readFileSync(f, "utf8");
const re = /(>\s*)AEROVA\s+(Privacy Policy|Terms\s*(?:&amp;|&)\s*Conditions)/g;
const n = (t.match(re) || []).length;
if (!n) { console.log("No matching links found (already fixed?)"); process.exit(0); }
fs.writeFileSync(f + ".pre-footer.bak", fs.readFileSync(f));
fs.writeFileSync(f, t.replace(re, "$1$2"));
console.log("Updated " + n + " link(s).");
