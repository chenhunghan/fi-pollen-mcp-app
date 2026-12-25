/** Turku's table: the script that makes it, with small invented files that have what the real ones have, and what the tool says of it. */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { percentile, readYear, seasonOf, usual } from "../scripts/usual.mjs";
import { type Plant, USUAL } from "../src/usual.ts";
import { program, temporaryFolder } from "./support/setup.ts";

const DAY = 86_400_000;
/** The year's rows, each date and its cells as `row` writes them */
function year(y: number, head: string, row: (d: number, m: number, n: number) => string): string[] {
  const lines = [head];
  for (let at = Date.UTC(y, 0, 1), n = 1; new Date(at).getUTCFullYear() === y; at += DAY, n++) lines.push(row(new Date(at).getUTCDate(), new Date(at).getUTCMonth() + 1, n));
  return lines;
}
const two = (n: number) => String(n).padStart(2, "0");
/** Pine's count on a day is its number in the year */
const plain = (y = 1974) => year(y, "pvm;Pinus;Picea", (d, m, n) => `${d}.${m}.;${n};`);
/** 14 May */
const MAY = 134;

describe("reading a year", () => {
  test.each([
    ["day, month and a short year", (d: number, m: number) => `${d}.${m}.74`],
    ["two digits, without a last point", (d: number, m: number) => `${two(d)}.${two(m)}`],
    ["the whole year", (d: number, m: number) => `${d}.${m}.1974`],
    ["without a year", (d: number, m: number) => `${d}.${m}.`],
    ["month and day as one number", (d: number, m: number) => `${m}${two(d)}`],
    ["with a space", (d: number, m: number) => ` ${d}.${m}. `],
  ])("dates come as %s", (_, date) => {
    const { pine } = readYear(year(1974, "pvm;Pinus", (d, m, n) => `${date(d, m)};${2 * n}`).join("\r\n"), 1974);
    expect([pine![1], pine![MAY], pine![365], pine!.length]).toEqual([2, 2 * MAY, 730, 366]);
  });

  test("a column is found by the start of its name, wherever it stands, and the first of a name counts", () => {
    const { pine, birch, grass, spruce } = readYear(year(1974, "\uFEFF;;Betula ; PIN ;pinu;Picea", (d, m, n) => `${n};${d}.${m}.;1;2;3;4`).join("\n"), 1974);
    expect([pine![MAY], birch![MAY], spruce![MAY], grass![MAY]]).toEqual([2, 1, 4, undefined]);
  });

  test("what wasn't measured isn't 0, and a doubted 0 is", () => {
    const lines = plain();
    ["", ":", ".", "/", "-1", " ", "(0)", "0", "(3)", "1,5"].forEach((cell, i) => (lines[MAY + i] = lines[MAY + i]!.replace(/;\d+;$/, `;${cell};`)));
    expect(readYear(lines.join("\n"), 1974).pine!.slice(MAY, MAY + 10)).toEqual([...Array(6).fill(undefined), 0, 0, 3, 1.5]);
  });

  test("a note between the rows is no day, a row of the columns' numbers is one without counts", () => {
    const lines = plain();
    lines[1] = "1.1.;1;2";
    lines.splice(MAY + 1, 0, "the counter was cleaned;;", "");
    const { pine, spruce } = readYear(lines.join("\n"), 1974);
    expect([pine![1], spruce![1], pine![2], pine![MAY], pine![MAY + 1], pine![365]]).toEqual([undefined, undefined, 2, MAY, MAY + 1, 365]);
    // The date is the second column, and the numbers start after it
    const second = year(1974, ";;pinus;picea", (d, m, n) => `${n};${d}.${m}.;${n};${n + 1}`);
    expect(readYear(second.join("\n"), 1974).pine!.slice(1, 3)).toEqual([undefined, 2]);
  });

  test("the same date twice where the next one belongs is the next one, and what follows the year isn't in it", () => {
    const lines = plain();
    lines[MAY + 1] = lines[MAY + 1]!.replace("15.5.", "12.5.");
    lines.push("1.1.;9999;", "another table;x;y");
    const { pine } = readYear(lines.join("\n"), 1974);
    expect([pine![MAY + 1], pine![365], pine![1], pine!.length]).toEqual([MAY + 1, 365, 1, 366]);
  });

  test("a day that's missing, a word for a count, or counts without a date are errors, never a guess", () => {
    const broken = (change: (lines: string[]) => void) => () => {
      const lines = plain();
      change(lines);
      return readYear(lines.join("\n"), 1974);
    };
    expect(broken((l) => l.splice(MAY, 1))).toThrow("1974, line 135: a day before it is missing");
    for (const cell of ["many", "-2"]) expect(broken((l) => (l[MAY] = `14.5.;${cell};`))).toThrow(`1974, line 135: "${cell}" isn't a count`);
    for (const date of ["31.4.", "14.13.", "1.13.", ""]) expect(broken((l) => (l[MAY] = `${date};5;`))).toThrow("1974, line 135: no date");
  });
});

describe("a year's season", () => {
  const counts = (y: number, some: Record<number, number>) => Array.from({ length: (y % 4 ? 365 : 366) + 1 }, (_, i) => some[i]);
  test("is from 5 % of the sum to 95 %, not from the first grain to the last, and the first of the highest days counts", () => {
    expect(seasonOf(counts(1974, { 20: 4, 130: 1, 140: 45, 150: 45, 160: 1, 330: 4 }), 1974)).toEqual({ start: 130, top: 140, end: 150 });
    // For a computer, 95 times 1.3 is a little under 95 % of 130
    expect(seasonOf(counts(1974, { ...Object.fromEntries(Array.from({ length: 95 }, (_, i) => [i + 1, 1.3])), 200: 6.5 }), 1974)!.end).toBe(95);
  });
  test("days of a leap year after February are those of any other", () => {
    expect(seasonOf(counts(1976, { 59: 60, 135: 60 }), 1976)).toEqual({ start: 59, top: 59, end: 134 });
    expect(seasonOf(counts(1976, { 60: 60, 61: 100 }), 1976)).toEqual({ start: 59, top: 60, end: 60 });
  });
  test("with hardly any pollen it tells nothing", () => {
    expect(seasonOf(counts(1974, { 130: 99 }), 1974)).toBeUndefined();
    expect(seasonOf(counts(1974, { 130: 100 }), 1974)).toEqual({ start: 130, top: 130, end: 130 });
  });
});

test("early, median and late are of all years with enough pollen, and with under 20 of those there are none", () => {
  expect([percentile([4, 1, 2, 3], 0.5), percentile([1, 2, 3], 0.5), percentile([10, 20], 0.1), percentile([5], 0.9)]).toEqual([2.5, 2, 11, 5]);
  const years = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [1975 + 4 * i, readYear(year(1975 + 4 * i, "pvm;pinus;picea", (d, m, day) => `${d}.${m}.;${day === MAY - 1 + i ? 500 : 0};${day === MAY ? 50 : 0}`).join("\n"), 1975 + 4 * i)]));
  const { pine, spruce, birch } = usual(years(20));
  // Of the days 133 to 152: halves go to the even day, 142.5 to 142
  expect(pine).toEqual({ years: 20, start: ["05-15", "05-22", "05-30"], top: ["05-15", "05-22", "05-30"], end: ["05-15", "05-22", "05-30"] });
  expect([spruce, birch]).toEqual([{ years: 0 }, { years: 0 }]);
  expect(usual(years(19))["pine"]).toEqual({ years: 19 });
});

test("the command needs all 40 files, and prints the table as it stands in the program", () => {
  const folder = temporaryFolder();
  const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/usual.mjs", ...args], { encoding: "utf8", env: { PATH: process.env["PATH"] } });
  expect(run().stderr).toContain("Give the folder with the files");
  // Birch comes on 14 May, and from 1994 on two days earlier
  for (let y = 1974; y <= 2013; y++) {
    if (y === 2013) expect(run(folder).stderr).toContain("40 files are needed, and there are 39");
    writeFileSync(join(folder, `Turku_${y}.csv`), year(y, "pvm;betula;pinus;picea", (d, m) => `${d}.${m}.;${m === 5 && d === (y < 1994 ? 14 : 12) ? 500 : 0};${m === 6 && d === 5 ? 500 : 0};${m === 5 && d === 25 ? 500 : 0}`).join("\n"));
  }
  writeFileSync(join(folder, "record.json"), "{}");
  const { stdout } = run(folder);
  expect(stdout).toContain('  birch: {years: 40, start: ["05-12", "05-13", "05-14"], top: ["05-12", "05-13", "05-14"], end: ["05-12", "05-13", "05-14"]},\n');
  expect(stdout).toMatch(/1974–1993, highest day: pine 06-05, spruce 05-25, birch 05-14\n.+1994–2013, highest day: pine 06-05, spruce 05-25, birch 05-12\n/);
});

describe("the tool", () => {
  test("tells all plants, or one, and always where and when it was, and that it isn't now", async () => {
    const { answers, hosts } = await program("2027-05-31T10:00:00+03:00");
    const all = answers.usual(undefined);
    for (const none of [null, ""] as const) expect(answers.usual(none)).toBe(all);
    expect(all.length).toBeLessThan(1_200);
    // What the script prints for the real files
    expect(all.split("\n").slice(1, 7)).toEqual([
      "Alder: from 29 March (5 March–11 April) to 4 May (21 April–26 May), highest 8 April (16 March–24 April).",
      "Birch: from 3 May (18 April–13 May) to 27 May (16 May–11 June), highest 8 May (27 April–21 May).",
      "Spruce: from 18 May (8 May–28 May) to 17 June (1 June–25 July), highest 25 May (12 May–3 June). From 22 years: in the other 18 it hardly flowered.",
      "Pine: from 29 May (18 May–8 June) to 23 June (12 June–5 July), highest 5 June (28 May–15 June).",
      "Grass: from 8 June (2 June–22 June) to 16 August (7 August–5 September), highest 5 July (21 June–24 July).",
      "Mugwort: from 24 July (16 July–29 July) to 24 August (15 August–11 September), highest 5 August (25 July–12 August).",
    ]);
    expect(Object.values(USUAL).map((p) => p.years)).toEqual([39, 40, 22, 40, 40, 40]);
    expect(all).toContain("Hazel: not known.");
    expect(all).toContain("Ragweed: not in these counts.");
    for (const plant of [...Object.keys(USUAL), "hazel", "ragweed"] as Plant[]) {
      const one = answers.usual(plant);
      expect(one.split("\n")).toHaveLength(4);
      expect(one.toLowerCase()).toContain(`\n${plant}: `);
      for (const said of ["Turku from 1974 to 2013, not what is now", "birch's highest day came 9 days earlier in the later half", "doi 10.5281/zenodo.53963 (CC BY 4.0)"]) expect(one).toContain(said);
    }
    expect(hosts.heard).toEqual([]);
  });

  test("the days of a plant are in order", () => {
    for (const { start, top, end } of Object.values(USUAL)) {
      for (const days of [start, top, end]) expect([...days].sort()).toEqual([...days]);
      for (let i = 0; i < 3; i++) expect(start[i]! < top[i]! && top[i]! < end[i]!).toBe(true);
    }
  });
});
