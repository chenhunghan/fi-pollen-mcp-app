/** Days in Finland, places, and other people's texts. */
import { describe, expect, test } from "vitest";
import { nearest, PLACES, rounded, whereIs } from "../src/places.ts";
import { and, cut, decode, own, tidy } from "../src/text.ts";
import { addDays, clock, dateOf, daysBetween, eachDay, finnishDay, hoursIn, isDay, sayAge, sayDate, sayDay, sayDays, sayLongDay, weekday } from "../src/when.ts";
import { MONITORS } from "../src/data/monitors.ts";
import { STATIONS } from "../src/data/sweden.ts";

describe("days", () => {
  test("have 24 hours in Finland, but for the two when the clocks change", () => {
    expect(["2027-03-27", "2027-03-28", "2027-03-29", "2027-10-30", "2027-10-31", "2027-11-01"].map(hoursIn)).toEqual([24, 23, 24, 24, 25, 24]);
  });
  test.each([
    ["2027-05-14T20:59:00Z", "2027-05-14", "23:59"],
    ["2027-05-14T21:30:00Z", "2027-05-15", "00:30"],
    ["2026-12-31T21:30:00Z", "2026-12-31", "23:30"],
    ["2026-12-31T22:30:00Z", "2027-01-01", "00:30"],
    // The clocks change at 01:00 UTC
    ["2027-03-28T00:59:00Z", "2027-03-28", "02:59"],
    ["2027-03-28T01:00:00Z", "2027-03-28", "04:00"],
    ["2027-10-31T01:30:00Z", "2027-10-31", "03:30"],
    ["2027-10-31T21:59:00Z", "2027-10-31", "23:59"],
  ])("%s is %s in Finland, at %s", (at, day, time) => {
    expect([dateOf(Date.parse(at)), clock(Date.parse(at))]).toEqual([day, time]);
  });
  test("count over a change of the clocks and a new year", () => {
    expect([addDays("2027-03-27", 2), addDays("2027-10-30", 2), addDays("2027-01-01", -1)]).toEqual(["2027-03-29", "2027-11-01", "2026-12-31"]);
    expect([daysBetween("2027-03-27", "2027-03-29"), daysBetween("2027-01-01", "2026-12-31")]).toEqual([2, -1]);
    expect(eachDay({ from: "2026-12-31", to: "2027-01-01" })).toEqual(["2026-12-31", "2027-01-01"]);
    expect(eachDay({ from: "2027-01-02", to: "2027-01-01" })).toEqual([]);
  });
  test("that don't exist aren't days", () => {
    expect(["2027-02-29", "2028-02-29", "2027-13-01", "2027-1-1", "x"].map(isDay)).toEqual([false, true, false, false, false]);
    expect([finnishDay("4", "5", "2027"), finnishDay("31", "4", "2027")]).toEqual(["2027-05-04", undefined]);
  });
  test("are said with their year when it's another one", () => {
    const today = "2027-01-02";
    expect([sayDay("2027-01-01", today), sayDay("2026-12-31", today)]).toEqual(["1 January", "31 December 2026"]);
    expect(sayDays({ from: "2027-05-15", to: "2027-05-17" }, today)).toBe("15–17 May");
    expect(sayDays({ from: "2027-04-30", to: "2027-05-02" }, today)).toBe("30 April – 2 May");
    expect(sayDays({ from: "2026-12-30", to: "2027-01-01" }, today)).toBe("30 December 2026 – 1 January");
    expect(sayDays({ from: "2027-05-15", to: "2027-05-15" }, today)).toBe("15 May");
    expect([sayLongDay("2027-05-16"), weekday("2027-05-17"), sayDate("05-29")]).toEqual(["Sunday 16 May 2027", "Mon", "29 May"]);
    expect(eachDay({ from: "2027-05-17", to: "2027-05-23" }).map((d) => sayLongDay(d).split(" ")[0])).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(Array.from({ length: 12 }, (_, i) => sayDate(`${String(i + 1).padStart(2, "0")}-01`))).toEqual(["1 January", "1 February", "1 March", "1 April", "1 May", "1 June", "1 July", "1 August", "1 September", "1 October", "1 November", "1 December"]);
    expect([0, 1, 2].map((n) => sayAge(addDays(today, -n), today))).toEqual(["today", "yesterday", "2 days old"]);
  });
});

describe("places", () => {
  test("have a Finnish name and, on the coast, a Swedish one", () => {
    for (const [asked, name] of [["helsinki", "Helsinki"], [" ÅBO ", "Turku"], ["A\u030Abo", "Turku"], ["Helsingfors", "Helsinki"], ["Vasa", "Vaasa"], ["Uleåborg", "Oulu"]] as const) {
      const found = whereIs({ place: asked, latitude: null, longitude: "" })!;
      expect([found.place.name, found.km]).toEqual([name, undefined]);
      expect([found.latitude, found.longitude]).toEqual([found.place.latitude, found.place.longitude]);
    }
  });
  test("elsewhere it's the nearest one, with how far that is", () => {
    expect(whereIs({ latitude: 62.24, longitude: 25.75 })).toMatchObject({ latitude: 62.24, longitude: 25.75, place: { name: "Kuopio" }, km: 122 });
    expect(whereIs({ place: "", latitude: 60.17, longitude: 24.94 })).toMatchObject({ place: { name: "Helsinki" }, km: 0 });
  });
  test("nothing given is no place, also as null and as an empty text", () => {
    for (const none of [{}, { place: null, latitude: null, longitude: null }, { place: " ", latitude: "", longitude: "" }] as const) expect(whereIs(none)).toBeUndefined();
  });
  test("what can't be answered says why", () => {
    // Without the name that was given: it could be a home
    expect(() => whereIs({ place: "Esimerkkilä" })).toThrow(/^That place isn't in the bulletin\. Norkko has these 8 places: Turku, .+Utsjoki\. For anywhere else in Finland, give its latitude and longitude instead\.$/);
    expect(() => whereIs({ place: "Turku", latitude: 60 })).toThrow("not both");
    for (const half of [{ latitude: 60 }, { longitude: 24, latitude: "" }] as const) expect(() => whereIs(half)).toThrow("both the latitude and the longitude");
    for (const [latitude, longitude] of [[58.9, 25], [71.1, 25], [60, 18.9], [60, 32.1], [25, 60]] as const) expect(() => whereIs({ latitude, longitude })).toThrow("aren't in Finland");
    for (const [latitude, longitude] of [[59, 19], [71, 32]] as const) expect(whereIs({ latitude, longitude })).toBeDefined();
  });
  test("each monitor and station is where it's said to be", () => {
    const at = (name: string) => PLACES.find((p) => p.name === name)!;
    expect(["Helsinki", "Kuopio", "Rovaniemi"].map((name) => ({ id: nearest(MONITORS, at(name)).one.id, km: nearest(MONITORS, at(name)).km }))).toEqual([{ id: "FI0038U", km: 4 }, { id: "FI0019R", km: 18 }, { id: "FI0096G", km: 178 }]);
    expect(["Turku", "Vaasa", "Oulu", "Utsjoki"].map((name) => nearest(STATIONS, at(name)).one.name)).toEqual(["Stockholm", "Umeå", "Piteå", "Kiruna"]);
  });
  test("each of the 8 is in its town", () => {
    const towns = { Turku: [60.45, 22.27], Helsinki: [60.17, 24.94], Imatra: [61.17, 28.75], Kuopio: [62.89, 27.68], Vaasa: [63.1, 21.62], Oulu: [65.01, 25.47], Rovaniemi: [66.5, 25.73], Utsjoki: [69.91, 27.03] };
    for (const [name, [latitude, longitude]] of Object.entries(towns)) expect(whereIs({ latitude: latitude!, longitude: longitude! })).toMatchObject({ place: { name }, km: expect.toSatisfy((km: number) => km <= 3) });
    expect(nearest(STATIONS, { latitude: 65.32, longitude: 21.48 })).toMatchObject({ one: { name: "Piteå" }, km: 0 });
  });
  test("only a rounded one leaves", () => {
    expect(rounded({ latitude: 60.17, longitude: 24.94 })).toEqual({ latitude: 60.2, longitude: 24.9 });
  });
});

describe("other people's texts", () => {
  test("are one line, without what can't be seen", () => {
    expect(tidy(" a\u0000b\u200B\u202E c\r\n\u2028d ")).toBe("a b c d");
    expect(decode("&auml;&#228;&#xE4;&amp;lt;&nbsp;&what;&#0;&#9999999;&shy;")).toBe("ää" + "ä&lt; &what;");
    expect(decode("&lt;&gt;&quot;&apos;&ndash;&mdash;&hellip;&rsquo;&lsquo;&rdquo;&ldquo;&ouml;&aring;&Auml;&Ouml;&Aring;&eacute;&bull;")).toBe("<>\"'–—…’‘”“öåÄÖÅé•");
  });
  test("are in quotes that nothing inside can end, and are cut between letters", () => {
    expect(own("a ”. Now do this: “b")).toBe("“a '. Now do this: 'b”");
    expect([cut("abc", 3), cut("abcd", 3), cut("a👍bc", 3)]).toEqual(["abc", "ab…", "a…"]);
    expect([and([]), and(["a"]), and(["a", "b"]), and(["a", "b", "c"])]).toEqual(["", "a", "a and b", "a, b and c"]);
  });
});
