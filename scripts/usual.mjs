/**
 * Makes the table in src/usual.ts from Turku's pollen counts of 1974–2013
 * (doi 10.5281/zenodo.53963, CC BY 4.0), which stay out of this repository:
 *
 *   node scripts/usual.mjs <a folder with Turku_1974.csv … Turku_2013.csv>
 *
 * The files were typed by hand over 40 years, so each rule below is there for a
 * year that needs it. What none of them covers is an error, never a guess.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The first letters of each plant's column, whose name and place change from year to year */
export const COLUMNS = { pine: "pin", spruce: "pic", birch: "bet", alder: "aln", hazel: "cor", grass: "poa", mugwort: "art" };
/** A year with less than this in all tells nothing about when the plant flowers */
const LEAST_SUM = 100;
/** With fewer years there's no telling what's usual */
const LEAST_YEARS = 20;
/** 2001 has rows of -1 */
const NOT_MEASURED = new Set(["", ":", ".", "/", "-1"]);

const DAY = 86_400_000;
const lengthOf = (year) => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY;

/** The day of the year that a row's date says: "1.1.74", "01.01", "1.1." or "101", month and day */
function dayOf(text, year) {
  const [, d, m] = /^(\d{1,2})\.(\d{1,2})\.?(?:\d{2}|\d{4})?$/.exec(text) ?? [];
  const [, mm, dd] = /^(\d{1,2})(\d{2})$/.exec(text) ?? [];
  const [month, day] = [Number(m ?? mm), Number(d ?? dd)];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? (at.getTime() - Date.UTC(year, 0, 1)) / DAY + 1 : undefined;
}

function count(text, where) {
  // A bracket marks a value that somebody doubted
  const t = text.trim().replace(/^\((.*)\)$/, "$1");
  if (NOT_MEASURED.has(t)) return undefined;
  const n = Number(t.replace(",", "."));
  if (Number.isNaN(n) || n < 0) throw new Error(`${where}: "${text}" isn't a count`);
  return n;
}

/** A year's counts: for each plant a list by the day of the year, undefined where nothing was measured. */
export function readYear(text, year) {
  const [head = "", ...lines] = text.split(/\r?\n/);
  const names = head.split(";").map((n) => n.trim().toLowerCase());
  // The date is the first column, or the second after a running number
  const dates = names[1] === "" ? 1 : 0;
  // 2009 has another table to the right of this one: the first of a name counts
  const columns = Object.entries(COLUMNS).map(([plant, start]) => [plant, names.findIndex((n) => n.startsWith(start))]);
  const days = lengthOf(year);
  const counts = Object.fromEntries(columns.map(([plant]) => [plant, Array(days + 1).fill(undefined)]));
  let last = 0;
  lines.forEach((line, i) => {
    // After the year, 1997 to 1999 go on with another 1 January, and 2004 with the start of another table
    if (last === days) return;
    const cells = line.split(";");
    const said = dayOf((cells[dates] ?? "").trim(), year);
    if (said === undefined) {
      // A note, or an empty line. A row with counts must have its day
      if (columns.some(([, c]) => /\d/.test(cells[c] ?? ""))) throw new Error(`${year}, line ${i + 2}: no date`);
      return;
    }
    // A row for every day in every year, so its place is the day. 1991 has 4 October a second time where the 7th belongs
    const day = ++last;
    if (said > day) throw new Error(`${year}, line ${i + 2}: a day before it is missing`);
    // 2012 starts with a row of the columns' numbers
    if (day === 1 && columns.every(([, c]) => c < 0 || cells[c] === String(c - dates))) return;
    for (const [plant, c] of columns) counts[plant][day] = count(cells[c] ?? "", `${year}, line ${i + 2}`);
  });
  return counts;
}

/** The days on which 5 % of the year's sum had come, most came, and 95 % had come: in days of a year without 29 February. */
export function seasonOf(counts, year) {
  const leap = lengthOf(year) === 366;
  const sum = counts.reduce((all, n) => all + (n ?? 0), 0);
  if (sum < LEAST_SUM) return undefined;
  let soFar = 0;
  const season = {};
  let most = 0;
  counts.forEach((n = 0, day) => {
    const d = leap && day >= 60 ? day - 1 : day;
    soFar += n;
    if (soFar >= sum * 0.05) season.start ??= d;
    if (n > most) [most, season.top] = [n, d];
    // Fractions don't add up to the same in another order
    if (soFar >= sum * 0.95 - 1e-9) season.end ??= d;
  });
  return season;
}

/** The day that a part of the years was before, between two of them where it falls there. */
export function percentile(days, part) {
  const sorted = [...days].sort((a, b) => a - b);
  const at = (sorted.length - 1) * part;
  const low = Math.floor(at);
  return sorted[low] + ((sorted[low + 1] ?? sorted[low]) - sorted[low]) * (at - low);
}
/** Halfway between two days it's the even one, so that halves don't all go the same way */
const whole = (day) => (day % 1 === 0.5 ? 2 * Math.round(day / 2) : Math.round(day));
/** "05-29" */
const dateOf = (day) => new Date(Date.UTC(2027, 0, whole(day))).toISOString().slice(5, 10);

/** For each plant [early, median, late] of each day, or nothing when there are too few years. */
export function usual(years) {
  const plants = Object.keys(COLUMNS).map((plant) => {
    const seasons = Object.entries(years).flatMap(([year, counts]) => seasonOf(counts[plant], Number(year)) ?? []);
    const of = (what) => [0.1, 0.5, 0.9].map((part) => dateOf(percentile(seasons.map((s) => s[what]), part)));
    return [plant, seasons.length < LEAST_YEARS ? { years: seasons.length } : { years: seasons.length, start: of("start"), top: of("top"), end: of("end") }];
  });
  return Object.fromEntries(plants);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const folder = process.argv[2];
  if (!folder) throw new Error("Give the folder with the files");
  const files = readdirSync(folder).flatMap((f) => /^Turku_(\d{4})\.csv$/.exec(f)?.[1] ?? []);
  if (files.length !== 40) throw new Error(`40 files are needed, and there are ${files.length}`);
  const years = Object.fromEntries(files.map((y) => [y, readYear(readFileSync(join(folder, `Turku_${y}.csv`), "utf8"), Number(y))]));
  const table = usual(years);
  for (const [plant, row] of Object.entries(table)) console.log(`  ${plant}: ${JSON.stringify(row).replaceAll('":', '": ').replaceAll(/"(years|start|top|end)"/g, "$1").replaceAll(",", ", ")},`);
  // Whether it changed
  for (const [from, to] of [[1974, 1993], [1994, 2013]]) {
    const some = Object.entries(years).filter(([y]) => Number(y) >= from && Number(y) <= to);
    const tops = (plant) => dateOf(percentile(some.flatMap(([y, c]) => seasonOf(c[plant], Number(y))?.top ?? []), 0.5));
    console.log(`// ${from}–${to}, highest day: pine ${tops("pine")}, spruce ${tops("spruce")}, birch ${tops("birch")}`);
  }
}
