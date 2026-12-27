/** Pine and spruce: the readers of what's measured, counted and calculated, and what `pollen_conifers` makes of them. */
import { describe, expect, test } from "vitest";
import { whole } from "../src/answers.ts";
import { daysOf, MONITORS, readArchive, readPage } from "../src/data/monitors.ts";
import { readModel, readTemperatures } from "../src/data/openmeteo.ts";
import { readCounts, STATIONS } from "../src/data/sweden.ts";
import { isSeason, peaks } from "../src/warmth.ts";
import { nearest } from "../src/places.ts";
import { addDays, dateOf, type Day, eachDay } from "../src/when.ts";
import { AHEAD, EBAS, everywhere, FakeHosts, FILE, fileOf, finnish, HELSINKI, HOMEPAGE, KUOPIO, PALLAS, PAST, PICEA, SWEDEN, THREDDS } from "./emulator/hosts.ts";
import { program } from "./support/setup.ts";

const NOW = "2027-06-02T10:00:00+03:00";
const AT = Date.parse(NOW);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HOME = { place: "Helsinki" };
/** Jyväskylä's railway station */
const STATION = { latitude: 62.24, longitude: 25.75 };
/** Grains of pine by the day in Finland, 0 on the others */
const by = (days: Record<Day, number | undefined>) => (at: number) => (dateOf(at) in days ? days[dateOf(at)] : 0);
const line = (text: string, start: string) => text.split("\n").find((l) => l.startsWith(start));

describe("a monitor's day", () => {
  const hours = (from: string, values: number[]) => values.map((value, i) => ({ at: Date.parse(from) + i * HOUR, value }));
  test("is a day in Finland, in winter and in summer, also when it has 23 or 25 hours", () => {
    const all = (from: string, n: number) => daysOf(hours(from, Array(n).fill(1)), Date.parse("2028-01-01T00:00:00Z")).map((d) => [d.day, d.hours]);
    expect(all("2027-05-31T21:30:00Z", 24)).toEqual([["2027-06-01", 24]]);
    expect(all("2026-12-31T22:30:00Z", 24)).toEqual([["2027-01-01", 24]]);
    expect(all("2027-03-27T22:30:00Z", 23)).toEqual([["2027-03-28", 23]]);
    expect(all("2027-10-30T21:30:00Z", 25)).toEqual([["2027-10-31", 25]]);
  });
  test("counts from 12 measured hours on, and an hour without a value isn't one", () => {
    const day = (values: number[]) => daysOf(hours("2027-05-31T21:30:00Z", values), AT);
    expect(day(Array(12).fill(6))).toEqual([{ day: "2027-06-01", mean: 6, hours: 12 }]);
    expect(day(Array(11).fill(6))).toEqual([]);
    expect(day([...Array(12).fill(6), Number.NaN, -999])).toEqual([{ day: "2027-06-01", mean: 6, hours: 12 }]);
    expect(day([...Array(11).fill(6), ...Array(13).fill(Number.NaN)])).toEqual([]);
  });
  test("rows of half an hour aren't hours", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ at: Date.parse("2027-05-31T21:00:00Z") + (i * HOUR) / 2, value: 5 }));
    expect(daysOf(rows(22), AT)).toEqual([]);
    expect(daysOf(rows(24), AT)).toEqual([{ day: "2027-06-01", mean: 5, hours: 12 }]);
  });
  test("an hour that's there twice is one, and with its value", () => {
    const [first, ...rest] = hours("2027-05-31T21:30:00Z", Array(12).fill(6));
    expect(daysOf([first!, { ...first!, value: Number.NaN }, ...rest], AT)).toEqual([{ day: "2027-06-01", mean: 6, hours: 12 }]);
    expect(daysOf([first!, first!, ...rest.slice(1)], AT)).toEqual([]);
  });
  test("come in their order, whatever the hours' was", () => {
    const all = [...hours("2027-05-31T21:30:00Z", Array(12).fill(1)), ...hours("2027-05-29T21:30:00Z", Array(12).fill(2)), ...hours("2027-05-30T21:30:00Z", Array(12).fill(3))];
    expect(daysOf(all, AT).map((d) => d.day)).toEqual(["2027-05-30", "2027-05-31", "2027-06-01"]);
  });
  test("a time to come, or none, is another form", () => {
    expect(() => daysOf([{ at: AT + 2 * HOUR, value: 1 }], AT)).toThrow("a time that can't be");
    expect(() => daysOf([{ at: Number.NaN, value: 1 }], AT)).toThrow("a time that can't be");
    expect(daysOf([{ at: AT + HOUR / 2, value: 1 }], AT)).toEqual([]);
  });
});

describe("the monitors' page and archive", () => {
  const hosts = () => {
    const h = new FakeHosts(() => AT);
    h.pine[HELSINKI] = by({ "2027-05-30": 40, "2027-05-31": 50, "2027-06-01": 60.5 });
    return h;
  };
  test("only the pine family is read of the page, from the figure that has it", () => {
    const days = readPage(hosts().plotPage(HELSINKI), AT);
    expect(days.slice(-4)).toEqual([{ day: "2027-05-30", mean: 40, hours: 24 }, { day: "2027-05-31", mean: 50, hours: 24 }, { day: "2027-06-01", mean: 60.5, hours: 24 }]
      .toSpliced(0, 0, { day: "2027-05-29", mean: 0, hours: 24 }));
    expect(Math.max(...days.map((d) => d.mean))).toBe(60.5);
  });
  test("a page without it, one that broke off, or one in another form is an error", () => {
    const page = hosts().plotPage(HELSINKI);
    const wrong = [page.replace("pinaceae", "salix"), page.slice(0, page.indexOf("pinaceae") + 2_000), page.replaceAll('"f8"', '"f4"'), page.replaceAll('.000000000","', '","').replaceAll("T", " "), page.replace("var fig = ", "").replace("var fig = ", "").replace("var fig = ", "")];
    for (const p of wrong) expect(() => readPage(p, AT)).toThrow();
    // One hour less than values
    const at = page.indexOf('"x":[', page.indexOf("pinaceae")) + 5;
    expect(() => readPage(page.slice(0, at) + page.slice(page.indexOf(",", at) + 1), AT)).toThrow("another form");
  });
  test("reads a large page in a moment", () => {
    const start = performance.now();
    expect(() => readPage(`${"var fig = {".repeat(100_000)}"Pollen pinaceae [1/m3]"`, AT)).toThrow();
    expect(() => readPage(`var fig = {"${'\\"'.repeat(200_000)}"Pollen pinaceae [1/m3]"`, AT)).toThrow();
    expect(performance.now() - start).toBeLessThan(1_000);
  });
  const ascii = (times: string, values: string, n = 24) => `Dataset {\n    Float64 time[time = ${n}];\n} x.nc;\n-----\ntime[${n}]\n${times}\n\nv_pollen_pinaceae_amean[${n}]\n${values}\n\n`;
  const DAYS = Array.from({ length: 24 }, (_, i) => (Date.parse("2027-05-31T21:30:00Z") + i * HOUR - Date.UTC(1900, 0, 1)) / DAY);
  test("the archive's days since 1900 are the page's hours", () => {
    expect(readArchive(ascii(DAYS.join(", "), DAYS.map((_, i) => (i < 4 ? "NaN" : 7)).join(", ")), AT)).toEqual([{ day: "2027-06-01", mean: 7, hours: 20 }]);
    // Rounded to a minute: 45467.729166666664 is half past
    expect(readArchive(ascii(DAYS.map((d) => d - 1e-7).join(", "), DAYS.map(() => 7).join(", ")), AT)).toEqual([{ day: "2027-06-01", mean: 7, hours: 24 }]);
  });
  test("an array that's shorter than it says, or missing, is an error", () => {
    const values = DAYS.map(() => 7).join(", ");
    for (const text of [ascii(DAYS.slice(1).join(", "), values), ascii(DAYS.join(", "), values.slice(3)), ascii(DAYS.join(", "), values).replace("v_pollen_pinaceae_amean", "v_pollen_pinus_amean"), "Error { code = 404; }", ascii(DAYS.join(", "), values).replace(/pinaceae_amean\[24\]\n7, /, "pinaceae_amean[23]\n")]) expect(() => readArchive(text, AT)).toThrow("another form");
    // A word isn't a count
    expect(readArchive(ascii(DAYS.join(", "), DAYS.map((_, i) => (i ? "7" : "x")).join(", ")), AT)[0]!.hours).toBe(23);
  });
});

describe("the readers of the others", () => {
  test("Sweden: the newest day with a count, and how many have none since; null and a technical error are no count, 0 is one", () => {
    const item = (day: Day, dailyCount: number | null, technicalError = false) => ({ regionId: "r", pollenId: "p", date: `${day}T00:00:00`, dailyCount, technicalError });
    const read = (...items: unknown[]) => readCounts(JSON.stringify({ items }), "r", "p");
    expect(read(item("2027-05-28", 5), item("2027-05-30", 0), item("2027-05-29", 9), item("2027-05-31", null), item("2027-06-01", 70, true))).toEqual({ newest: { day: "2027-05-30", count: 0 }, failed: 2 });
    // Those before it don't matter any more
    expect(read(item("2027-05-28", null), item("2027-05-30", 0), item("2027-05-29", null), item("2027-05-31", null))).toEqual({ newest: { day: "2027-05-30", count: 0 }, failed: 1 });
    expect(read(item("2027-05-28", null), item("2027-05-29", 9, true))).toEqual({ failed: 2 });
    expect(read()).toEqual({ failed: 0 });
    for (const wrong of [{ ...item("2027-05-28", 5), regionId: "other" }, { ...item("2027-05-28", 5), pollenId: "other" }, item("2027-02-30", 5), item("2027-05-28", -1), { date: "2027-05-28" }]) expect(() => read(wrong)).toThrow();
    expect(() => readCounts('{"detail":"x"}', "r", "p")).toThrow();
  });
  test("Open-Meteo: another number of values than of hours or days, or an error of its own, is an error", () => {
    const hourly = (more: object) => JSON.stringify({ hourly: { time: ["2027-06-02T00:00"], ...Object.fromEntries(["alder", "birch", "grass", "mugwort", "ragweed"].map((p) => [`${p}_pollen`, [1]])), ...more } });
    expect(readModel(hourly({}))).toMatchObject({ days: ["2027-06-02"], means: { birch: [null] } });
    for (const wrong of [hourly({ birch_pollen: [1, 2] }), hourly({ birch_pollen: undefined }), hourly({ time: [] }), hourly({ time: ["today"] }), '{"error":true}']) expect(() => readModel(wrong)).toThrow();
    const daily = (time: string[], values: unknown[]) => JSON.stringify({ daily: { time, temperature_2m_mean: values } });
    expect(readTemperatures(daily(["2027-06-02"], [null]))).toEqual([["2027-06-02", null]]);
    for (const wrong of [daily(["2027-06-02"], []), daily([], []), daily(["today"], [1]), daily(["2027-06-02", "today"], [1, 1]), daily(["2027-06-02"], ["1"])]) expect(() => readTemperatures(wrong)).toThrow();
  });
});

describe("the spring's warmth", () => {
  const YEAR = "2027";
  const temperatures = (to: Day, mean: number) => eachDay({ from: "2027-03-01", to }).map((day): [Day, number | null] => [day, mean]);
  test("adds up what each day's mean is over 5 °C from 1 March on, and a cold day takes nothing away", () => {
    // 10 a day: 140 on the 14th day, 220 on the 22nd
    expect(peaks(temperatures("2027-03-25", 15), [], YEAR)).toEqual({ spruce: { on: "2027-03-14" }, pine: { on: "2027-03-22" } });
    const cold = temperatures("2027-03-25", 15).map(([day], i): [Day, number] => [day, i === 3 ? -20 : 15]);
    expect(peaks(cold, [], YEAR)).toEqual({ spruce: { on: "2027-03-15" }, pine: { on: "2027-03-23" } });
    // Before March doesn't count
    expect(peaks([["2027-02-28", 200], ...temperatures("2027-03-25", 15)], [], YEAR)!.pine).toEqual({ on: "2027-03-22" });
  });
  test("goes on into the forecast, and says after which day it comes when it isn't reached", () => {
    const past = temperatures("2027-03-10", 15);
    const ahead = eachDay({ from: "2027-03-09", to: "2027-03-17" }).map((day): [Day, number] => [day, 15]);
    expect(peaks(past, ahead, YEAR)).toEqual({ spruce: { on: "2027-03-14" }, pine: { after: "2027-03-17" } });
    // What was measured counts more than what was forecast
    expect(peaks(past, ahead.map(([day]) => [day, day < "2027-03-11" ? 200 : 15]), YEAR)).toEqual({ spruce: { on: "2027-03-14" }, pine: { after: "2027-03-17" } });
    // The archive's last day can be empty for a while
    expect(peaks(past.map(([day, n], i) => [day, i === 9 ? null : n]), ahead, YEAR)).toEqual({ spruce: { on: "2027-03-14" }, pine: { after: "2027-03-17" } });
  });
  test("a day that isn't known leaves none", () => {
    expect(peaks(temperatures("2027-03-25", 15).map(([day, n], i) => [day, i === 3 ? null : n]), [], YEAR)).toBeUndefined();
    expect(peaks(temperatures("2027-03-25", 15).toSpliced(3, 1), [], YEAR)).toBeUndefined();
    expect(peaks(temperatures("2027-03-10", 15), [["2027-03-12", 15]], YEAR)).toBeUndefined();
    expect(peaks(temperatures("2027-03-10", 15), [["2027-03-11", null], ["2027-03-12", 15]], YEAR)).toBeUndefined();
  });
  test("is told from 1 April to 15 July", () => {
    expect(["2027-03-31", "2027-04-01", "2027-07-15", "2027-07-16", "2026-12-25"].map(isSeason)).toEqual([false, true, true, false, false]);
  });
});

describe("pollen_conifers", () => {
  test("says for a place what's measured, said, counted, calculated and usual, each apart and with its day", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = by({ "2027-05-30": 12, "2027-05-31": 85, "2027-06-01": 310 });
    hosts.bulletin.words.push("Männyn siitepölyä on mallissa ilmassa.", "Rikkakasveista ei sanota mitään.");
    hosts.counts["Stockholm spruce"] = [];
    // 5 a day: 140 on 28 March, 220 on 13 April
    hosts.warmth = () => 10;
    expect(await answers.conifers(HOME)).toBe(`Pine: in the air. Spruce: no fresh measurement in Finland.
Measured in Kumpula, Helsinki (4 km), pine family, grains/m³ a day: 30 May 12, 31 May 85, 1 June 310.
30 or more is a clear sign of pine.
Norkko, 2 June, only its paragraphs about conifers: “Männyn siitepölyä on mallissa ilmassa.”
Counted in Stockholm, Sweden (395 km, across the sea), grains/m³ a day. Pine: 640 on 29 May. Spruce: no counts published in the last 14 days.
Estimate from temperatures in Helsinki: pine's peak was near 13 April, spruce's was near 28 March, usually within 5 days. It says nothing about how much.
Usual in Turku in 1974–2013: pine from 29 May to 23 June, highest about 5 June; spruce from 18 May to 17 June, highest about 25 May. Some years 10 days earlier or later, and later further north.
Their pollen can be seen as yellow dust, but gives symptoms only to a few, says Norkko.
Sources: FMI/EBAS (CC BY 4.0); Naturhistoriska riksmuseet (CC BY-SA 4.0); Turun yliopiston siitepölytiedotus (Norkko, https://norkko.fi/); Open-Meteo (CC BY 4.0); Turun yliopisto, doi 10.5281/zenodo.53963 (CC BY 4.0).`);
    expect(hosts.asked.sort()).toEqual(["ahead", "file", `monitor ${HELSINKI}`, "past", "sweden", "sweden"]);
  });
  test("without a place, says all three monitors, those that say the same together, and asks for no temperatures", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = () => 9;
    const text = await answers.conifers({});
    expect(text).toContain("Pine: little or none seen in Helsinki and Pallas, Lapland; perhaps a little in Kuopio. Spruce: no fresh measurement in Finland.\nMeasured in Kumpula, Helsinki, pine family,");
    expect(text).toContain("\nWith a place there's more: Sweden's counts and an estimate.\n");
    expect(text).not.toMatch(/Counted|Estimate from|no station/);
    expect(hosts.asked.sort()).toEqual(["file", `monitor ${KUOPIO}`, `monitor ${HELSINKI}`, `monitor ${PALLAS}`].sort());
  });

  describe("the first line", () => {
    const first = async (days: Record<Day, number | undefined>, asked: Parameters<Awaited<ReturnType<typeof program>>["answers"]["conifers"]>[0] = HOME, now = NOW) => {
      const { answers, hosts } = await program(now);
      hosts.pine = { [HELSINKI]: by(days), [KUOPIO]: by(days), [PALLAS]: by(days) };
      return (await answers.conifers(asked)).split("\n")[0]!.replace(" Spruce: no fresh measurement in Finland.", "");
    };
    test.each([
      [9, "little or none seen"],
      [9.6, "perhaps a little"],
      [10, "perhaps a little"],
      [29, "perhaps a little"],
      [29.6, "in the air"],
      [30, "in the air"],
    ])("%d grains the day before: %s", async (n, said) => {
      expect(await first({ "2027-06-01": n })).toBe(`Pine: ${said}.`);
    });
    test("one calm day doesn't hide a clear one just before it", async () => {
      expect(await first({ "2027-05-31": 200, "2027-06-01": 2 })).toBe("Pine: in the air on 31 May, less since.");
      expect(await first({ "2027-05-30": 200, "2027-05-31": 40, "2027-06-01": 2 })).toBe("Pine: in the air on 31 May, less since.");
      expect(await first({ "2027-05-29": 200, "2027-06-01": 2 })).toBe("Pine: little or none seen.");
      expect(await first({ "2027-05-30": 15, "2027-06-01": 2 })).toBe("Pine: perhaps a little on 30 May, less since.");
      // The day that had it, also when nothing was measured since
      expect(await first({ "2027-05-30": 25, "2027-05-31": 0, "2027-06-01": undefined, "2027-06-02": undefined })).toBe("Pine: perhaps a little on 30 May, less since.");
      expect(await first({ "2027-05-30": 25, "2027-05-31": 12, "2027-06-01": undefined, "2027-06-02": undefined })).toBe("Pine: perhaps a little on 31 May.");
    });
    test("a clear day just before a calm morning is told with its day", async () => {
      expect(await first({ "2027-06-01": 85, "2027-06-02": 2 }, HOME, "2027-06-02T18:00:00+03:00")).toBe("Pine: in the air on 1 June, less since.");
    });
    test("a measurement from before yesterday is told with its day, and after three days it isn't known", async () => {
      const none = { "2027-06-01": undefined, "2027-06-02": undefined };
      expect(await first({ ...none, "2027-05-31": 85 })).toBe("Pine: in the air on 31 May.");
      expect(await first({ ...none, "2027-05-31": 2 })).toBe("Pine: little or none seen on 31 May.");
      expect(await first({ ...none, "2027-05-31": undefined, "2027-05-30": 85 })).toBe("Pine: in the air on 30 May.");
      expect(await first({ ...none, "2027-05-31": undefined, "2027-05-30": undefined, "2027-05-29": 85 })).toBe("Pine: not known today.");
      expect(await first({ ...none, "2027-05-31": undefined, "2027-05-30": undefined, "2027-05-29": 0 })).toBe("Pine: not known today.");
    });
    test("a monitor within 50 km isn't", async () => {
      // As far as whole kilometres go
      const at = (km: number) => {
        for (let longitude = 25; longitude < 27; longitude += 0.001) if (nearest(MONITORS, { latitude: 60.2, longitude }).km === km) return { latitude: 60.2, longitude };
        throw new Error("nowhere");
      };
      expect(await first({ "2027-06-01": 85 }, at(50))).toBe("Pine: in the air.");
      expect(await first({ "2027-06-01": 85 }, at(51))).toBe("Pine: in the air in Helsinki, 51 km away.");
    });
    test("a monitor that's far away is named with its distance", async () => {
      expect(await first({ "2027-06-01": 85 }, { place: "Oulu" })).toBe("Pine: in the air in Kuopio, 272 km away.");
      expect(await first({ "2027-05-31": 85, "2027-06-01": undefined, "2027-06-02": undefined }, { place: "Oulu" })).toBe("Pine: in the air in Kuopio, 272 km away on 31 May.");
      expect(await first({ "2027-06-01": 85 }, { place: "Kuopio" })).toBe("Pine: in the air.");
    });
    test("today counts from its 12th measured hour on", async () => {
      expect(await first({ "2027-06-02": 85 }, HOME, "2027-06-02T11:30:00+03:00")).toBe("Pine: little or none seen.");
      expect(await first({ "2027-06-02": 85 }, HOME, "2027-06-02T12:30:00+03:00")).toBe("Pine: in the air.");
    });
  });

  test("the days that are listed begin with the one that the first line tells", async () => {
    const { answers, hosts } = await program("2027-06-02T18:00:00+03:00");
    hosts.pine[HELSINKI] = by({ "2027-05-30": 300, "2027-05-31": 5, "2027-06-01": 5, "2027-06-02": 5 });
    const text = await answers.conifers(HOME);
    expect(text).toMatch(/^Pine: in the air on 30 May, less since\./);
    expect(line(text, "Measured")).toContain("a day: 30 May 300, 31 May 5, 1 June 5, 2 June 5 (18 hours).");
  });
  test("a low number is never none, and that's said with it; a high one needs no such word", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = (at) => (dateOf(at) === "2027-06-01" ? 0.2 : 0);
    const text = await answers.conifers(HOME);
    expect(line(text, "Measured")).toContain("30 May 0, 31 May 0, 1 June under 1.");
    expect(text).toContain("\n30 or more is a clear sign of pine. A low number isn't “none”: the monitors miss some.\n");
  });
  test("a day in the middle that isn't known is told as that, and one with some hours with their number", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = (at) => (dateOf(at) === "2027-05-31" ? undefined : dateOf(at) === "2027-06-01" && new Date(at).getUTCHours() < 6 ? Number.NaN : 40);
    expect(line(await answers.conifers(HOME), "Measured")).toContain("30 May 40, 31 May not known, 1 June 40 (18 hours).");
  });
  test("one missing hour is said, also on the day of 25 hours", async () => {
    const { answers, hosts } = await program("2027-11-02T10:00:00+02:00");
    // 30 October has 24 hours and lacks one, 31 October has all of its 25, and 1 November lacks one
    hosts.pine[HELSINKI] = (at) => (["2027-10-30T09", "2027-11-01T09"].includes(new Date(at).toISOString().slice(0, 13)) ? Number.NaN : 1);
    expect(line(await answers.conifers(HOME), "Measured")).toContain("30 October 1 (23 hours), 31 October 1, 1 November 1 (23 hours).");
  });
  test("over a change of the clocks, a day of 23 hours is whole", async () => {
    const { answers, hosts } = await program("2027-03-30T10:00:00+03:00");
    hosts.pine[HELSINKI] = () => 1;
    expect(line(await answers.conifers(HOME), "Measured")).toContain("27 March 1, 28 March 1, 29 March 1.");
  });
  test("three days ago is the oldest that's told as measured", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = (at) => (dateOf(at) > "2027-05-30" ? undefined : 85);
    const text = await answers.conifers(HOME);
    expect(text).toContain("Pine: in the air on 30 May.");
    expect(line(text, "Measured")).toContain("28 May 85, 29 May 85, 30 May 85.");
  });
  test("when a monitor stopped days ago, says when, and that it's nothing about today", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.pine[HELSINKI] = (at) => (dateOf(at) > "2027-05-29" ? undefined : 85);
    const text = await answers.conifers(HOME);
    expect(text).toContain("Pine: not known today.");
    expect(text).toContain("\nThe monitor in Kumpula, Helsinki (4 km) last measured on 29 May, 4 days old: 85 grains/m³ of the pine family. That says nothing about today.\n");
    expect(text).not.toContain("clear sign");
    hosts.pine[KUOPIO] = () => Number.NaN;
    expect(await answers.conifers({ place: "Kuopio" })).toContain("The monitor in Vehmasmäki, Kuopio (18 km) has measured no whole day of pine in the last four weeks.");
  });
  test("what it says of today changes at midnight, also for what's kept", async () => {
    const { answers, hosts, clock } = await program("2027-06-02T23:30:00+03:00");
    hosts.pine[HELSINKI] = (at) => (dateOf(at) > "2027-05-30" ? undefined : 85);
    expect(await answers.conifers(HOME)).toContain("Pine: in the air on 30 May.");
    clock.at = Date.parse("2027-06-03T00:30:00+03:00");
    expect(await answers.conifers(HOME)).toContain("Pine: not known today.");
    expect(hosts.asked.filter((a) => a === `monitor ${HELSINKI}`)).toHaveLength(1);
  });

  describe("Norkko's words", () => {
    const words = async (now: string[], forecast: string[] = ["Muuta."], day = "2027-06-02") => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { day, words: now, forecast });
      const text = await answers.conifers(HOME);
      return { first: text.split("\n")[0]!, said: line(text, "Norkko") ?? line(text, "No Finnish")! };
    };
    test("are told whole, each paragraph that speaks of them", async () => {
      for (const p of ["Havupuiden siitepölyä on esimerkissä paljon.", "Keltainen pöly on kuusen.", "Kuusien aika.", "Kuusten aika."]) {
        const { first, said } = await words(["Koivu kukkii.", p]);
        expect(said).toBe(`Norkko, 2 June, only its paragraphs about conifers: “${p}”`);
        expect(first).toContain("Spruce: no fresh measurement in Finland, but see Norkko's words.");
      }
      const { first, said } = await words(["Mänty kukkii mallissa."], ["Männyt jatkavat.", "Muuta."]);
      expect(said).toBe("Norkko, 2 June, only its paragraphs about conifers: “Mänty kukkii mallissa.” Forecast for 3–5 June: “Männyt jatkavat.”");
      expect(first).toMatch(/Spruce: no fresh measurement in Finland\.$/);
      expect((await words(["Mänty.", "Koivu.", "Kuusen."], ["Männyt.", "Koivu.", "Havupuut."])).said).toBe("Norkko, 2 June, only its paragraphs about conifers: “Mänty. Kuusen.” Forecast for 3–5 June: “Männyt. Havupuut.”");
      expect((await words(["Muuta."], ["Männyt."])).said).toBe("Norkko, 2 June, only its paragraphs about conifers: Forecast for 3–5 June: “Männyt.”");
    });
    test("are found by every form of the words, also within a longer one, and a “six” is rather shown than a spruce hidden", async () => {
      for (const p of ["Kuusi kukkii mallissa.", "Kuusta ja mäntyä on esimerkissä.", "METSÄKUUSI kukkii.", "Kuusia kukkii.", "Männiköt pölyävät.", "Mäntyjen aika.", "Tiedote ilmestyy kuusi päivää viikossa."]) expect((await words([p])).said, p).toBe(`Norkko, 2 June, only its paragraphs about conifers: “${p}”`);
    });
    test("without one of them, only that is said, and not that there's none or that nothing is said", async () => {
      for (const p of ["Koivu.", "Kuusitoista asemaa ja kuusikymmentä mallia.", "Kuusisataa.", "Tallens och granens pollen är påhittat."]) expect((await words([p])).said, p).toBe("No Finnish word for pine or spruce was found in the text of Norkko's bulletin of 2 June. It often has none.");
    });
    test("a level that the legend has for them one day is told first, for a place and for all, and no other plant's", async () => {
      const legend = async (now: Record<string, string>, asked: object = HOME, plant = "Mänty") => {
        const { answers, hosts } = await program(NOW);
        const text = fileOf({ ...hosts.bulletin, now, next: everywhere("KK") }, `Tunnukset: Koivu K, ${plant} M`);
        hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text, "latin1") } : undefined);
        return answers.conifers(asked);
      };
      expect((await legend(everywhere("KK, MMM"))).split("\n").slice(1, 5)).toEqual(["Norkko's levels, only those of conifers:", "Helsinki on 2 June: “Mänty” high. Forecast for 3–5 June: no level given.", "“No level given” isn't “no pollen”.", "Low: some allergic people may get symptoms. Moderate: many may. High: most do."]);
      const all = await legend({ ...everywhere("KK"), Oulu: "M" }, {}, "Metsäkuusi");
      expect(all).toContain("\nNorkko's levels, only those of conifers:\nLevels on 2 June. Forecast for 3–5 June, after them:\n- Turku, Helsinki, Imatra, Kuopio, Vaasa, Rovaniemi, Utsjoki: no level given. Forecast: no level given.\n- Oulu: “Metsäkuusi” low. Forecast: no level given.\n“No level given” isn't “no pollen”.\n");
      expect(await legend({ ...everywhere("KK"), Oulu: "M" })).toContain("\nHelsinki on 2 June: no level given. That isn't “no pollen”.\n");
      for (const text of [await legend(everywhere("KK, M"), HOME, "Kataja"), await legend(everywhere("KK"))]) expect(text).not.toContain("levels");
      // A text that couldn't be read hides no level
      const { answers, hosts } = await program(NOW);
      const text = fileOf({ ...hosts.bulletin, now: everywhere("M") }, "Tunnukset: Mänty M");
      hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text.slice(0, text.indexOf("(TEKSTIT)")), "latin1") } : h.host === HOMEPAGE ? { status: 404 } : undefined);
      const only = await answers.conifers(HOME);
      expect(only).toContain("“Mänty” low.");
      expect(line(only, "Sources")).toContain("siitepölytiedotus");
    });
    test("that are old say so, and aren't pointed to from the first line", async () => {
      const { first, said } = await words(["Kuusen siitepölyä."], ["Muuta."], "2027-05-28");
      expect(said).toMatch(/^Norkko, 28 May \(5 days old, not today's situation\), only its paragraphs about conifers: “Kuusen/);
      expect(first).toMatch(/Spruce: no fresh measurement in Finland\.$/);
      expect((await words(["Koivu."], ["Muuta."], "2027-05-28")).said).toBe("No Finnish word for pine or spruce was found in the text of Norkko's bulletin of 28 May (5 days old, not today's situation). It often has none.");
      expect((await words(["Kuusen siitepölyä."], ["Muuta."], "2027-05-29")).first).toContain("but see Norkko's words");
    });
    test("that couldn't be read are missing, and not silent", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === FILE || h.host === HOMEPAGE ? { status: 404 } : undefined);
      const text = await answers.conifers(HOME);
      expect(text.split("\n")[0]).toMatch(/Spruce: no fresh measurement in Finland\.$/);
      expect(line(text, "Norkko")).toBe("Norkko's words couldn't be read. Norkko's file answered with an error (404). It's asked again after 10:02. Norkko's homepage answered with an error (404). It's asked again after 10:02.");
      expect(line(text, "Sources")).not.toContain("tiedotus");
      const old = await program(NOW);
      Object.assign(old.hosts.bulletin, { words: ["Muuta."] });
      old.hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(fileOf({ ...hosts.bulletin, day: "2027-05-20" }), "latin1") } : h.host === HOMEPAGE ? { status: 404 } : undefined);
      expect(line(await old.answers.conifers(HOME), "No Finnish")).toBe("No Finnish word for pine or spruce was found in the text of Norkko's bulletin of 20 May (13 days old, not today's situation). It often has none. There may be a newer one. Norkko's homepage answered with an error (404). It's asked again after 10:02.");
    });
    test("aren't cut in this answer without that being said", async () => {
      const { said } = await words([`Mänty ${"ä".repeat(3_000)}`], [`Kuusen ${"ö".repeat(3_000)}`]);
      expect(said).toMatch(/“Mänty ä+…” Forecast[^“]+“Kuusen ö+…”/);
      const { answers, hosts } = await program(NOW);
      hosts.bulletin.words = [`Mänty ${"ä".repeat(3_000)}`];
      expect(await answers.conifers({})).toMatch(/^NOT ALL: Norkko's text is too long for this answer, and is cut at “…”\. The whole is at https:\/\/norkko\.fi\/\.\nPine: /);
    });
  });

  describe("Sweden's counts", () => {
    const sweden = async (change: (hosts: FakeHosts) => void, asked = HOME) => {
      const at = await program(NOW);
      change(at.hosts);
      return line(await at.answers.conifers(asked), "Counted")!;
    };
    test("a failed day, no day and no answer are three things, and none of them is 0", async () => {
      expect(await sweden((h) => (h.counts["Stockholm spruce"] = [{ day: "2027-05-30", count: null }, { day: "2027-05-29", count: 5, failed: true }]))).toMatch(/Pine: 640 on 29 May\. Spruce: not known, the station failed on 2 days\.$/);
      expect(await sweden((h) => (h.counts["Stockholm spruce"] = h.counts["Stockholm pine"] = []))).toMatch(/Pine and spruce: no counts published in the last 14 days\.$/);
      expect(await sweden((h) => (h.instead = (heard) => (heard.host === SWEDEN && heard.path.includes("2a313a323338") ? { status: 422 } : undefined)))).toMatch(/Pine: 640 on 29 May\. Spruce: not known\. Sweden's pollen service answered with an error \(422\)\. It's asked again after 10:02\.$/);
      expect(await sweden((h) => (h.instead = (heard) => (heard.host === SWEDEN ? "hang up" : undefined)))).toMatch(/Pine and spruce: not known\. Sweden's pollen service didn't answer\. It's asked again after 10:02\.$/);
    });
    test("days since the newest count that failed are told, so that a 0 isn't taken for today's", async () => {
      const failed = (...days: number[]) => days.map((n) => ({ day: `2027-05-${n}`, count: null }));
      const said = await sweden((h) => Object.assign(h.counts, { "Stockholm pine": [{ day: "2027-05-20", count: 0 }, ...failed(21, 22, 23, 24, 25, 26, 27, 28)], "Stockholm spruce": [...failed(19), { day: "2027-05-20", count: 4 }, ...failed(21)] }));
      expect(said).toMatch(/Pine: 0 on 20 May, and since then the station failed on 8 days\. Spruce: 4 on 20 May, and since then the station failed on 1 day\.$/);
    });
    test("two weeks are asked for, up to today, of the nearest station", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.counts["Umeå pine"] = [{ day: "2027-05-19", count: 2 }, { day: "2027-05-18", count: 1 }];
      expect(line(await answers.conifers({ place: "Vaasa" }), "Counted")).toContain("Counted in Umeå, Sweden (103 km, across the sea), grains/m³ a day. Pine: 2 on 19 May. Spruce: 3 on 29 May.");
      const asked = new URL(hosts.heard.find((h) => h.host === SWEDEN)!.path, "https://a.example").searchParams;
      expect([asked.get("start_date"), asked.get("end_date")]).toEqual(["2027-05-19", "2027-06-02"]);
    });
    test("each station has its own counts, and up to 400 km counts", async () => {
      const { answers, hosts } = await program(NOW);
      for (const [i, station] of ["Stockholm", "Umeå", "Piteå", "Kiruna"].entries()) hosts.counts[`${station} pine`] = [{ day: "2027-05-30", count: 100 + i }];
      for (const [place, said] of [["Turku", "Stockholm, Sweden (264 km, across the sea), grains/m³ a day. Pine: 100 "], ["Vaasa", "Umeå, Sweden (103 km, across the sea), grains/m³ a day. Pine: 101 "], ["Oulu", "Piteå, Sweden (189 km, across the sea), grains/m³ a day. Pine: 102 "], ["Utsjoki", "Kiruna, Sweden (353 km, across the border), grains/m³ a day. Pine: 103 "]] as const) expect(line(await answers.conifers({ place }), "Counted")).toContain(said);
      const at = (km: number) => {
        for (let longitude = 24; longitude < 27; longitude += 0.002) if (nearest(STATIONS, { latitude: 60, longitude }).km === km) return { latitude: 60, longitude };
        throw new Error("nowhere");
      };
      expect(await answers.conifers(at(400))).toContain("Counted in Stockholm, Sweden (400 km");
      expect(await answers.conifers(at(401))).toContain("no station within 400 km");
    });
    test("further than 400 km there's none", async () => {
      const { answers, hosts } = await program(NOW);
      const text = await answers.conifers({ place: "Imatra" });
      expect(text).toContain("\nSweden's counts: no station within 400 km.\n");
      expect(text).not.toContain("riksmuseet");
      expect(hosts.asked).not.toContain("sweden");
      expect(await sweden(() => undefined, { place: "Utsjoki" })).toContain("Kiruna, Sweden (353 km, across the border)");
    });
    test("what's kept stays with its own day, and says that there may be newer ones", async () => {
      const { answers, hosts, clock } = await program(NOW);
      hosts.counts["Stockholm spruce"] = [];
      await answers.conifers(HOME);
      clock.at += DAY;
      hosts.instead = (h) => (h.host === SWEDEN ? "hang up" : undefined);
      expect(line(await answers.conifers(HOME), "Counted")).toMatch(/Pine: 640 on 29 May\. Newer ones couldn't be read\. Sweden's pollen service didn't answer\. .+ Spruce: not known\. Sweden's pollen service didn't answer\./);
    });
  });

  test("only the sources that answered are named", async () => {
    const sources = async (away: (h: { host: string; path: string }) => boolean, asked: { place?: string } = HOME) => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (away(h) ? "hang up" : undefined);
      return line(await answers.conifers(asked), "Sources")!;
    };
    expect(await sources((h) => h.path.includes("2a313a323338"))).toContain("Naturhistoriska");
    for (const host of [PAST, AHEAD]) expect(await sources((h) => h.host === host)).not.toContain("Open-Meteo");
    const { answers, hosts } = await program(NOW);
    hosts.pine[PALLAS] = () => undefined;
    expect(line(await answers.conifers({}), "Sources")).toContain("FMI/EBAS");
  });

  describe("the estimate", () => {
    const estimate = async (change: (hosts: FakeHosts) => void, asked: { place?: string; latitude?: number; longitude?: number } = HOME, now = NOW) => {
      const at = await program(now);
      change(at.hosts);
      return line(await at.answers.conifers(asked), "Estimate");
    };
    /** Warm from this day on: 10 over the least a day */
    const from = (start: Day) => (hosts: FakeHosts) => void (hosts.warmth = (day) => (day < start ? 0 : 15));
    test("is before, ahead or after the forecast", async () => {
      expect(await estimate(from("2027-05-17"))).toBe("Estimate from temperatures in Helsinki: pine's peak is near 7 June, spruce's was near 30 May, usually within 5 days. It says nothing about how much.");
      expect(await estimate(from("2027-05-20"))).toContain("pine's peak comes after 8 June, spruce's is near 2 June,");
    });
    test("isn't there when a day's temperature is missing, or one of the two answers", async () => {
      expect(await estimate((h) => (h.warmth = (day) => (day === "2027-04-10" ? null : 8)))).toBe("Estimate from temperatures in Helsinki: none, because some day's temperature is missing.");
      for (const [host, name] of [[PAST, "Open-Meteo's weather archive"], [AHEAD, "Open-Meteo's weather forecast"]] as const) expect(await estimate((h) => (h.instead = (heard) => (heard.host === host ? "hang up" : undefined)))).toBe(`Estimate from temperatures in Helsinki: none. ${name} didn't answer. It's asked again after 10:02.`);
      expect(await estimate((h) => (h.instead = (heard) => (/open-meteo/.test(heard.host) ? "hang up" : undefined)))).toBe("Estimate from temperatures in Helsinki: none. Open-Meteo's weather archive didn't answer. It's asked again after 10:02. Open-Meteo's weather forecast didn't answer. It's asked again after 10:02.");
    });
    test("is for places south of 66°, and from April to the middle of July", async () => {
      const at = { longitude: 25 };
      expect(await estimate(() => undefined, { ...at, latitude: 65.9 })).toContain("at the place you asked about: pine's peak");
      expect(await estimate(() => undefined, { ...at, latitude: 66 })).toBe("Estimate from temperatures: none this far north, where it was weeks wrong.");
      expect(await estimate(() => undefined, { ...at, latitude: 66 }, "2027-03-31T10:00:00+03:00")).toBeUndefined();
      expect(await estimate(() => undefined, HOME, "2027-03-31T23:30:00+03:00")).toBeUndefined();
      expect(await estimate(() => undefined, HOME, "2027-04-01T00:30:00+03:00")).toBeDefined();
      expect(await estimate(() => undefined, HOME, "2027-07-16T00:30:00+03:00")).toBeUndefined();
    });
    test("isn't refused for the wrong reason when its season begins while a source is slow", async () => {
      const { answers, hosts, clock } = await program("2027-03-31T23:59:50+03:00");
      hosts.instead = (h) => (h.host === FILE ? ((clock.at += 20_000), undefined) : undefined);
      expect(await answers.conifers(HOME)).not.toContain("Estimate");
      const far = await program("2027-07-15T23:59:50+03:00");
      far.hosts.instead = (h) => (h.host === FILE ? ((far.clock.at += 20_000), undefined) : undefined);
      expect(await far.answers.conifers({ place: "Utsjoki" })).toContain("none this far north");
    });
    test("from temperatures that are days old says when they were read", async () => {
      const { answers, hosts, clock } = await program("2027-05-20T10:00:00+03:00");
      hosts.warmth = (day) => (day < "2027-05-10" ? 0 : 13);
      await answers.conifers(HOME);
      clock.at += 13 * DAY;
      hosts.instead = () => "hang up";
      const why = (what: string) => ` Read on 20 May at 10:00. Open-Meteo's weather ${what} didn't answer. It's asked again after 10:02.`;
      expect(line(await answers.conifers(HOME), "Estimate")).toBe(`Estimate from temperatures in Helsinki: pine's peak comes after 26 May, spruce's comes after 26 May, usually within 5 days. It says nothing about how much.${why("archive")}${why("forecast")}`);
    });
    test("asks for the days since 1 March up to yesterday, only roughly where", async () => {
      const { answers, hosts, database } = await program(NOW);
      await answers.conifers(STATION);
      const asked = (host: string) => Object.fromEntries(new URL(hosts.heard.find((h) => h.host === host)!.path, "https://a.example").searchParams);
      expect(asked(PAST)).toMatchObject({ latitude: "62.2", longitude: "25.8", start_date: "2027-03-01", end_date: "2027-06-01" });
      expect(asked(AHEAD)).toMatchObject({ latitude: "62.2", longitude: "25.8", forecast_days: "7" });
      expect(JSON.stringify([hosts.heard, database.all("SELECT * FROM kept")])).not.toMatch(/62\.24|25\.75/);
    });
    test("has no hole when the two answers are of two days", async () => {
      const { answers, hosts, clock } = await program("2027-06-01T14:00:00+03:00");
      hosts.warmth = () => 8;
      hosts.instead = (h) => (h.host === AHEAD && clock.at < Date.parse("2027-06-02T00:00:00+03:00") ? "hang up" : undefined);
      expect(line(await answers.conifers(HOME), "Estimate")).toContain("didn't answer");
      clock.at = Date.parse("2027-06-02T00:30:00+03:00");
      expect(line(await answers.conifers(HOME), "Estimate")).toContain("pine's peak was near");
      expect(hosts.asked.filter((a) => a === "past")).toHaveLength(1);
    });
  });

  describe("when the monitors' page can't be read", () => {
    const REASON = "The page with FMI's monitors didn't answer. It's asked again after 10:02.";
    test("the archive is, with its own days", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === EBAS ? "hang up" : undefined);
      hosts.behind = 1;
      const text = await answers.conifers(HOME);
      expect(text).toContain("Pine: in the air on 31 May.");
      expect(line(text, "Measured")).toBe(`Measured in Kumpula, Helsinki (4 km), pine family, grains/m³ a day: 29 May 85, 30 May 85, 31 May 85. Newer days couldn't be read. ${REASON}`);
      expect(hosts.asked.filter((a) => a.includes(HELSINKI))).toEqual([`monitor ${HELSINKI}`, `length ${HELSINKI}`, `archive ${HELSINKI}`]);
      // Two weeks of hours, the last ones
      const { length } = hosts.heard.flatMap((h) => /\[(\d+):1:(\d+)\]/.exec(decodeURIComponent(h.path))?.slice(1) ?? []).reduce((a, b) => ({ length: Number(b) - a.length }), { length: 0 });
      expect(length).toBeGreaterThan(330);
    });
    test("each monitor has its own archive, which is asked again after 3 hours, and told with both reasons when it's old", async () => {
      const { answers, hosts, clock } = await program(NOW);
      hosts.instead = (h) => (h.host === EBAS ? "hang up" : undefined);
      hosts.behind = 1;
      Object.assign(hosts.pine, { [HELSINKI]: () => 85, [KUOPIO]: () => 12, [PALLAS]: () => 3 });
      const text = await answers.conifers({});
      expect(text).toContain("Kumpula, Helsinki, pine family, grains/m³ a day: 29 May 85,");
      expect(text).toContain("Vehmasmäki, Kuopio, pine family, grains/m³ a day: 29 May 12,");
      expect(text).toContain("Sammaltunturi, Pallas, a fell at 565 m, pine family, grains/m³ a day: 29 May 3,");
      const asked = hosts.heard.length;
      clock.at += 3 * HOUR - 1;
      await answers.conifers({});
      expect(hosts.asked.slice(asked).filter((a) => /length|archive/.test(a))).toEqual([]);
      clock.at += 1;
      hosts.instead = (h) => (h.host === EBAS || h.host === THREDDS ? "hang up" : undefined);
      expect(await answers.conifers(HOME)).toMatch(/31 May 85\. Newer days couldn't be read\. The page with FMI's monitors didn't answer\. It's asked again after \d\d:\d\d\. The archive of FMI's monitors didn't answer\. It's asked again after 13:02\./);
    });
    test("an archive that's behind says nothing about today", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === EBAS ? "hang up" : undefined);
      const text = await answers.conifers(HOME);
      expect(text).toContain("Pine: not known today.");
      expect(text).toContain(`last measured on 27 May, 6 days old: 85 grains/m³ of the pine family. That says nothing about today. Newer days couldn't be read. ${REASON}`);
    });
    test("a page without the pine family goes to the archive too, and hides no other monitor", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.behind = 1;
      hosts.instead = (h) => (h.path.endsWith(HELSINKI) ? { body: "<!DOCTYPE html><title>EBAS</title>" } : undefined);
      const text = await answers.conifers({});
      expect(text).toContain("Newer days couldn't be read. The page with FMI's monitors answered in a form that this server doesn't know.");
      expect(hosts.asked).toContain(`archive ${HELSINKI}`);
      expect(hosts.asked).toContain(`monitor ${KUOPIO}`);
      expect(hosts.asked).not.toContain(`archive ${KUOPIO}`);
    });
    test("a page that has its other figures, and not that one, is told as what it is", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.path.endsWith(HELSINKI) ? { body: hosts.plotPage(HELSINKI).replaceAll("Pollen ", "Other ") } : undefined);
      expect(await answers.conifers(HOME)).toContain("Newer days couldn't be read. The page with FMI's monitors came without what was asked for this time. It's asked again after 10:02.");
      expect(hosts.asked).toContain(`archive ${HELSINKI}`);
    });
    test("an error of one monitor's page, also a 500, hides no other one, now or in the next minutes", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.path.endsWith(PALLAS) ? { status: 500 } : undefined);
      expect(await answers.conifers({ place: "Utsjoki" })).toContain("The page with FMI's monitors answered with an error (500).");
      expect(await answers.conifers(HOME)).toContain("Pine: in the air.");
      expect(hosts.asked.filter((a) => a === `monitor ${PALLAS}`)).toHaveLength(1);
      await answers.conifers({ place: "Utsjoki" });
      expect(hosts.asked.filter((a) => a === `monitor ${PALLAS}`)).toHaveLength(1);
    });
    test("what the page said before is told when it goes further than the archive", async () => {
      const { answers, hosts, clock } = await program(NOW);
      await answers.conifers(HOME);
      clock.at += DAY;
      hosts.instead = (h) => (h.host === EBAS ? "hang up" : undefined);
      expect(await answers.conifers(HOME)).toContain(`31 May 85, 1 June 85. Newer days couldn't be read. ${REASON}`);
      hosts.behind = 0;
      clock.at += 4 * HOUR;
      expect(await answers.conifers(HOME)).toContain("2 June 85, 3 June 85 (14 hours). Newer days couldn't be read.");
    });
    test("with neither, says so, and not that there's none", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === EBAS || h.host === THREDDS ? "hang up" : undefined);
      const text = await answers.conifers(HOME);
      expect(text).toContain("Pine: not known today.");
      expect(text).toContain(`\nThe monitor in Kumpula, Helsinki (4 km) couldn't be read. ${REASON} The archive of FMI's monitors didn't answer. It's asked again after 10:02.\n`);
    });
    test("an archive that's shorter when it's asked the second time is a failure, not a shorter answer", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => {
        if (h.host === EBAS) return "hang up";
        if (h.path.includes(".ascii")) hosts.pine[HELSINKI] = (at) => (at > AT - 8 * DAY ? undefined : 85);
        return undefined;
      };
      expect(await answers.conifers(HOME)).toContain("couldn't be read. The page with FMI's monitors didn't answer. It's asked again after 10:02. The archive of FMI's monitors answered with an error (400).");
      const other = await program(NOW);
      other.hosts.instead = (h) => (h.host === EBAS ? "hang up" : h.path.includes(".dds") ? { body: "Dataset { time = 0]; }" } : undefined);
      expect(await other.answers.conifers(HOME)).toContain("The archive of FMI's monitors answered in a form that this server doesn't know.");
    });
  });

  test("everything can fail at once, and the answer still says what's usual, and no 0 and no none", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.instead = () => "hang up";
    for (const asked of [HOME, {}]) {
      const text = await answers.conifers(asked);
      expect(text).toMatch(/^Pine: not known today/);
      expect(text).toContain("Usual in Turku in 1974–2013: pine from 29 May");
      expect(text).not.toContain("clear sign");
      expect(line(text, "Sources")).toBe("Sources: Turun yliopisto, doi 10.5281/zenodo.53963 (CC BY 4.0).");
      expect(text.slice(0, text.indexOf("Sources"))).not.toMatch(/no pollen|none seen|\b0\b/);
    }
  });
  test("the longest texts with every other source away: not too long, and each line is still there", async () => {
    const { answers, hosts } = await program(NOW);
    Object.assign(hosts.bulletin, { words: [`Mänty ${"ä".repeat(3_000)}`], forecast: [`Kuusen ${"ö".repeat(3_000)}`] });
    hosts.instead = (h) => (h.host === FILE ? undefined : "hang up");
    const text = await answers.conifers(HOME);
    expect(text.length).toBeLessThanOrEqual(6_000);
    expect(text).toMatch(/^NOT ALL: Norkko's text is too long .+\nPine: not known today\. .+\nThe monitor in .+\nNorkko, 2 June, only its paragraphs about conifers: “Mänty.+”\nCounted in .+\nEstimate .+\nUsual .+\nTheir .+\nSources: .+\.$/);
  });
  test("the line with the sources is never cut, also when it's the longest", () => {
    const sources = `Sources: ${"x".repeat(600)}.`;
    const said = whole(...Array.from({ length: 12 }, () => "y".repeat(550)), sources).split("\n");
    expect(said).toHaveLength(14);
    expect(said.at(-1)).toBe(sources);
    expect(said.join("\n").length).toBeLessThanOrEqual(6_000);
  });
  test("the monitors' column for spruce is never in an answer, whatever it holds", async () => {
    const { answers, hosts } = await program(NOW);
    for (const fails of [false, true]) {
      hosts.instead = (h) => (fails && h.host === EBAS ? "hang up" : undefined);
      for (const asked of [HOME, {}]) expect(await answers.conifers(asked)).not.toContain(String(PICEA));
    }
    expect(hosts.heard.some((h) => h.path.includes("picea"))).toBe(false);
  });
  test("over New Year, each day has its year", async () => {
    const { answers, hosts } = await program("2027-01-01T10:00:00+02:00");
    hosts.bulletin.day = addDays("2027-01-01", -3);
    const text = await answers.conifers(HOME);
    expect(line(text, "Measured")).toContain("29 December 2026 85, 30 December 2026 85, 31 December 2026 85.");
    expect(text).toContain("in the text of Norkko's bulletin of 29 December 2026.");
    expect(finnish(hosts.bulletin.day)).toBe("29.12.2026");
  });
});
