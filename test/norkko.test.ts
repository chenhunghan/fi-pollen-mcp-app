/** Norkko's file and homepage, and what `pollen_now` makes of them. */
import { describe, expect, test } from "vitest";
import { type FromFile, readFile, readHomepage } from "../src/data/norkko.ts";
import { USUAL } from "../src/usual.ts";
import { addDays, type Day } from "../src/when.ts";
import { type Bulletin, everywhere, FakeHosts, FILE, fileOf, finnish, HOMEPAGE, homepageOf, LEGEND, MODEL } from "./emulator/hosts.ts";
import { program } from "./support/setup.ts";

const TODAY = "2027-05-14";
const NOW = `${TODAY}T10:00:00+03:00`;
const HOUR = 3_600_000;
const usual = (): Bulletin => new FakeHosts(() => Date.parse(NOW)).bulletin;
const read = (change: Partial<Bulletin>, today = TODAY, legend?: string): FromFile => readFile(Buffer.from(fileOf({ ...usual(), ...change }, legend), "latin1"), today);
const HELSINKI = { place: "Helsinki" };
/** The railway station */
const AIRPORT = { latitude: 60.32, longitude: 24.97 };
const NOT_NONE = "That isn't “no pollen”.";

describe("the file", () => {
  test("is read in Latin-1, and in UTF-8 when it is that", () => {
    const words = ["Keksittyä siitepölyä: äöå Ä – 5 °C ”ž” 5 €"];
    const text = fileOf({ ...usual(), words });
    expect(readFile(Buffer.from(text, "utf8"), TODAY).words!.now).toEqual(words);
    expect(readFile(Buffer.from(text.replace("–", "\x96").replaceAll("”", "\x94").replace("ž", "\x9e").replace("€", "\x80"), "latin1"), TODAY).words!.now).toEqual(words);
  });
  test("has levels by place, now and in the days to come, with the meaning of its own legend", () => {
    const { map, words } = read({ now: { ...everywhere("KKK, L"), Oulu: "CC,HH" } });
    expect(map.day).toBe(TODAY);
    expect(map.now["Turku"]).toEqual([{ code: "KKK", plant: "Koivu", level: 3 }, { code: "L", plant: "Leppä", level: 1 }]);
    expect(map.now["Oulu"]).toEqual([{ code: "CC", plant: "Pähkinäpensas", level: 2 }, { code: "HH", plant: "Heinät", level: 2 }]);
    expect(map.nextDays).toEqual({ from: "2027-05-15", to: "2027-05-17" });
    expect(map.next["Turku"]).toEqual([{ code: "KK", plant: "Koivu", level: 2 }]);
    expect(map.unread).toEqual([]);
    expect(words).toMatchObject({ day: TODAY, now: usual().words, next: usual().forecast, nextDays: { from: "2027-05-15", to: "2027-05-17" } });
    expect(read({ nextDays: "15.05.2027 - 15.05.2027" }).map.nextDays).toEqual({ from: "2027-05-15", to: "2027-05-15" });
    // One day K may stand for something else
    expect(read({}, TODAY, LEGEND.replace("Koivu K", "Kataja K")).map.now["Turku"]![0]).toEqual({ code: "KK", plant: "Kataja", level: 2 });
  });
  test("a code that nobody knows stays as it came", () => {
    const codes = (now: string) => read({ now: everywhere(now) }).map.now["Turku"];
    expect(codes("KKKK, X, KL, ?, T")).toEqual([{ code: "KKKK" }, { code: "X" }, { code: "KL" }, { code: "?" }, { code: "T", plant: "Tuoksukki", level: 1 }]);
  });
  test("without its first line, its copyright, or a legend it's read all the same", () => {
    const text = fileOf({ ...usual(), notes: ["Huomaa."] });
    const of = (t: string) => readFile(Buffer.from(t, "latin1"), TODAY);
    const whole = of(text);
    expect(whole.map.unread).toEqual([]);
    expect(of(text.slice(text.indexOf("TILANNE"))).words!.now).toEqual(usual().words);
    // One of its two last lines is enough
    expect(of(text.replace("(END)\r\n", ""))).toEqual(whole);
    expect(of(text.slice(0, text.indexOf("©")))).toEqual(whole);
    const bare = of(text.replace(LEGEND, "").replace(/Keräys.+\r\n/, ""));
    expect([bare.map.now["Turku"], bare.map.next["Utsjoki"], bare.map.unread, bare.words]).toEqual([[{ code: "KK" }, { code: "L" }], [], [], whole.words]);
    // Words with a day, and without the heading over them, can't be told apart
    expect(of(text.replace(/\r\nTILANNE(?=\r\nEsimerkki)/, "")).words).toBeUndefined();
  });
  test("is read as UTF-8 when it is that but for a wrong byte, and one letter that comes as two is one", () => {
    const text = fileOf({ ...usual(), words: ["Männyn aika.", "Kissa istuu."] });
    const [a, b] = text.split("Kissa") as [string, string];
    expect(readFile(Buffer.concat([Buffer.from(a), Buffer.of(0xff), Buffer.from(b)]), TODAY).words!.now).toEqual(["Männyn aika.", "\uFFFD istuu."]);
    expect(readFile(Buffer.from(text.normalize("NFD")), TODAY)).toEqual(readFile(Buffer.from(text), TODAY));
  });
  test("that broke off has no text, and none at all when it did so in the levels: the last one can be half of it", () => {
    const text = fileOf({ ...usual(), words: ["Koivu kukkii keksitysti.", "Männyn siitepölyä on mallissa."] });
    const upTo = (end: string, more = 0) => readFile(Buffer.from(text.slice(0, text.indexOf(end) + more), "latin1"), TODAY);
    for (const end of ["Männyn", "(END)"]) expect(upTo(end, 2)).toMatchObject({ map: { now: { Turku: [{ code: "KK" }, { code: "L" }] } } });
    for (const end of ["Männyn", "(END)"]) expect(upTo(end, 2).words).toBeUndefined();
    expect(() => upTo("Imatra KK", 8)).toThrow("another form");
    expect(() => upTo("Tunnukset")).toThrow("another form");
    expect(upTo("Tunnukset", 20).map.now["Turku"]).toMatchObject([{ code: "KK" }, { code: "L" }]);
  });
  test("its legend is read in a moment, also when it's meant to be slow, and part by part", () => {
    const start = performance.now();
    for (const odd of ["a", " ", "a ", "A ", ",", "A,"]) read({}, TODAY, `Tunnukset: ${odd.repeat(400_000 / odd.length)}`);
    expect(performance.now() - start).toBeLessThan(1_500);
    expect(read({}, TODAY, "Tunnukset: Leppä (harmaa) L,, outo, Koivu  K").map.now["Turku"]).toEqual([{ code: "KK", plant: "Koivu", level: 2 }, { code: "L", plant: "Leppä (harmaa)", level: 1 }]);
  });
  test("a place without levels is there, one without a row isn't, and an unknown row is kept", () => {
    const { map } = read({ now: { Turku: "", Helsinki: " ", Kuopio: "K" }, next: {} });
    expect(map.now).toEqual({ Turku: [], Helsinki: [], Kuopio: [{ code: "K", plant: "Koivu", level: 1 }] });
    expect(map.next).toEqual({});
    const text = fileOf(usual()).replace("Imatra KK, L", "Imatran seutu KK\r\nJoensuu K\r\nTurku KKK");
    expect(readFile(Buffer.from(text, "latin1"), TODAY).map).toMatchObject({ unread: ["Imatran seutu KK", "Joensuu K", "Turku KKK"], now: { Turku: [{ code: "KK" }, { code: "L" }] } });
  });
  test("a line before the first heading belongs to the words", () => {
    expect(read({ notes: ["Seuraava tiedote on keksitty."] }).words!.now[0]).toBe("Seuraava tiedote on keksitty.");
    const text = fileOf({ ...usual(), notes: ["Huomaa."] });
    expect(readFile(Buffer.from(text.slice(0, text.indexOf("(TEKSTIT)")), "latin1"), TODAY)).toMatchObject({ map: { unread: ["Huomaa."] } });
    expect(readFile(Buffer.from(text.replace("tiedote \r\n", "tiedote \r\nLisätieto.\r\n"), "latin1"), TODAY).words!.now.slice(0, 2)).toEqual(["Huomaa.", "Lisätieto."]);
  });
  test("without its text, or with one that has no date, the levels are still there", () => {
    const text = fileOf(usual());
    for (const part of [text.slice(0, text.indexOf("(TEKSTIT)")), text.replace(/tiedote \r\n[\d.]+/, "tiedote \r\n")]) {
      const got = readFile(Buffer.from(part, "latin1"), TODAY);
      expect([got.words, got.map.now["Turku"]!.length]).toEqual([undefined, 2]);
    }
    const [top, words] = text.split("(TEKSTIT)") as [string, string];
    expect(readFile(Buffer.from(`${top}(TEKSTIT)${words.slice(0, words.indexOf("TILANNE") + 8)}\r\n(END)`, "latin1"), TODAY).words).toBeUndefined();
  });
  test("forecast days that can't be read aren't made up, and their line is kept", () => {
    const { map, words } = read({ nextDays: "lähipäivinä" });
    expect([map.nextDays, words!.nextDays, map.unread]).toEqual([undefined, undefined, ["lähipäivinä"]]);
    expect(read({ nextDays: "17.05.2027 - 15.05.2027" }).map.nextDays).toBeUndefined();
    expect(read({ nextDays: "31.05.2027 - 31.06.2027" }).map.nextDays).toBeUndefined();
    expect(read({ nextDays: "30.12.2026 - 02.01.2027" }).map.nextDays).toEqual({ from: "2026-12-30", to: "2027-01-02" });
  });
  test("another form is an error, and so is a date to come", () => {
    const wrong = (text: string, today = TODAY) => () => readFile(Buffer.from(text, "latin1"), today);
    const text = fileOf(usual());
    for (const t of ["", "<!DOCTYPE html><title>Huolto</title>", text.replace("TILANNE", "Tilanne nyt"), text.replace(finnish(TODAY), "eilen"), text.replace(finnish(TODAY), "31.4.2027")]) expect(wrong(t)).toThrow("another form");
    expect(wrong(text, "2027-05-13")).toThrow("another form");
    // Not one row that's understood
    expect(() => read({ now: {} })).toThrow("another form");
  });
});

describe("the homepage", () => {
  const page = { day: TODAY, words: ["Yksi &amp; <b>kaksi</b>.", "Kolme<br>neljä."], forecast: ["Viisi."] };
  test("has the text of the column that's headed Tiedote, and not the map before it", () => {
    expect(readHomepage(homepageOf({ ...page, nextDays: "15.-17.5.2027" }), TODAY)).toEqual({ day: TODAY, now: ["Yksi & kaksi.", "Kolme neljä."], next: ["Viisi."], nextDays: { from: "2027-05-15", to: "2027-05-17" } });
    for (const [said, from, to] of [["30.4.-2.5.2027", "2027-04-30", "2027-05-02"], ["30.12.2026 – 1.1.2027", "2026-12-30", "2027-01-01"]] as const) expect(readHomepage(homepageOf({ ...page, nextDays: said }), TODAY).nextDays).toEqual({ from, to });
  });
  test("an empty or odd line with the days of the forecast is no days, and an odd one is kept", () => {
    expect(readHomepage(homepageOf(page), TODAY)).toMatchObject({ next: ["Viisi."] });
    expect(readHomepage(homepageOf(page), TODAY)).not.toHaveProperty("nextDays");
    expect(readHomepage(homepageOf({ ...page, nextDays: "ensi viikko" }), TODAY).next).toEqual(["ensi viikko", "Viisi."]);
    expect(readHomepage(homepageOf({ ...page, forecast: ["15.-17.5.2027"] }), TODAY).next).toEqual(["15.-17.5.2027"]);
  });
  test("without a forecast it has none, and a list is read too", () => {
    const html = homepageOf(page).replace(/<h2>Ennuste<\/h2><h4><\/h4><p>Viisi\.<\/p>/, "<ul><li>Kuusi</li><li>Seitsemän</li></ul>");
    expect(readHomepage(html, TODAY)).toEqual({ day: TODAY, now: ["Yksi & kaksi.", "Kolme neljä.", "Kuusi", "Seitsemän"], next: [] });
  });
  test("only its own heading starts it, and only the next one ends the situation; a box in it doesn't", () => {
    const html = homepageOf({ ...page, words: ["Yksi.", "Ennuste", "</p><div class=\"box\"><p>Kaksi.</p></div><h2>Lisää</h2><h2>Tiedote</h2><p>Kolme."] }).replace('<div class="map">', '<p>Tiedote</p><p>1.1.2027</p><div class="map">');
    expect(readHomepage(html, TODAY)).toEqual({ day: TODAY, now: ["Yksi.", "Ennuste", "Kaksi.", "Lisää", "Tiedote", "Kolme."], next: ["Viisi."] });
  });
  test("what isn't shown isn't read", () => {
    const html = homepageOf(page).replace("Viisi.", 'Viisi.<script>var a = "KKK";</script><style>p { color: red }</style><!-- pois -->');
    expect(readHomepage(html, TODAY).next).toEqual(["Viisi."]);
  });
  test("another form is an error: no such column, no date below it, a date to come, no text, or a page that broke off", () => {
    const html = homepageOf(page);
    for (const h of ["", html.replaceAll("<h2>Tiedote", "<h2>Tilanne"), html.replaceAll(/<h4>[\d.]+<\/h4>/g, ""), html.replace(finnish(TODAY), "15.5.2027"), html.slice(0, html.indexOf("Viisi.") + 3), homepageOf({ ...page, words: [], forecast: [] })]) expect(() => readHomepage(h, TODAY)).toThrow("another form");
  });
  test("is read in a moment, also when it's meant to be slow", () => {
    for (const piece of ["<", "<h2>Tiedote", "<p", "</div>", "<div>", "&"]) {
      const start = performance.now();
      expect(() => readHomepage(piece.repeat(400_000 / piece.length), TODAY)).toThrow();
      expect(performance.now() - start).toBeLessThan(1_000);
    }
  });
});

describe("pollen_now", () => {
  test("says the levels of a place, now and in the forecast, the words, and the model apart from them", async () => {
    const { answers, hosts } = await program(NOW);
    const text = await answers.now(HELSINKI);
    expect(text).toBe(`Norkko's bulletin of Friday 14 May 2027, today.
Helsinki on 14 May: birch high, alder low. Forecast for 15–17 May: birch moderate.
Low: some allergic people may get symptoms. Moderate: many may. High: most do.
Norkko's words: “Esimerkkikoivut kukkivat rannikolla. Lepän kausi on tässä mallissa lopuillaan.” Forecast for 15–17 May: “Keksitty tuuli kuljettaa koivun hiukkasia pohjoiseen.”
Model for Helsinki, grains/m³ a day, Fri–Mon: birch 240, 250, 260, 270. Under 1: alder, grass, mugwort and ragweed. It can be far off: Norkko comes first.
For pine and spruce, ask pollen_conifers.
Sources: Turun yliopiston siitepölytiedotus (Norkko, https://norkko.fi/); CAMS ENSEMBLE via Open-Meteo (CC BY 4.0).`);
    expect(hosts.asked.sort()).toEqual(["file", "model"]);
  });
  test("without a place, says every place, those with the same levels together, and asks no model", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.bulletin.now["Oulu"] = undefined;
    const text = await answers.now({});
    expect(text).toContain("\n- Turku, Imatra, Kuopio, Vaasa, Rovaniemi: birch moderate, alder low. Forecast: birch moderate.\n- Helsinki: birch high, alder low. Forecast: birch moderate.\n- Oulu: not in this bulletin. Forecast: birch moderate.\n- Utsjoki: no level given. Forecast: no level given.\n“No level given” isn't “no pollen”.\n");
    expect(text).not.toMatch(/model/i);
    expect(hosts.asked).toEqual(["file"]);
  });
  test("two places have each their own answer of the model", async () => {
    const { answers, hosts } = await program(NOW);
    let birch = 100;
    hosts.modelled = () => birch;
    await answers.now(HELSINKI);
    birch = 7;
    expect(await answers.now({ place: "Oulu" })).toContain("birch 7, 7, 7, 7.");
    expect(await answers.now(HELSINKI)).toContain("birch 100, 100, 100, 100.");
  });
  test("each plant has its English name, one that the legend has anew keeps its own", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.bulletin.now = everywhere("L, CC, KKK, H, PP, TTT");
    expect(await answers.now(HELSINKI)).toContain("Helsinki on 14 May: alder low, hazel moderate, birch high, grass low, mugwort moderate, ragweed high.");
    const other = await program(NOW);
    const text = fileOf({ ...hosts.bulletin, now: everywhere("S") }, `${LEGEND.split("\n")[0]}, Saarni S`);
    other.hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text, "latin1") } : undefined);
    expect(await other.answers.now(HELSINKI)).toContain("Helsinki on 14 May: “Saarni” low.");
  });
  test("for coordinates, says which of the 8 places is the nearest, and asks the model only roughly where", async () => {
    const { answers, hosts, database } = await program(NOW);
    const text = await answers.now(AIRPORT);
    expect(text).toContain("\nNearest of Norkko's 8 places: Helsinki, 17 km away.\nHelsinki on 14 May:");
    expect(text).toContain("Model for the place you asked about,");
    const asked = new URL(hosts.heard.find((h) => h.host === MODEL)!.path, "https://a.example").searchParams;
    expect([asked.get("latitude"), asked.get("longitude")]).toEqual(["60.3", "25"]);
    expect(JSON.stringify([hosts.heard, database.all("SELECT * FROM kept")])).not.toMatch(/60\.32|24\.97/);
  });

  describe("no level is never no pollen", () => {
    test("for one place, and for all", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: everywhere(""), next: everywhere("") });
      expect(await answers.now(HELSINKI)).toContain(`\nHelsinki on 14 May: no level given. ${NOT_NONE}\nNorkko's words:`);
      expect(await answers.now({})).toContain(`\nOn 14 May, no level is given for any of the 8 places. ${NOT_NONE}\nNorkko's words:`);
    });
    test("a level only in the forecast, or only now, is told with what's missing", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: { ...everywhere("K"), Helsinki: "" }, next: { ...everywhere("K"), Turku: "", Oulu: undefined } });
      expect(await answers.now(HELSINKI)).toContain("Helsinki on 14 May: no level given. Forecast for 15–17 May: birch low.\n“No level given” isn't “no pollen”.\nLow: ");
      expect(await answers.now({ place: "Turku" })).toContain("Turku on 14 May: birch low. Forecast for 15–17 May: no level given.\n“No level given” isn't “no pollen”.\nLow: ");
      expect(await answers.now({ place: "Oulu" })).toContain("Oulu on 14 May: birch low. Forecast for 15–17 May: not in this forecast.\nLow: ");
    });
    test("codes and lines that nobody understands are told, and not as a level", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: everywhere("KKKK, X"), next: everywhere(""), nextDays: "pian" });
      for (const asked of [HELSINKI, {}]) {
        const text = await answers.now(asked);
        expect(text).toContain("“KKKK” (meaning not known), “X” (meaning not known).");
        expect(text).toContain("Forecast, for days that aren't told: “Keksitty");
        expect(text).toContain("\nAlso in the bulletin, not understood here: “pian”\n");
        expect(text).not.toContain("Low: some");
      }
      hosts.bulletin.now = everywhere("");
    });
    test("a place that isn't in one of the two parts is told as that, and nobody else's level", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: { ...everywhere(""), Oulu: undefined }, next: { ...everywhere("K"), Turku: undefined } });
      expect(await answers.now({ place: "Oulu" })).toContain("Oulu on 14 May: not in this bulletin. Forecast for 15–17 May: birch low.");
      const text = await answers.now({});
      expect(text).toContain("- Turku: no level given. Forecast: not in this forecast.\n");
      // What the words mean is told for a level in one of the two parts, too
      expect(text).toContain("\nLow: some allergic people");
      expect(await answers.now({ place: "Oulu" })).toContain("\nLow: some allergic people");
    });
    test("a level only in the forecast is told for every place, too, and a code that's too long is cut", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: everywhere(""), next: everywhere(`K, ${"x".repeat(60)}`) });
      expect(await answers.now({})).toContain(`Utsjoki: no level given. Forecast: birch low, “${"x".repeat(39)}…” (meaning not known).`);
      const other = await program(NOW);
      const text = fileOf({ ...hosts.bulletin, now: everywhere("S") }, `Tunnukset: ${"Pitkänimi ".repeat(6)}S`);
      other.hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text, "latin1") } : undefined);
      expect(await other.answers.now(HELSINKI)).toMatch(/Helsinki on 14 May: “(?:Pitkänimi ){3}Pitkänimi…” low\./);
    });
    test("isn't said when each place has one", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: everywhere("K"), next: everywhere("K") });
      expect(await answers.now({})).not.toContain("No level given");
    });
    test("several lines that aren't understood are told together, and cut where they're too long", async () => {
      const { answers, hosts } = await program(NOW);
      const text = fileOf(hosts.bulletin).replace("Imatra KK, L", `Joensuu K\r\nLahti ${"x".repeat(400)}`);
      hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text, "latin1") } : undefined);
      expect(await answers.now({})).toMatch(/\nAlso in the bulletin, not understood here: “Joensuu K \/ Lahti x{281}…”\n/);
    });
    test("a line that isn't understood is also told when there are no levels", async () => {
      const { answers, hosts } = await program(NOW);
      Object.assign(hosts.bulletin, { now: everywhere(""), next: everywhere(""), nextDays: "pian" });
      for (const asked of [HELSINKI, {}]) expect(await answers.now(asked)).toContain("not understood here: “pian”");
    });
  });

  describe("how old it is", () => {
    /** Asked on 31 October, with a bulletin so many days old in the file */
    const autumn = async (days: number, newer?: number) => {
      const at = await program("2026-10-31T10:00:00+02:00");
      const day = (n: number) => `2026-10-${String(31 - n).padStart(2, "0")}`;
      Object.assign(at.hosts.bulletin, { day: day(days), nextDays: `${finnish(day(days - 1))} - ${finnish(day(days - 2))}` });
      if (newer !== undefined) at.hosts.newer = { day: day(newer), words: ["Uudempi keksitty teksti."], forecast: ["Uudempi ennuste."] };
      return at;
    };
    test("4 days old is as new as they come, and the homepage isn't asked", async () => {
      const { answers, hosts } = await autumn(4, 0);
      const text = await answers.now({});
      expect(text).toMatch(/^Norkko's bulletin of Tuesday 27 October 2026, 4 days old\.\nLevels on 27 October\./);
      expect(text).toContain("Forecast for 28–29 October, over now: ");
      expect(hosts.asked).toEqual(["file"]);
    });
    test("a forecast is over on the day after its last one", async () => {
      expect(await (await autumn(2)).answers.now({})).toContain("Forecast for 30–31 October, after them:");
      expect(await (await autumn(3)).answers.now({})).toContain("Forecast for 29–30 October, over now, after them:");
    });
    test("in winter that's usual, and it says so, but still never that there's no pollen", async () => {
      const said = async (day: Day, days: number, change: Partial<Bulletin> = {}, asked: object = {}, homepage = 200) => {
        const { answers, hosts } = await program(`${day}T12:00:00Z`);
        hosts.bulletin = { ...hosts.bulletin, day: addDays(day, -days), now: everywhere(""), next: everywhere(""), ...change };
        hosts.instead = (h) => (h.host === HOMEPAGE && homepage !== 200 ? { status: homepage } : undefined);
        return answers.now(asked);
      };
      const USUALLY = "From October to February that's usual. That isn't “no pollen”: hazel and alder can start early.";
      for (const day of ["2026-10-01", "2026-12-27", "2027-01-01", "2028-02-29"]) {
        const text = await said(day, 83);
        expect(text, day).toContain(`83 days old: not today's situation. ${USUALLY}\n`);
        expect(text, day).toMatch(/no level is given for any of the 8 places\. That isn't “no pollen”\./);
        expect(await said(day, 4), day).not.toContain(USUALLY);
      }
      for (const day of ["2027-03-01", "2027-05-14", "2027-09-30"]) expect(await said(day, 20), day).toMatch(/20 days old: not today's situation\.\n/);
      // A level is a sign of pollen, also one for the days to come, or for another place
      for (const codes of ["LL", "?"]) for (const part of ["now", "next"]) for (const asked of [{}, HELSINKI]) {
        const text = await said("2027-02-25", 6, { [part]: { ...everywhere(""), Oulu: codes } }, asked);
        expect(text).toMatch(/^Norkko's newest bulletin is of Friday 19 February 2027, 6 days old: not today's situation\.\n/);
        expect(text).not.toContain("usual");
      }
      expect(await said("2027-02-25", 6, { nextDays: "Joensuu L" })).toMatch(/not today's situation\.\n/);
      // One that's missing could have had a level
      for (const change of [{ next: {} }, { next: { ...everywhere(""), Oulu: undefined } }, { now: { ...everywhere(""), Oulu: undefined } }]) expect(await said("2027-02-25", 6, change)).toMatch(/not today's situation\.\n/);
      // And when a newer one couldn't be looked for, it isn't known that this is usual
      expect(await said("2027-02-25", 6, {}, {}, 500)).toMatch(/ 6 days old: not today's situation\. There may be a newer one\. Norkko's homepage answered with an error \(500\)\./);
      // Nor is it when its levels couldn't be read
      const { answers, hosts } = await program("2027-02-25T12:00:00Z");
      hosts.newer = { day: "2027-02-19", words: ["Keksitty."], forecast: [] };
      hosts.instead = (h) => (h.host === FILE ? { status: 500 } : undefined);
      expect(await answers.now({})).toMatch(/^Norkko's newest bulletin is of Friday 19 February 2027, 6 days old: not today's situation\. NOT ALL: its levels by place couldn't be read\./);
      // … or are from an older bulletin than the text
      const text = await program("2027-02-25T12:00:00Z");
      text.hosts.bulletin = { ...text.hosts.bulletin, day: "2027-02-12", now: everywhere(""), next: everywhere("") };
      text.hosts.newer = { day: "2027-02-19", words: ["Keksitty."], forecast: [] };
      expect(await text.answers.now({})).toMatch(/^Norkko's newest bulletin is of Friday 19 February 2027, 6 days old: not today's situation\.\n[^]*On 12 February, no level is given/);
      // … or when the newest text couldn't be read
      text.clock.at += 24 * HOUR;
      text.hosts.bulletin = { ...text.hosts.bulletin, day: "2027-02-20" };
      text.hosts.instead = (h) => (h.host === FILE ? { body: fileOf(text.hosts.bulletin).replace(/\(END\)[^]*/, "") } : undefined);
      expect(await text.answers.now({})).toMatch(/^Norkko's newest bulletin is of Saturday 20 February 2027, 6 days old: not today's situation\. NOT ALL: its text couldn't be read, and the newest that could be is of 19 February\.\n/);
      // … or is an older one, in the file too
      text.hosts.newer = undefined;
      text.hosts.instead = (h) => (h.host === FILE ? { body: fileOf(text.hosts.bulletin).replace(/(\(TEKSTIT\)[^]*?)20\.0?2\.2027/, "$112.2.2027") } : h.host === HOMEPAGE ? { body: homepageOf({ ...text.hosts.bulletin, day: "2027-02-12" }) } : undefined);
      text.clock.at += 7 * HOUR;
      expect(await text.answers.now({})).toMatch(/^Norkko's newest bulletin is of Saturday 20 February 2027, 6 days old: not today's situation\.\n[^]*Norkko's words of 12 February/);
      // By the table of what's usual, no season begins or ends then
      const days = Object.values(USUAL).flatMap(({ start, end }) => [start[0], end[2]]);
      expect(days.filter((d) => d < "03-01" || d >= "10-01")).toEqual([]);
    });
    test("5 days old isn't today's, and says so when the homepage has the same", async () => {
      const { answers, hosts } = await autumn(5);
      const text = await answers.now(HELSINKI);
      expect(text).toMatch(/^Norkko's newest bulletin is of Monday 26 October 2026, 5 days old: not today's situation\.\nLast levels, not today's: Helsinki on 26 October: birch high/);
      expect(hosts.asked).toContain("homepage");
      expect(await answers.now({})).toContain("\nLast levels, not today's: Levels on 26 October.");
    });
    test("the homepage's text is told when it's newer, and the levels stay those of their own day", async () => {
      const { answers } = await autumn(20, 2);
      const text = await answers.now(HELSINKI);
      expect(text).toMatch(/^Norkko's bulletin of Thursday 29 October 2026, 2 days old\.\nLast levels, not today's: Helsinki on 11 October: birch high/);
      expect(text).toContain("Norkko's words: “Uudempi keksitty teksti.” Forecast, for days that aren't told: “Uudempi ennuste.”");
      expect(text).not.toContain("Esimerkki");
      expect((await (await autumn(9, 12)).answers.now({}))).toContain("Norkko's words: “Esimerkki");
    });
    test("of two of the same day, the file's text counts", async () => {
      expect(await (await autumn(9, 9)).answers.now({})).toContain("Norkko's words: “Esimerkki");
    });
    test("an older file without levels says so of its own day, not of the homepage's", async () => {
      const { answers, hosts } = await autumn(20, 2);
      Object.assign(hosts.bulletin, { now: everywhere(""), next: everywhere("") });
      expect(await answers.now(HELSINKI)).toContain("2 days old.\nHelsinki on 11 October: no level given.");
      expect(await answers.now({})).toContain("2 days old.\nOn 11 October, no level is given");
    });
    test("when the homepage can't be read, there may be a newer one", async () => {
      const { answers, hosts } = await autumn(9);
      hosts.instead = (h) => (h.host === HOMEPAGE ? { status: 500 } : undefined);
      expect(await answers.now({})).toMatch(/^Norkko's newest bulletin that could be read is of Thursday 22 October 2026, 9 days old: not today's situation\. There may be a newer one\. Norkko's homepage answered with an error \(500\)\. It's asked again after 10:02\.\n/);
    });
    test("a day passes at midnight in Finland, also for what's kept", async () => {
      const { answers, hosts, clock } = await program("2027-05-14T23:30:00+03:00");
      expect(await answers.now({})).toMatch(/^Norkko's bulletin of Friday 14 May 2027, today\./);
      expect(await answers.now(HELSINKI)).toContain("Fri–Mon: birch 240, 250, 260, 270.");
      clock.at = Date.parse("2027-05-15T00:30:00+03:00");
      expect(await answers.now({})).toMatch(/^Norkko's bulletin of Friday 14 May 2027, yesterday\./);
      // The model's first day is over too
      expect(await answers.now(HELSINKI)).toContain("Sat–Mon: birch 250, 260, 270.");
      expect(hosts.asked).toEqual(["file", "model"]);
    });
    test("over New Year the days have their years", async () => {
      const { answers, hosts, clock } = await program("2026-12-31T12:00:00+02:00");
      expect(await answers.now({})).toContain("Levels on 31 December. Forecast for 1–3 January 2027, after them:");
      clock.at = Date.parse("2027-01-01T00:30:00+02:00");
      expect(await answers.now({})).toContain("Levels on 31 December 2026. Forecast for 1–3 January, after them:");
      expect(hosts.asked).toEqual(["file", "file"]);
    });
  });

  test("a text that's longer than any before says that it's cut, and the end of the answer is still there", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.bulletin.words = ["ä".repeat(3_000)];
    hosts.bulletin.forecast = ["ö".repeat(3_000)];
    const text = await answers.now({});
    expect(text.split("\n")[1]).toBe("NOT ALL: Norkko's text is too long for this answer, and is cut at “…”. The whole is at https://norkko.fi/.");
    expect([/“ä{2599}…”/, /“ö{1799}…”/, /\nSources: Turun/].map((r) => r.test(text))).toEqual([true, true, true]);
    expect(text.length).toBeLessThan(6_000);
    hosts.bulletin.forecast = ["ö"];
    hosts.bulletin.words = ["ä".repeat(2_600)];
    for (const [words, forecast] of [["ä".repeat(2_600), "ö"], ["ä", "ö".repeat(1_800)]] as const) {
      const other = await program(NOW);
      Object.assign(other.hosts.bulletin, { words: [words], forecast: [forecast] });
      expect(await other.answers.now({})).not.toContain("NOT ALL");
    }
    const next = await program(NOW);
    next.hosts.bulletin.forecast = ["ö".repeat(1_801)];
    expect(await next.answers.now({})).toContain("NOT ALL: Norkko's text is too long");
  });

  test("a row that's far too long is cut, and the rest of the answer is all there", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.bulletin.now = everywhere(Array(2_000).fill("x").join(","));
    hosts.bulletin.next = Object.fromEntries(Object.keys(everywhere("")).map((p, i) => [p, Array(300 + i).fill("y").join(",")]));
    for (const asked of [HELSINKI, {}]) {
      const text = await answers.now(asked);
      expect(text.length).toBeLessThanOrEqual(6_000);
      expect(text.length).toBeGreaterThan(5_000);
      expect(text).toMatch(/^NOT ALL: this answer was too long\. Its longest lines are cut at “…”\.\nNorkko's bulletin of Friday 14 May 2027, today\.\n/);
      expect(text).toContain("\nNorkko's words: “Esimerkkikoivut kukkivat rannikolla.");
      expect(text).toMatch(/\nSources: Turun yliopiston siitepölytiedotus \(Norkko, https:\/\/norkko\.fi\/\)[^\n]*\.$/);
      // No cut leaves a quote open: what follows would look like Norkko's
      for (const l of text.split("\n")) expect(l.split("“").length, l.slice(0, 60)).toBe(l.split("”").length);
    }
    expect((await answers.now({})).split("\n- ")).toHaveLength(9);
  });

  describe("when something fails", () => {
    test("without the file, the homepage's words are told, and that the levels are missing", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === FILE ? { status: 404 } : undefined);
      const text = await answers.now(HELSINKI);
      expect(text.split("\n")[0]).toBe(`Norkko's bulletin of Friday 14 May 2027, today. NOT ALL: its levels by place couldn't be read. ${NOT_NONE} Norkko's file answered with an error (404). It's asked again after 10:02.`);
      expect(text).toContain("“Esimerkki");
      expect(text).not.toContain("Helsinki on 14 May");
    });
    test("without the text in the file, the homepage has it, and without both that's said", async () => {
      const { answers, hosts } = await program(NOW);
      const text = fileOf(hosts.bulletin);
      const cut = { body: Buffer.from(text.slice(0, text.indexOf("(TEKSTIT)")), "latin1") };
      hosts.instead = (h) => (h.host === FILE ? cut : undefined);
      expect(await answers.now({})).toMatch(/^Norkko's bulletin of Friday 14 May 2027, today\.\nLevels on 14 May\.[\s\S]+\nNorkko's words: “Esimerkki/);
      const other = await program(NOW);
      other.hosts.instead = (h) => (h.host === FILE ? cut : h.host === HOMEPAGE ? { status: 503 } : undefined);
      expect((await other.answers.now({})).split("\n")[0]).toBe("Norkko's bulletin of Friday 14 May 2027, today. NOT ALL: its text couldn't be read. Norkko's homepage answered with an error (503). It's asked again after 10:02.");
    });
    test("a file that broke off in its text says so, or has it from the homepage", async () => {
      const broken = async (homepage?: Day) => {
        const at = await program(NOW);
        const text = fileOf(at.hosts.bulletin);
        at.hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text.slice(0, text.indexOf("Lepän") + 2), "latin1") } : h.host === HOMEPAGE && !homepage ? { status: 503 } : undefined);
        if (homepage) at.hosts.newer = { day: homepage, words: ["Männyn aika."], forecast: ["Viisi."] };
        return at.answers;
      };
      expect((await (await broken(TODAY)).now(HELSINKI)).split("\n")[0]).toBe("Norkko's bulletin of Friday 14 May 2027, today.");
      expect(await (await broken(TODAY)).now(HELSINKI)).toContain("Norkko's words: “Männyn aika.”");
      const older = await broken("2027-05-12");
      expect(await older.now(HELSINKI)).toMatch(/^Norkko's bulletin of Friday 14 May 2027, today\. NOT ALL: its text couldn't be read, and the newest that could be is of 12 May\.\nHelsinki on 14 May: birch high/);
      expect(await older.now(HELSINKI)).toContain("Norkko's words of 12 May: “Männyn aika.”");
      expect(await older.conifers(HELSINKI)).toMatch(/^NOT ALL: the text of Norkko's newest bulletin couldn't be read, and the newest that could be is of 12 May\.\nPine: [\s\S]+\nNorkko, 12 May, only its paragraphs about conifers: “Männyn aika\.”/);
      const none = await broken();
      expect(await none.now(HELSINKI)).toMatch(/^Norkko's bulletin of Friday 14 May 2027, today\. NOT ALL: its text couldn't be read\. Norkko's homepage answered with an error \(503\)\./);
      expect(await none.conifers(HELSINKI)).toMatch(/^NOT ALL: the text of Norkko's newest bulletin couldn't be read\.\nPine: [\s\S]+\nNorkko's words couldn't be read\. Norkko's homepage answered with an error \(503\)/);
      expect(await (await broken("2027-05-12")).conifers({})).toMatch(/^NOT ALL/);
    });
    test("an older file is told with its age when it can't be read again, with the homepage's newer text", async () => {
      const { answers, hosts, clock } = await program(NOW);
      await answers.now({});
      clock.at += 2 * 86_400_000;
      hosts.newer = { day: "2027-05-16", words: ["Uusi."], forecast: [] };
      hosts.instead = (h) => (h.host === FILE ? "hang up" : undefined);
      const text = await answers.now(HELSINKI);
      expect(text.split("\n").slice(0, 2)).toEqual(["Norkko's bulletin of Sunday 16 May 2027, today. Its levels by place couldn't be read. Norkko's file didn't answer. It's asked again after 10:02.", "Helsinki on 14 May: birch high, alder low. Forecast for 15–17 May: birch moderate."]);
      expect(text).toContain("Norkko's words: “Uusi.” No forecast was found in the text.\n");
    });
    test("when the homepage has the same bulletin as the older file, nothing is missing", async () => {
      const { answers, hosts, clock } = await program(NOW);
      await answers.now({});
      clock.at += 86_400_000;
      hosts.instead = (h) => (h.host === FILE ? "hang up" : undefined);
      expect((await answers.now({})).split("\n")[0]).toBe("Norkko's bulletin of Friday 14 May 2027, yesterday.");
      const other = await program(NOW);
      await other.answers.now({});
      other.clock.at += 86_400_000;
      other.hosts.instead = (h) => (h.host === FILE || h.host === HOMEPAGE ? "hang up" : undefined);
      expect((await other.answers.now({})).split("\n")[0]).toMatch(/yesterday\. There may be a newer one\. Norkko's file didn't answer\. It's asked again after 10:02\. Norkko's homepage didn't answer\./);
    });
    test("words of an older day than the levels say which day they're of", async () => {
      const { answers, hosts } = await program(NOW);
      const text = fileOf(hosts.bulletin);
      hosts.instead = (h) => (h.host === FILE ? { body: Buffer.from(text.replace(/tiedote \r\n[\d.]+/, "tiedote \r\n12.05.2027"), "latin1") } : undefined);
      expect(await answers.now({})).toContain("\nNorkko's words of 12 May: “Esimerkki");
    });
    test("with neither, no level is known, and only the model is told", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === FILE || h.host === HOMEPAGE ? { body: "<!DOCTYPE html><h1>Huolto</h1>" } : undefined);
      const text = await answers.now(HELSINKI);
      expect(text.split("\n")[0]).toBe(`Norkko's bulletin couldn't be read, so no level is known here. ${NOT_NONE} Norkko's file answered in a form that this server doesn't know. It's asked again after 10:02. Norkko's homepage answered in a form that this server doesn't know. It's asked again after 10:02.`);
      expect(text).toContain("Model for Helsinki, grains/m³ a day, Fri–Mon: birch 240");
      expect(text).toMatch(/\nSources: CAMS ENSEMBLE via Open-Meteo \(CC BY 4\.0\)\.$/);
      await expect(answers.now({})).rejects.toThrow(/^Norkko's bulletin couldn't be read, so nothing is known here\. That isn't “no pollen”\. Norkko's file/);
    });
    test("with nothing at all, it's an error that names all three", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = () => "hang up";
      await expect(answers.now(HELSINKI)).rejects.toThrow(/^Norkko's bulletin couldn't be read, so nothing is known here\. That isn't “no pollen”\. Norkko's file didn't answer\. .+ Norkko's homepage didn't answer\. .+ Open-Meteo's pollen model didn't answer\. It's asked again after 10:02\.$/);
    });
    test("without the model, Norkko is told all the same", async () => {
      const { answers, hosts } = await program(NOW);
      hosts.instead = (h) => (h.host === MODEL ? { body: '{"error":true,"reason":"x"}' } : undefined);
      const text = await answers.now(HELSINKI);
      expect(text).toContain("\nModel for Helsinki: not known. Open-Meteo's pollen model answered in a form that this server doesn't know. It's asked again after 10:02.\n");
      expect(text).toContain("birch high");
      expect(text).toMatch(/\nSources: Turun yliopiston siitepölytiedotus \(Norkko, https:\/\/norkko\.fi\/\)\.$/);
    });
  });

  test("a forecast without words, or a situation without them, isn't filled in", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.bulletin.forecast = [];
    expect(await answers.now({})).toContain("lopuillaan.” No forecast was found in the text.\nFor pine");
    const other = await program(NOW);
    other.hosts.bulletin.words = [];
    expect(await other.answers.now({})).toContain("Norkko's words: none about the situation. Forecast for 15–17 May: “Keksitty");
  });
});

describe("the model", () => {
  const say = async (modelled: FakeHosts["modelled"], hour = "10:00") => {
    const { answers, hosts } = await program(`${TODAY}T${hour}:00+03:00`);
    hosts.modelled = modelled;
    return /\nModel.+/.exec(await answers.now(HELSINKI))![0];
  };
  test("a day that isn't known is no 0, and a little isn't either", async () => {
    expect(await say((plant, day) => (plant === "birch" ? (day === "2027-05-15" ? null : 5) : plant === "grass" && day === "2027-05-14" ? 1 : plant === "grass" && day === "2027-05-15" ? 0.5 : plant === "alder" ? (day === "2027-05-17" ? null : 0) : 0.3))).toBe("\nModel for Helsinki, grains/m³ a day, Fri–Mon: birch 5, ?, 5, 5. grass 1, 1, under 1, under 1. Under 1: mugwort and ragweed. Not known on every day: alder. “?” is not known. It can be far off: Norkko comes first.");
    expect(await say(() => null)).toContain("Fri–Mon: Not known on every day: alder, birch, grass, mugwort and ragweed. It can");
  });
  test("a day is known from 12 hours on, and says from how many when some are missing", async () => {
    const until = (n: number, value = 6) => say((plant, day, hour) => (plant === "birch" ? (day === "2027-05-14" && hour >= n ? null : value) : 0));
    expect(await until(24)).toContain("birch 6, 6, 6, 6.");
    expect(await until(24)).not.toContain("the rest of that day");
    for (const n of [23, 22, 12]) expect(await until(n)).toMatch(new RegExp(`: birch 6 \\(${n} hours\\), 6, 6, 6\\. Under 1: .+ “\\(${n} hours\\)”: the rest of that day is not known\\. It can be far off`));
    expect(await until(11)).toContain("birch ?, 6, 6, 6.");
    // Half a day of nothing isn't a day of nothing
    expect(await until(12, 0)).toContain("Fri–Mon: birch 0 (12 hours), 0, 0, 0. Under 1: alder, grass, mugwort and ragweed. “(12 hours)”: the rest of that day is not known. It can");
    // Each number of hours once, and a day of which nothing is known has none
    expect(await say((plant, day, hour) => (day === "2027-05-15" ? null : hour < { alder: 12, birch: 20, grass: 20, mugwort: 24, ragweed: 24 }[plant]! ? 6 : null))).toContain("birch 6 (20 hours), ?, 6 (20 hours), 6 (20 hours). grass 6 (20 hours), ?, 6 (20 hours), 6 (20 hours). mugwort 6, ?, 6, 6. ragweed 6, ?, 6, 6. “?” is not known. “(12 hours)” and “(20 hours)”: the rest of that day is not known. It can");
  });
  test("the hours stay with their own day when the first one is over", async () => {
    const { answers, hosts, clock } = await program("2027-05-14T23:30:00+03:00");
    hosts.modelled = (_, day, hour) => (day === TODAY && hour >= 12 ? null : 6);
    expect(await answers.now(HELSINKI)).toContain("Fri–Mon: alder 6 (12 hours), 6, 6, 6.");
    clock.at += HOUR;
    expect(await answers.now(HELSINKI)).toContain("Sat–Mon: alder 6, 6, 6.");
  });
  test("what version 0.1.2 kept is told as it was", async () => {
    const { answers, kept, clock } = await program(NOW);
    const means = Object.fromEntries(["alder", "birch", "grass", "mugwort", "ragweed"].map((plant) => [plant, [plant === "birch" ? 5 : 0, null]]));
    kept.put(`${MODEL} 60.2 24.9`, { at: clock.at, value: { days: [TODAY, "2027-05-15"], means } });
    expect(await answers.now(HELSINKI)).toContain("Fri–Sat: birch 5, ?. Not known on every day: alder, grass, mugwort and ragweed.");
  });
  test("what's kept is told with its time when it can't be asked again, and days that are over aren't told", async () => {
    const { answers, hosts, clock } = await program(NOW);
    await answers.now(HELSINKI);
    hosts.instead = (h) => (h.host === MODEL ? "hang up" : undefined);
    clock.at += 3 * 86_400_000;
    expect(await answers.now(HELSINKI)).toContain("Model for Helsinki, grains/m³ a day, Mon: birch 270. Under 1: alder, grass, mugwort and ragweed. It can be far off: Norkko comes first. Read on 14 May at 10:00. Open-Meteo's pollen model didn't answer. It's asked again after 10:02.");
    clock.at += 86_400_000;
    expect(await answers.now(HELSINKI)).toContain("Model for Helsinki: not known for today. Read on 14 May at 10:00.");
  });
});
