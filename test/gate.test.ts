/** How often the sources are asked, what happens when one says no, and what's kept: with a clock that the test moves. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import about from "../public.json" with { type: "json" };
import { Answers } from "../src/answers.ts";
import { type Alone, AWAY, Gate, HOST_IDS, HOSTS, oneQuestion, PATIENCE, queues, type Read, STILL_AWAY, utf8 } from "../src/data/gate.ts";
import { type Answer, NoAnswer, read, send, type Send } from "../src/data/send.ts";
import { Kept } from "../src/kept.ts";
import { openKept } from "../src/local/files.ts";
import { Tell } from "../src/tell.ts";
import { AHEAD, EBAS, FakeHosts, FILE, HOMEPAGE, type Heard, type Instead, MODEL, PALLAS, PAST, SWEDEN, THREDDS } from "./emulator/hosts.ts";
import { later, memory, program, temporaryFolder, timed } from "./support/setup.ts";

const NOW = "2027-06-02T10:00:00+03:00";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const bytes = (text: string) => new TextEncoder().encode(text);
const HOST = HOSTS.archive;
const URL_A = "https://thredds.nilu.no/a";

/** One gate whose answers the test makes */
function gate(answer: (url: string) => Partial<Omit<Answer, "body">> & { body?: string } | Error) {
  const clock = { at: Date.parse(NOW) };
  const { kept } = memory(() => clock.at);
  const sent = vi.fn<Send>(async (url) => {
    const a = answer(url);
    if (a instanceof Error) throw a;
    return { status: 200, headers: {}, ...a, body: bytes(a.body ?? "ok") };
  });
  const alone: Alone = (_, run) => run();
  const g = new Gate(kept, sent, alone);
  const ask = (url = URL_A) => g.ask(HOST, url, utf8).catch((err: unknown) => (err instanceof Tell ? err.message : Promise.reject(err)));
  return { clock, kept, send: sent, gate: g, ask };
}

describe("a host that's in trouble", () => {
  test.each([
    ["silence", new NoAnswer(), "The archive of FMI's monitors didn't answer.", 2],
    ["500", { status: 500 }, "The archive of FMI's monitors answered with an error (500).", 2],
    ["403", { status: 403 }, "The archive of FMI's monitors turned this server's request away.", 60],
    ["429", { status: 429 }, "The archive of FMI's monitors turned this server's request away.", 15],
    ["429 for longer", { status: 429, headers: { "retry-after": "7200" } }, "The archive of FMI's monitors turned this server's request away.", 120],
    ["429 until a time", { status: 429, headers: { "retry-after": "Wed, 02 Jun 2027 08:00:00 GMT" } }, "The archive of FMI's monitors turned this server's request away.", 60],
    ["429 for less than we wait", { status: 429, headers: { "retry-after": "1" } }, "The archive of FMI's monitors turned this server's request away.", 15],
    ["429 for a year", { status: 429, headers: { "retry-after": "31536000" } }, "The archive of FMI's monitors turned this server's request away.", 24 * 60],
  ])("%s: isn't asked for anything until the time that's told", async (_, first, said, minutes) => {
    let answer: Parameters<typeof gate>[0] = () => first;
    const { clock, ask, send } = gate((url) => answer(url));
    const told = await ask();
    const at = new Date(clock.at + minutes * MINUTE + MINUTE - 1).toLocaleTimeString("en-GB", { timeZone: "Europe/Helsinki", hour: "2-digit", minute: "2-digit" });
    expect(told).toBe(`${said} It's asked again after ${at}${minutes === 24 * 60 ? " on 3 June" : ""}.`);
    answer = () => ({});
    clock.at += minutes * MINUTE - 1;
    expect([await ask(), await ask(`${URL_A}b`)]).toEqual([told, told]);
    expect(send).toHaveBeenCalledOnce();
    clock.at += 1;
    expect(await ask()).toBe("ok");
  });
  test.each([
    ["404", { status: 404 }, "answered with an error (404)"],
    ["a page that leads elsewhere", { status: 302 }, "answered with an error (302)"],
    ["bytes that aren't UTF-8", { body: "\uFFFF" }, "answered in a form that this server doesn't know"],
  ])("%s says nothing about its other questions", async (_, answer, said) => {
    const { clock, send, gate: g } = gate((url) => (url === URL_A ? answer : {}));
    const wrong = (body: Uint8Array) => (utf8(body) === "ok" ? "ok" : utf8(Uint8Array.of(0xff)));
    const ask = (url: string) => g.ask(HOST, url, wrong).catch((err: Error) => err.message);
    expect(await ask(URL_A)).toBe(`The archive of FMI's monitors ${said}. It's asked again after 10:02.`);
    expect(await ask(URL_A)).toContain(said);
    expect(await ask(`${URL_A}b`)).toBe("ok");
    expect(send).toHaveBeenCalledTimes(2);
    clock.at += 2 * MINUTE;
    await ask(URL_A);
    expect(send).toHaveBeenCalledTimes(3);
  });
  test("a pause that ends on another day says which", async () => {
    for (const [now, said] of [["2027-06-02T15:00:00+03:00", "11:00 on 3 June"], ["2027-06-02T03:58:00+03:00", "23:58"], ["2027-06-02T03:59:01+03:00", "00:00 on 3 June"], ["2027-12-31T15:00:00+02:00", "11:00 on 1 January 2028"]] as const) {
      const { ask, clock } = gate(() => ({ status: 429, headers: { "retry-after": "72000" } }));
      clock.at = Date.parse(now);
      expect(await ask()).toContain(` It's asked again after ${said}.`);
    }
  });
  test.each([
    [403, "11:00"],
    [429, "10:15"],
  ])("a %i is a no as soon as it begins, however its page ends", async (status, until) => {
    const cancel = vi.fn();
    const pages: Record<string, () => ReadableStream> = {
      "breaks off": () => new ReadableStream({ start: (c) => (c.enqueue(bytes("<html>")), c.error(new Error("gone"))) }),
      "never ends": () => new ReadableStream({ start: (c) => c.enqueue(bytes("<html>")), cancel }),
      "is too large": () => new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(500_000)) }),
    };
    for (const [how, page] of Object.entries(pages)) {
      vi.stubGlobal("fetch", async () => new Response(page(), { status }));
      later(() => vi.unstubAllGlobals());
      const { kept } = memory(() => Date.parse(NOW));
      const g = new Gate(kept, send, queues());
      await expect(g.ask(HOST, URL_A, utf8), how).rejects.toThrow(`The archive of FMI's monitors turned this server's request away. It's asked again after ${until}.`);
    }
    // Nobody reads it, so it isn't left open
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  // It was seen: one monitor's page failed for hours, and the others' didn't
  test("one monitor that's away doesn't use up the requests of the others, also when somebody asks all the time", async () => {
    const { answers, hosts, clock } = await program(NOW);
    hosts.instead = (h) => (h.path.endsWith(PALLAS) ? { status: 500 } : undefined);
    const start = clock.at;
    for (; clock.at < start + 8 * HOUR; clock.at += 3 * MINUTE) {
      const text = await answers.conifers({});
      for (const name of ["Kumpula, Helsinki", "Vehmasmäki, Kuopio"]) {
        const said = text.split("\n").find((line) => line.includes(name));
        expect(said, new Date(clock.at).toISOString()).toMatch(/^Measured in /);
        expect(said, new Date(clock.at).toISOString()).not.toContain("couldn't be read");
      }
    }
    const tries = hosts.asked.filter((a) => a === `monitor ${PALLAS}`).length;
    expect(tries).toBeLessThanOrEqual(4 * 8);
    expect(tries).toBeGreaterThanOrEqual(3 * 8);
  });
  // One request says how many rows there are, and the next one gets them
  test.each<[string, Instead | "hang up"]>([
    ["refused", { status: 400 }],
    ["broken", { status: 500 }],
    ["in another form", { body: "x" }],
    ["silent", "hang up"],
  ])("a monitor's archive whose rows are %s isn't asked how long it is with every question", async (_, rows) => {
    const { answers, hosts, clock } = await program(NOW);
    hosts.behind = 1;
    hosts.instead = (h) => (h.host === EBAS ? { status: 500 } : h.host === THREDDS && h.path.includes(".ascii") ? rows : undefined);
    const ask = async (minutes: number, times = 50) => {
      const before = hosts.asked.length;
      for (let i = 0; i < times; i++) await answers.conifers({ place: "Helsinki" });
      clock.at += minutes * MINUTE;
      return hosts.asked.slice(before).filter((a) => /archive|length/.test(a));
    };
    const both = ["length FI0038U", "archive FI0038U"];
    expect(await ask(2)).toEqual(both);
    expect(await ask(19)).toEqual(both);
    // Its length was there each time, and that says nothing about its rows
    expect(await ask(1)).toEqual([]);
    expect(await ask(20)).toEqual(both);
    hosts.instead = (h) => (h.host === EBAS ? { status: 500 } : undefined);
    expect(await ask(0)).toEqual(both);
    expect(await answers.conifers({ place: "Helsinki" })).toContain("Measured in Kumpula, Helsinki");
  });
  // docs/sources.md counts it
  test("one of Sweden's counts that always fails leaves room for the others within the hour", async () => {
    const { answers, hosts, clock } = await program(NOW);
    const isWrong = (h: Heard) => h.host === SWEDEN && /region_id=[^&]*3a32&pollen_id=[^&]*39&/.test(h.path);
    hosts.instead = (h) => (isWrong(h) ? { status: 422 } : undefined);
    for (const end = clock.at + HOUR; clock.at < end; clock.at += MINUTE) await answers.conifers({ place: "Turku" });
    for (const place of ["Vaasa", "Oulu", "Utsjoki"]) expect(await answers.conifers({ place })).toMatch(/\nCounted in .+ Pine: 640 on .+ Spruce: 3 on /);
    const wrong = hosts.heard.filter(isWrong).length;
    expect([wrong, hosts.asked.filter((a) => a === "sweden").length]).toEqual([4, 11]);
  });
  // Each place is another question to Open-Meteo, and one may be somewhere that it has nothing for
  test.each<[string, Instead | "hang up", number]>([
    ["comes as an error", { status: 500 }, 100],
    ["never comes", "hang up", 85],
  ])("one place whose answer %s doesn't close Open-Meteo for the others, also when somebody asks all the time", async (_, instead, least) => {
    const { answers, hosts, clock } = await program(NOW);
    const isIt = (h: Heard) => h.path.includes("latitude=61.5&");
    hosts.instead = (h) => (isIt(h) ? instead : undefined);
    const got = { now: 0, conifers: 0 };
    for (let i = 0; i < 100; i++) {
      for (let half = 0; half < 10; half++, clock.at += MINUTE / 2) for (const tool of ["now", "conifers"] as const) {
        await answers[tool]({ latitude: 61.5, longitude: 23.8 });
        // At another moment each time, about another square, a few an hour
        if (half !== (i * 7) % 10) continue;
        const text = await answers[tool]({ latitude: 60 + (i % 10) / 10, longitude: 24 + Math.floor(i / 10) / 10 });
        if (text.includes(tool === "now" ? "Model for the place you asked about, grains" : "Estimate from temperatures at the place you asked about: pine's peak")) got[tool]++;
      }
    }
    expect(got.now).toBeGreaterThanOrEqual(least);
    expect(got.conifers).toBeGreaterThanOrEqual(least);
    expect(hosts.heard.filter((h) => isIt(h) && h.host === MODEL).length).toBeLessThanOrEqual(4 + 3 * 8);
  });
  // One request for each: the server for everybody asks 60 times an hour, so this leaves enough for when it's back
  test("Open-Meteo is asked every 2 minutes while it's down, whoever asks about whatever place", async () => {
    const { answers, hosts, clock, gate: g } = await program(NOW);
    g.forAll = { most: { [MODEL]: 60 }, lasts: {} };
    const squares = Array.from({ length: 75 }, (_, i) => ({ latitude: 60 + (i % 10) / 10, longitude: 21 + Math.floor(i / 10) / 10 }));
    hosts.instead = (h) => (h.host === MODEL ? { status: 500 } : undefined);
    // Each minute somebody asks about a new place, and all the others ask again about theirs
    for (let i = 0; i < 15; i++, clock.at += MINUTE) for (const at of squares.slice(0, i + 1)) await answers.now(at);
    expect(hosts.asked.filter((a) => a === "model")).toHaveLength(8);
    hosts.instead = () => undefined;
    const known = async (all: typeof squares) => (await Promise.all(all.map((at) => answers.now(at)))).filter((text) => text.includes("grains/m³ a day, ")).length;
    let got = 0;
    for (const at of squares.slice(15)) {
      await known(squares.slice(0, 15));
      got += await known([at]);
      clock.at += MINUTE;
    }
    // These and the 15 are all that the hour has room for
    expect(got).toBe(45);
    expect(await known(squares.slice(0, 15))).toBe(15);
  });
  test("a station in Sweden whose counts both fail closes the others for 2 minutes at a time, and not for good", async () => {
    const { answers, hosts, clock, kept } = await program(NOW);
    hosts.instead = (h) => (h.host === SWEDEN && /region_id=[^&]*3232&/.test(h.path) ? { status: 500 } : undefined);
    const start = clock.at;
    const [missing, closed]: [Record<string, number[]>, number[]] = [{ Turku: [], Vaasa: [], Oulu: [] }, []];
    for (let minute = 0; minute < 86; minute++, clock.at = start + minute * MINUTE) {
      expect(await answers.conifers({ place: "Utsjoki" })).toMatch(/\nCounted in Kiruna.+ not known\./);
      if (kept.get(`away ${SWEDEN}`)) closed.push(minute);
      for (const [place, when] of Object.entries(missing)) if (!/\nCounted in .+ Pine: 640 on .+ Spruce: 3 on /.test(await answers.conifers({ place }))) when.push(minute);
    }
    const first = [0, 1, 2, 3, 4, 5];
    expect(missing).toEqual({ Turku: first, Vaasa: first, Oulu: first });
    expect(closed.filter((minute) => minute > 5).length).toBeLessThanOrEqual(80 / 5);
  });
  test("an error says nothing about the other monitors, stations or places, and it does about Norkko and the archive", async () => {
    const { gate: g } = gate((url) => (url.endsWith("wrong") ? { status: 500 } : {}));
    const others: string[] = [];
    for (const host of Object.values(HOSTS)) {
      const ask = (what: string) => g.ask(host, `https://${host.id}/${what}`, utf8).catch((err: Error) => err.message);
      const why = `${host.name} answered with an error (500). It's asked again after 10:02.`;
      expect(await ask("wrong")).toBe(why);
      const other = await ask("other");
      if (other === "ok") others.push(host.id);
      else expect(other).toBe(why);
    }
    expect(others).toEqual([EBAS, SWEDEN, MODEL, PAST, AHEAD]);
  });
  test("errors to two different questions in a row are about the host too, for 2 minutes and never longer", async () => {
    let answer: Parameters<typeof gate>[0] = () => ({ status: 500 });
    const { clock, gate: g, send } = gate((url) => answer(url));
    const after = (minutes: number, url: string) => ((clock.at += minutes * MINUTE), g.ask(HOSTS.sweden, url, utf8).catch((err: Error) => err.message));
    const until = (time: string) => `Sweden's pollen service answered with an error (500). It's asked again after ${time}.`;
    expect(await after(0, "one")).toBe(until("10:02"));
    // The same one again is no other, however often
    expect(await after(2, "one")).toBe(until("10:22"));
    expect(await after(1, "two")).toBe(until("10:05"));
    expect(await after(1, "three")).toBe(until("10:05"));
    expect(send).toHaveBeenCalledTimes(3);
    expect(await after(1, "three")).toBe(until("10:07"));
    expect(await after(0, "four")).toBe(until("10:07"));
    // One that has failed before rests for longer by itself, and the host doesn't
    expect(await after(2, "two")).toBe(until("10:27"));
    expect(await after(1, "four")).toBe(until("10:09"));
    answer = () => ({});
    expect(await after(1, "four")).toBe("ok");
    // After an answer, one alone is about itself again
    answer = (url) => (url === "five" ? { status: 500 } : {});
    expect(await after(0, "five")).toBe(until("10:11"));
    expect(await after(0, "six")).toBe("ok");
  });
  test("silence after another question's error closes a host for 2 minutes: 20 are only for silence twice", async () => {
    let answer: Parameters<typeof gate>[0] = () => ({ status: 500 });
    const { clock, gate: g } = gate((url) => answer(url));
    const ask = (url: string) => g.ask(HOSTS.monitors, url, utf8).catch((err: Error) => err.message);
    await ask("one");
    answer = () => new NoAnswer();
    expect(await ask("two")).toMatch(/didn't answer\. It's asked again after 10:02\.$/);
    clock.at += 2 * MINUTE;
    expect(await ask("three")).toMatch(/didn't answer\. It's asked again after 10:22\.$/);
  });
  test("a host that's silent to two different questions is left alone for longer, and to one question only that one is", async () => {
    let answer: Parameters<typeof gate>[0] = () => new NoAnswer();
    const { clock, ask, send } = gate((url) => answer(url));
    const after = (minutes: number, url: string) => ((clock.at += minutes * MINUTE), ask(url));
    expect(await after(0, "one")).toMatch(/It's asked again after 10:02\.$/);
    expect(await after(2, "one")).toMatch(/It's asked again after 10:22\.$/);
    // The others wait for as long as it takes to see whether it's the host, and this one hears its own time
    expect(await after(0, "two")).toMatch(/It's asked again after 10:04\.$/);
    expect(await after(0, "one")).toMatch(/It's asked again after 10:22\.$/);
    expect(await after(2, "two")).toMatch(/It's asked again after 10:24\.$/);
    expect(await after(0, "one")).toMatch(/It's asked again after 10:24\.$/);
    expect(await after(10, "three")).toMatch(/It's asked again after 10:24\.$/);
    expect(send).toHaveBeenCalledTimes(3);
    answer = () => ({});
    expect(await after(10, "three")).toBe("ok");
    answer = () => new NoAnswer();
    // Any answer shows that the host is there, but says nothing about a question of its own
    expect(await after(0, "four")).toMatch(/It's asked again after 10:26\.$/);
    expect(await after(2, "one")).toMatch(/It's asked again after 10:46\.$/);
    expect(await after(0, "five")).toMatch(/It's asked again after 10:46\.$/);
  });
  test("another question's failure counts once, and not each time that this one fails", async () => {
    const { clock, ask } = gate(() => new NoAnswer());
    const after = (minutes: number, url: string) => ((clock.at += minutes * MINUTE), ask(url));
    await after(0, "two");
    await after(2, "one");
    expect(await after(0, "three")).toMatch(/It's asked again after 10:22\.$/);
    await after(20, "one");
    expect(await after(0, "three")).toMatch(/It's asked again after 10:24\.$/);
  });
  test("a question's own failures are forgotten when it's answered", async () => {
    let status = 404;
    const { clock, ask } = gate(() => ({ status }));
    const after = async (minutes: number, now: number) => ((clock.at += minutes * MINUTE), (status = now), ask());
    expect(await after(0, 404)).toMatch(/after 10:02\.$/);
    expect(await after(2, 404)).toMatch(/after 10:22\.$/);
    expect(await after(20, 200)).toBe("ok");
    expect(await after(1, 404)).toMatch(/after 10:25\.$/);
  });
  test("a pause that the host itself asks for isn't cut short by an earlier failure", async () => {
    let answer: Parameters<typeof gate>[0] = () => ({ status: 500 });
    const { clock, ask, send } = gate((url) => answer(url));
    await ask();
    clock.at += 2 * MINUTE;
    answer = () => ({ status: 429, headers: { "retry-after": "7200" } });
    expect(await ask()).toBe("The archive of FMI's monitors turned this server's request away. It's asked again after 12:02.");
    clock.at += 2 * HOUR - 1;
    expect(await ask(`${URL_A}b`)).toContain("turned this server's request away");
    expect(send).toHaveBeenCalledTimes(2);
  });
  test("one that fails again is left alone for longer, until it has answered", async () => {
    let answer: Parameters<typeof gate>[0] = () => ({ status: 500 });
    const { clock, ask, send } = gate((url) => answer(url));
    const after = async (minutes: number) => ((clock.at += minutes * MINUTE), ask());
    expect(await ask()).toMatch(/It's asked again after 10:02\.$/);
    expect(await after(2)).toMatch(/It's asked again after 10:22\.$/);
    expect(await after(20)).toMatch(/It's asked again after 10:42\.$/);
    answer = () => ({});
    expect(await after(20)).toBe("ok");
    answer = () => ({ status: 500 });
    expect(await after(1)).toMatch(/It's asked again after 10:45\.$/);
    // Long after the last failure, one is the first again
    expect(await after(61)).toMatch(/It's asked again after 11:46\.$/);
    expect(send).toHaveBeenCalledTimes(6);
  });
  test("a mistake of this program isn't told as the host's", async () => {
    const { ask, kept } = gate(() => new Error("a bug"));
    await expect(ask()).rejects.toThrow("a bug");
    expect(kept.get(`away ${HOST.id}`)).toBeUndefined();
  });
  test("what a reader throws isn't told: it could hold a part of the answer", async () => {
    const { gate: g } = gate(() => ({}));
    await expect(g.ask(HOST, URL_A, () => { throw new Error("secret part"); })).rejects.toThrow(/^The archive of FMI's monitors answered in a form that this server doesn't know\. It's asked again after 10:02\.$/);
  });
});

describe("the most requests in an hour", () => {
  test("hold for each host by itself, and the time that's told is true", async () => {
    const { ask, clock, send, gate: g } = gate(() => ({}));
    for (let i = 0; i < HOST.most; i++) expect(await ask(`${URL_A}${i}`)).toBe("ok");
    clock.at += 10 * MINUTE;
    expect(await ask()).toBe("The archive of FMI's monitors has been asked 12 times in the last hour, the most this server does. It can go on after 11:00.");
    expect(await g.ask(HOSTS.model, "https://air-quality-api.open-meteo.com/", utf8)).toBe("ok");
    expect(send).toHaveBeenCalledTimes(HOST.most + 1);
    clock.at += 50 * MINUTE;
    expect(await ask()).toBe("ok");
  });
  test("a request that has to be sent twice counts twice", async () => {
    const { kept } = memory(() => Date.parse(NOW));
    let twice: boolean[] = [];
    const g = new Gate(kept, async (_, { again }) => ((twice = [again(), again(), again(), again()]), { status: 200, headers: {}, body: bytes("ok") }), (_, run) => run());
    await g.ask({ ...HOST, most: 4 }, URL_A, utf8);
    expect(twice).toEqual([true, true, true, false]);
  });
  test("are few enough for hosts that others use too", () => {
    for (const { most } of Object.values(HOSTS)) expect(most).toBeLessThanOrEqual(20);
    expect([...HOST_IDS].sort()).toEqual([FILE, HOMEPAGE, EBAS, THREDDS, SWEDEN, MODEL, PAST, AHEAD].sort());
    // As SECURITY.md says
    expect(readFileSync("SECURITY.md", "utf8")).toContain(`in an hour at most ${HOSTS.file.most} to Norkko's file, ${HOSTS.homepage.most} to its homepage, ${HOSTS.monitors.most} each to the monitors' page, their archive and Sweden, and ${HOSTS.model.most} to each of Open-Meteo's.`);
    expect([HOSTS.archive.most, HOSTS.sweden.most, HOSTS.past.most, HOSTS.ahead.most]).toEqual([12, 12, 20, 20]);
    expect(readFileSync("SECURITY.md", "utf8")).toContain(`is left alone for ${AWAY / MINUTE} minutes, and for ${STILL_AWAY / MINUTE} when it fails again within an hour.`);
  });
});

describe("what's kept", () => {
  const reads = (value: () => string, answers = gate(() => ({}))) => {
    const load = vi.fn(async () => value());
    return { ...answers, load, read: () => answers.gate.read(HOST, "a", HOUR, load) };
  };
  test("is told without asking until it's too old, with the time that it was read", async () => {
    const { read: r, load, clock } = reads(() => "x");
    const start = clock.at;
    expect(await r()).toEqual({ at: start, value: "x" });
    clock.at += HOUR - 1;
    expect(await r()).toEqual({ at: start, value: "x" });
    expect(load).toHaveBeenCalledOnce();
    clock.at += 1;
    expect(await r()).toEqual({ at: start + HOUR, value: "x" });
  });
  test("an old one is told with the reason when it can't be read again, for two weeks and no longer", async () => {
    let fails = false;
    const { read: r, clock } = reads(() => {
      if (fails) throw new Tell("It's away.");
      return "x";
    });
    const start = clock.at;
    await r();
    fails = true;
    clock.at += 14 * DAY - 1;
    expect(await r()).toEqual({ at: start, value: "x", old: "It's away." });
    clock.at += 1;
    await expect(r()).rejects.toThrow("It's away.");
  });
  test("one that ran out, or that another question replaced, during a long wait isn't told as the old one", async () => {
    let during = (): void => undefined;
    const { read: r, clock, gate: g } = reads(() => (during(), "x"));
    const start = clock.at;
    await r();
    during = () => {
      clock.at += 45_000;
      throw new Tell("It's away.");
    };
    clock.at += 14 * DAY - 45_001;
    expect(await r()).toEqual({ at: start, value: "x", old: "It's away." });
    clock.at = start + 14 * DAY - 1;
    await expect(r()).rejects.toThrow("It's away.");
    during = () => undefined;
    await r();
    clock.at += HOUR;
    vi.spyOn(g as unknown as { alone: Alone }, "alone").mockImplementationOnce(async (_, run) => (await run(), Promise.reject(new Tell("It took too long."))));
    expect(await r()).toEqual({ at: clock.at, value: "x" });
  });
  test("a mistake of this program isn't hidden behind an old one", async () => {
    let fails = false;
    const { read: r, clock } = reads(() => {
      if (fails) throw new Error("a bug");
      return "x";
    });
    await r();
    fails = true;
    clock.at += HOUR;
    await expect(r()).rejects.toThrow("a bug");
  });
  test("whoever waited for the same doesn't ask again", async () => {
    const { kept } = memory();
    let last: Promise<unknown> = Promise.resolve();
    const g = new Gate(kept, async () => ({ status: 200, headers: {}, body: bytes("ok") }), (_, run) => {
      const next = last.then(run);
      last = next.catch(() => undefined);
      return next;
    });
    const load = vi.fn(async () => "x");
    const all = await Promise.all([1, 2, 3].map(() => g.read(HOST, "a", HOUR, load)));
    expect([all.map((r: Read<string>) => r.value), load.mock.calls.length]).toEqual([["x", "x", "x"], 1]);
  });
  test("what's new enough is told at once, also while the same host is being asked", async () => {
    const { kept } = memory();
    let busy = false;
    const g = new Gate(kept, vi.fn(), (_, run) => (busy ? new Promise(() => undefined) : run()));
    await g.read(HOST, "a", HOUR, async () => "x");
    busy = true;
    expect((await g.read(HOST, "a", HOUR, async () => "y")).value).toBe("x");
  });
  test("a question that has taken too long doesn't ask any more, also not for its next request, and says why; the next one does", async () => {
    const { gate: g, clock, send } = gate(() => ({}));
    const load = vi.fn(async () => "x");
    const WHY = "The archive of FMI's monitors wasn't asked this time: the answers before it took too long. Ask again in a minute.";
    const told = (ask: Promise<unknown>) => ask.then(String, (err: Error) => err.message);
    /** Its first request, and what it hears so much later */
    const later = (ms: number, next: () => Promise<unknown>) =>
      oneQuestion(async () => {
        await g.ask(HOST, `${URL_A}${ms}`, utf8);
        clock.at += ms;
        return told(next());
      });
    const queued = vi.spyOn(g as unknown as { alone: Alone }, "alone");
    expect(await later(PATIENCE, () => g.read(HOST, "a", HOUR, load))).toBe(WHY);
    // It doesn't even wait for its turn
    expect([load.mock.calls.length, queued.mock.calls.length]).toEqual([0, 0]);
    expect(await later(PATIENCE, () => g.ask(HOST, `${URL_A}b`, utf8))).toBe(WHY);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await later(PATIENCE - 1, async () => (await g.read(HOST, "a", HOUR, load)).value)).toBe("x");
    // What somebody else has read meanwhile is told all the same
    expect(await later(PATIENCE, async () => (await g.read(HOST, "a", HOUR, load)).value)).toBe("x");
    clock.at += HOUR;
    expect(await later(PATIENCE, async () => (await g.read(HOST, "a", HOUR, load)).old)).toBe(WHY);
    expect((await g.read(HOST, "a", HOUR, load)).value).toBe("x");
    expect(load).toHaveBeenCalledTimes(2);
  });
  // Cloudflare can end the part that asks (src/worker/relay.ts). That's no failure of the source
  test("nor for one that was lost on its way, once it has taken too long", async () => {
    const { kept } = memory(() => clock.at);
    const clock = { at: Date.parse(NOW) };
    const lost = (ms: number) => vi.fn<Send>(async (_, { again }) => ((clock.at += ms), again() ? { status: 200, headers: {}, body: bytes("ok") } : Promise.reject(new NoAnswer())));
    const ask = (ms: number) => oneQuestion(() => new Gate(kept, lost(ms), queues()).ask(HOST, URL_A, utf8)).then(String, (err: Error) => err.message);
    expect(await ask(PATIENCE - 1)).toBe("ok");
    expect(await ask(PATIENCE)).toBe("The archive of FMI's monitors wasn't asked this time: the answers before it took too long. Ask again in a minute.");
    expect(kept.get(`away ${HOST.id}`)).toBeUndefined();
    // Two for the first one, and one for the other
    expect(kept.get<number[]>(`times asked ${HOST.id}`)).toHaveLength(3);
  });
  test("or it says what trouble the next host is in, when it's in some", async () => {
    const { gate: g, clock, ask } = gate((url) => (url === URL_A ? new NoAnswer() : {}));
    const why = await ask();
    expect(why).toMatch(/^The archive of FMI's monitors didn't answer\. It's asked again after /);
    const said = await oneQuestion(async () => {
      await g.ask(HOSTS.file, "https://siirto.siitepoly.fi/a", utf8);
      clock.at += PATIENCE;
      return g.read(HOST, "a", HOUR, async () => "x").then(String, (err: Error) => err.message);
    });
    expect(said).toBe(why);
  });
  describe("while others are asked", () => {
    /** Each question reads this first, and then something more, when it has seconds left */
    const waiting = async (names: string[], answer: () => ReturnType<Send>, alone = queues()) => {
      vi.useFakeTimers({ now: Date.parse(NOW) });
      later(() => vi.useRealTimers());
      const heard: string[] = [];
      const g = new Gate(memory(Date.now).kept, async (url) => (heard.push(url), await new Promise((r) => setTimeout(r, 19_000)), answer()), alone);
      const start = Date.now();
      const seconds = () => (Date.now() - start) / 1000;
      const r = (name: string) => g.read(HOST, name, HOUR, () => g.ask(HOST, name, utf8)).then(({ value }) => value, (err: Error) => err.message);
      let done = false;
      const all = Promise.all(names.map((name) => oneQuestion(async () => ({ first: await r(name), at: seconds(), more: await r(`${name} more`), end: seconds() })))).finally(() => (done = true));
      while (!done) await vi.advanceTimersByTimeAsync(500);
      // On Cloudflare one that's left would keep the object awake, which the free plan counts
      return { all: await all, heard, timers: vi.getTimerCount() };
    };
    const ok = async () => ({ status: 200, headers: {}, body: bytes("ok") });
    const LATE = expect.stringMatching(/^The archive of FMI's monitors wasn't asked this time/);

    test("a question gets what another one brings, also after it would ask itself, and then doesn't wait for more", async () => {
      const { all, heard, timers } = await waiting(["one", "two", "two"], ok);
      expect(all.slice(1)).toEqual(Array(2).fill({ first: "ok", at: 38, more: LATE, end: 38 }));
      expect(heard).toEqual(["one", "two"]);
      expect(timers).toBe(0);
    });
    test("it hears why it took long when the host doesn't answer", async () => {
      const { all, heard } = await waiting(["one", "two"], () => Promise.reject(new NoAnswer()));
      for (const { first, more } of all) for (const said of [first, more]) expect(said).toMatch(/^The archive of FMI's monitors didn't answer\. It's asked again after /);
      expect(heard).toEqual(["one"]);
    });
    test("one whose turn never comes gives up after 45 seconds", async () => {
      const { all, timers } = await waiting(["one"], ok, () => new Promise(() => undefined));
      expect(all).toEqual([{ first: LATE, at: 45, more: LATE, end: 45 }]);
      expect(timers).toBe(0);
    });
    test("that's counted from its beginning, also when another host has taken a part of it", async () => {
      vi.useFakeTimers({ now: Date.parse(NOW) });
      later(() => vi.useRealTimers());
      const start = Date.now();
      const slow: Send = async () => (await new Promise((r) => setTimeout(r, 19_000)), ok());
      const g = new Gate(memory(Date.now).kept, slow, (name, run) => (name === HOST.id ? new Promise(() => undefined) : run()));
      const ended = oneQuestion(async () => {
        await g.read(HOSTS.file, "a", HOUR, () => g.ask(HOSTS.file, "a", utf8));
        return g.read(HOST, "b", HOUR, async () => "b").then(String, () => (Date.now() - start) / 1000);
      });
      await vi.advanceTimersByTimeAsync(70_000);
      expect(await ended).toBe(45);
    });
  });
  test("each host has its own queue, in the order they came, and a failure doesn't stop it", async () => {
    const [inTurn, done] = [queues(), [] as string[]];
    let go = (): void => undefined;
    const slow = inTurn("a", () => new Promise<void>((resolve) => (go = resolve)).then(() => Promise.reject(new Error("no"))));
    const rest = ["a", "a", "b"].map((host, i) => inTurn(host, async () => void done.push(`${host}${i}`)));
    await rest[2];
    expect(done).toEqual(["b2"]);
    go();
    await expect(slow).rejects.toThrow("no");
    await Promise.all(rest);
    expect(done).toEqual(["b2", "a0", "a1"]);
  });
  test("without room in the storage the answer is told all the same", async () => {
    const { kept } = memory();
    vi.spyOn(kept, "put").mockImplementation(() => {
      throw new Error("SQLITE_FULL");
    });
    expect((await new Gate(kept, vi.fn(), (_, run) => run()).read(HOST, "a", HOUR, async () => "x")).value).toBe("x");
  });
});

describe("the tools ask no more than they need", () => {
  test("a second question soon after makes no request, whichever tool it is", async () => {
    const { answers, hosts, clock } = await program(NOW);
    for (const asked of [{ place: "Helsinki" }, {}]) await Promise.all([answers.now(asked), answers.conifers(asked)]);
    const first = hosts.heard.length;
    clock.at += 2 * HOUR;
    for (const asked of [{ place: "Helsinki" }, {}]) await Promise.all([answers.now(asked), answers.conifers(asked)]);
    expect(hosts.heard).toHaveLength(first);
  });
  test("each source has its own time: the bulletin and the monitors 3 hours, the homepage and the model 6, the rest 12", async () => {
    const { answers, hosts, clock } = await program(NOW);
    hosts.bulletin.day = "2027-05-20";
    const ask = async () => {
      const before = hosts.heard.length;
      await answers.now({ place: "Helsinki" });
      await answers.conifers({ place: "Helsinki" });
      return hosts.asked.slice(before).sort();
    };
    await ask();
    const start = clock.at;
    const after = async (hours: number) => ((clock.at = start + hours * HOUR - 1), [await ask(), ((clock.at += 1), await ask())]);
    // As public.json says it to everybody, and SECURITY.md
    const said = [about.limits.en, about.limits.fi].map((text) => /(\d+) (?:hours|tunnin)\D+(\d+)\D+(\d+)\D+$/.exec(text)!.slice(1).map(Number));
    expect(said).toEqual([[3, 6, 12], [3, 6, 12]]);
    expect(readFileSync("SECURITY.md", "utf8")).toContain("It's read again after 3 to 12 hours");
    expect(await after(3)).toEqual([[], ["file", "monitor FI0038U"]]);
    // The file and the monitor were asked an hour less ago
    expect(await after(6)).toEqual([[], ["file", "homepage", "model", "monitor FI0038U"]]);
    expect((await after(12))[0]).not.toContain("sweden");
    expect((await ask())).toEqual([]);
    expect(hosts.asked.filter((a) => ["sweden", "past", "ahead"].includes(a)).sort()).toEqual(["ahead", "ahead", "past", "past", "sweden", "sweden", "sweden", "sweden"]);
  });
  test("at most 9 requests for a place, whatever fails, and 11 without one", async () => {
    for (const [asked, most] of [[{ place: "Helsinki" }, 9], [{}, 11]] as const) {
      const { answers, hosts } = await program(NOW);
      hosts.bulletin.day = "2027-05-01";
      hosts.instead = (h) => (h.path.startsWith("/plot-html/") ? { body: "no trace" } : undefined);
      await answers.conifers(asked);
      expect(hosts.heard.length).toBeLessThanOrEqual(most);
      expect(new Set(hosts.heard.map((h) => h.path)).size).toBe(hosts.heard.length);
    }
  });
  test("a host that never answers is waited for once, and holds up no other tool's answer for ever", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.instead = (h) => (h.host === MODEL ? "hang up" : undefined);
    await answers.now({ place: "Turku" });
    await answers.now({ place: "Oulu" });
    expect(hosts.asked.filter((a) => a === "model")).toHaveLength(1);
  });
  test("a slow archive hides no other source, and the monitors that weren't asked say so", async () => {
    const { ask, all, hosts } = timed(NOW, (host) => (host === THREDDS ? 9_000 : 0));
    hosts.behind = 1;
    const { usual } = hosts;
    hosts.usual = (h) => (h.host === EBAS ? { status: 500 } : usual.call(hosts, h));
    const [{ text, after }] = await all([ask("conifers", {})]) as [Awaited<ReturnType<typeof ask>>];
    expect(text).toContain("Measured in Kumpula, Helsinki, pine family");
    expect(text).toMatch(/\nThe monitor in Sammaltunturi, .+ couldn't be read\. The page with FMI's monitors answered with an error \(500\)\. .+ The archive of FMI's monitors wasn't asked this time: the answers before it took too long\. Ask again in a minute\.\n/);
    expect(text).toContain("Norkko's bulletin of 2 June.");
    expect(text).not.toContain("Another assistant");
    expect(after).toBe(27);
  });

  // Assistants give up after about a minute
  describe.each([
    ["never answer", undefined],
    ["take 9 seconds", 9_000],
    ["take 13 seconds", 13_000],
    ["take 19 seconds", 19_000],
  ])("when all sources %s", (_, ms) => {
    /** Each about another place */
    const places = (n: number) => Array.from({ length: n }, (_, i) => ({ latitude: 60.2 + i / 2, longitude: 25 }));
    test.each([1, 3, 8, 12])("each of %i different questions at once has its answer within 45 seconds", async (n) => {
      for (const tool of ["now", "conifers"]) {
        const { ask, all, hosts } = timed(NOW, () => ms);
        const said = await all([...places(n), {}].map((place) => ask(tool, place)));
        expect(Math.max(...said.map((s) => s.after))).toBeLessThanOrEqual(45);
        // And nobody waited for nothing: the first one has all that there was time for
        expect(said[0]!.text).toMatch(ms === undefined ? /didn't answer/ : tool === "now" ? /Model for the place you asked about, grains/ : /Measured in Kumpula, Helsinki/);
        expect(hosts.heard.length).toBeLessThanOrEqual(30);
      }
    });
    test("and so has each that comes while others wait", async () => {
      const { ask, all } = timed(NOW, () => ms);
      const said = await all(places(20).map((place, i) => new Promise((go) => setTimeout(go, i * 4_000)).then(() => ask(i % 2 ? "now" : "conifers", place))));
      expect(Math.max(...said.map((s) => s.after))).toBeLessThanOrEqual(45);
    });
  });
  test("what was asked, and a no, are still known after a restart", async () => {
    const file = join(temporaryFolder(), "kept.sqlite");
    const clock = { at: Date.parse(NOW) };
    const hosts = await new FakeHosts(() => clock.at).start();
    process.env["FAKE_HOSTS"] = hosts.url;
    later(() => (delete process.env["FAKE_HOSTS"], hosts.stop()));
    const run = async (work: (answers: Answers, kept: Kept) => Promise<void>) => {
      const { kept, close } = openKept(file, () => clock.at);
      await work(new Answers(new Gate(kept, send, (_, r) => r())), kept);
      close();
    };
    await run(async (answers) => void (await answers.now({})));
    hosts.instead = () => ({ status: 429 });
    await run(async (answers) => {
      expect(await answers.now({ place: "Oulu" })).toContain("turned this server's request away");
    });
    await run(async (answers, kept) => {
      expect(await answers.now({ place: "Vaasa" })).toContain("turned this server's request away");
      expect([kept.get<number[]>(`times asked ${FILE}`), kept.get<number[]>(`times asked ${MODEL}`)].map((t) => t?.length)).toEqual([1, 1]);
    });
    expect(hosts.asked).toEqual(["file", "model"]);
  });
});

describe("an answer", () => {
  const LIMITS = { ms: 50, bytes: 10, again: () => true };
  test("is taken whole or not at all: not one that's too long, too slow, or that breaks off", async () => {
    const of = (body: ConstructorParameters<typeof Response>[0], limits = LIMITS) => read(limits, async () => new Response(body, { status: 201, headers: { a: "b" } }));
    expect(await of("0123456789")).toMatchObject({ status: 201, headers: { a: "b" }, body: bytes("0123456789") });
    await expect(of("0123456789x")).rejects.toBeInstanceOf(NoAnswer);
    await expect(of(new ReadableStream({ start: (c) => c.enqueue(bytes("0")) }))).rejects.toBeInstanceOf(NoAnswer);
    await expect(of(new ReadableStream({ start: (c) => (c.enqueue(bytes("0")), c.error(new Error("gone"))) }))).rejects.toBeInstanceOf(NoAnswer);
    await expect(read(LIMITS, async () => undefined)).rejects.toBeInstanceOf(NoAnswer);
  });
  test("without a body is an answer too, and leaves nothing running", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    expect(await read(LIMITS, async (s) => ((signal = s), new Response(null, { status: 404 })))).toMatchObject({ status: 404, body: new Uint8Array() });
    expect([vi.getTimerCount(), signal!.aborted]).toEqual([0, true]);
    vi.useRealTimers();
  });
  test("a mistake of this program is one, and never told as a source's failure", async () => {
    const answers = (bad: string) => new Answers(new Gate(memory(() => Date.parse(NOW)).kept, async (url) => {
      if (url.includes(bad)) throw new Error("a bug");
      return { status: 404, headers: {}, body: new Uint8Array() };
    }, (_, run) => run()));
    for (const bad of [FILE, `//${HOMEPAGE}`, EBAS, THREDDS, SWEDEN, PAST]) await expect(answers(bad).conifers({ place: "Helsinki" }), bad).rejects.toThrow("a bug");
    await expect(answers(MODEL).now({ place: "Helsinki" })).rejects.toThrow("a bug");
  });
  test("is asked for by this program's own name, without anything personal, and isn't followed elsewhere", async () => {
    const { answers, hosts } = await program(NOW);
    hosts.instead = (h) => (h.host === FILE ? { status: 301, headers: { Location: `${hosts.url}/elsewhere` } } : undefined);
    await answers.now({ latitude: 62.24, longitude: 25.75 });
    for (const h of hosts.heard) {
      expect(h.headers["user-agent"]).toMatch(/^fi-pollen-mcp-app\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/chenhunghan\/fi-pollen-mcp-app\)$/);
      expect(h.headers["accept"]).toBe("*/*");
      for (const name of ["origin", "referer", "cookie", "from"]) expect(h.headers).not.toHaveProperty(name);
      expect(h.path).not.toContain("elsewhere");
    }
  });
});
