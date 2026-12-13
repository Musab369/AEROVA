"use strict";

// Season rules. To support another region, add an entry here.
const SCHEMES = {
  india: [
    { key: "winter", label: "Winter", months: [12, 1, 2] },
    { key: "summer", label: "Summer", months: [3, 4, 5] },
    { key: "monsoon", label: "Monsoon", months: [6, 7, 8, 9] },
    { key: "post_monsoon", label: "Post-monsoon", months: [10, 11] }
  ]
};
const DEFAULT_SCHEME = "india"; // used for every location until more are added

/**
 * date is "YYYY-MM-DD", already local to the location.
 * A season that crosses New Year is named after the year it ends in.
 */
function seasonOf(date, scheme = SCHEMES[DEFAULT_SCHEME]) {
  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  const season = scheme.find((s) => s.months.includes(month));
  const wraps = season.months[0] > season.months.at(-1);
  return { ...season, year: wraps && month >= season.months[0] ? year + 1 : year };
}

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Number of calendar days in a season of a given season year. */
function seasonLength(season, year) {
  const first = season.months[0];
  const wraps = first > season.months.at(-1);
  return season.months.reduce((total, m) => total + daysInMonth(wraps && m >= first ? year - 1 : year, m), 0);
}

module.exports = { SCHEMES, DEFAULT_SCHEME, seasonOf, seasonLength, daysInMonth };
