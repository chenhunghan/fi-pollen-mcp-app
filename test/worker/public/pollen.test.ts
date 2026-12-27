/** What's only this project's in its public server: the same tools and answers as a person's own, and what one caller with many places leaves for the others. */
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, test } from "vitest";
import about from "../../../public.json" with { type: "json" };
import { Gate, HOSTS, PATIENCE } from "../../../src/data/gate.ts";
import { KEPT, serverOver, SOURCES } from "../../../src/public/own.ts";
import { askingFor, groupOf, SharedKept, turns } from "../../../src/public/sharing.ts";
import { AHEAD, EBAS, FILE, HOMEPAGE, MODEL, PAST, SWEDEN, THREDDS } from "../../emulator/hosts.ts";
import { call, computer } from "../../support/computer.ts";
import { publicServer } from "../../support/public.ts";
import { memory, onDisk, timed } from "../../support/setup.ts";

const JUNE = "2027-06-02T10:00:00+03:00";
const PLACES = ["Turku", "Helsinki", "Imatra", "Kuopio", "Vaasa", "Oulu", "Rovaniemi", "Utsjoki"];
/** Each in another square of the model's */
const spot = (i: number) => ({ latitude: 61 + Math.floor(i / 50) / 10, longitude: 23 + (i % 50) / 10 });
const QUESTIONS: [string, Record<string, unknown>][] = [["now", {}], ["now", { place: "Oulu" }], ["now", spot(7)], ["now", { place: "Paris" }], ["conifers", {}], ["conifers", { place: "Vaasa" }], ["conifers", spot(7)], ["usual_season", {}], ["usual_season", { plant: "hazel" }]];

/** The public server's parts, with a clock that runs as fast as it can */
const parts = (takes: (host: string) => number | undefined = () => 0) => {
  const { database } = memory();
  const at = timed(JUNE, takes, (send) => {
    const gate = new Gate(new SharedKept(database, undefined, Date.now), send, turns());
    serverOver(gate);
    return gate;
  });
  return { ...at, ask: (caller: string, name: string, args: object) => askingFor(caller, () => at.ask(name, args)), heard: (host: string) => at.hosts.heard.filter((h) => h.host === host).length };
};
/** Each in another of the 64 groups */
const CALLERS = Array.from({ length: 250 }, (_, i) => `198.51.100.${i}`).filter((a, i, all) => all.findIndex((b) => groupOf(b) === groupOf(a)) === i);

test("has the same tools as a person's own server, and gives the same answers", async () => {
  const [here, at] = [await computer(), await publicServer()];
  const [mine, theirs] = [await here.assistant(), await at.assistant()];
  expect((await theirs.listTools()).tools).toEqual((await mine.listTools()).tools);
  expect(theirs.getInstructions()).toBe(mine.getInstructions());
  const answers = async (client: Client) => {
    const all: string[] = [];
    for (const [name, args] of QUESTIONS) all.push(await call(client, name, args));
    return all;
  };
  const all = await answers(theirs);
  expect(all).toEqual(await answers(mine));
  expect(all.filter((text) => text.includes("Turun yliopiston siitepölytiedotus (Norkko, https://norkko.fi/)")).length).toBeGreaterThanOrEqual(3);
  // The words on its page are the server's too
  expect(theirs.getServerVersion()!.title).toBe(about.title.en);
});

test("one caller with many places leaves a part of the model for the others, also after the server has ended, and everybody has Norkko's bulletin", async () => {
  const at = await publicServer();
  const model = SOURCES.find(({ id }) => id === MODEL)!;
  let greedy = await at.assistant("192.0.2.1");
  const said: string[] = [];
  for (let i = 0; i <= model.most / 2; i++) said.push(await call(greedy, "now", spot(i)));
  for (const text of said.slice(0, -1)) expect(text).toContain("Model for the place you asked about, grains/m³ a day");
  const no = /\nModel for the place you asked about: not known\. Open-Meteo's pollen model is asked at most 60 times an hour\. Your assistant's internet address, and addresses counted together with yours, have used their share, and the rest is for others\. Ask again after \d\d:\d\d\.\n/;
  expect(said.at(-1)).toMatch(no);
  expect(said.at(-1)).toContain("birch moderate");
  expect(at.hosts.heard.filter((h) => h.host === MODEL)).toHaveLength(30);

  await at.evict();
  greedy = await at.assistant("192.0.2.1");
  expect(await call(greedy, "now", spot(50))).toMatch(no);
  const other = await at.assistant("198.51.100.7");
  expect(await call(other, "now", spot(50))).toContain("Model for the place you asked about, grains/m³ a day");
  // Then it's there for everyone, also for who's in the same square
  expect(await call(greedy, "now", spot(50))).toContain("Model for the place you asked about, grains/m³ a day");
  const { latitude, longitude } = spot(50);
  expect(await call(greedy, "now", { latitude: latitude + 0.04, longitude: longitude - 0.04 })).toContain("Model for the place you asked about, grains/m³ a day");
  expect(at.hosts.heard.filter((h) => h.host === MODEL)).toHaveLength(31);
  expect(at.hosts.heard.filter((h) => h.host === FILE)).toHaveLength(1);
});

describe("the sources' hours", () => {
  test("what's alike for everybody fits into one, so the first who asks has all of it, and so has everyone else", async () => {
    const { ask, all, heard } = parts();
    const answers: string[] = [];
    for (const caller of CALLERS.slice(0, 2)) for (const place of [undefined, ...PLACES]) for (const name of ["now", "conifers"]) answers.push(...(await all([ask(caller, name, place ? { place } : {})])).map(({ text }) => text));
    for (const text of answers) expect(text).not.toMatch(/couldn't be read|not known today|used their share|times in the last hour|Ask again/);
    // Two readings of each, as when it's read again within the hour, would still fit
    expect(Object.fromEntries([FILE, HOMEPAGE, EBAS, THREDDS, SWEDEN].map((host) => [host, heard(host)]))).toEqual({ [FILE]: 1, [HOMEPAGE]: 0, [EBAS]: 3, [THREDDS]: 0, [SWEDEN]: 8 });
    for (const { id, alike } of SOURCES) expect([id, alike]).toEqual([id, ![MODEL, PAST, AHEAD].includes(id)]);
  });

  test("Open-Meteo is asked for more places than by one person, and at most 2,880 times a day, whoever asks", async () => {
    const { ask, all, heard } = parts();
    let i = 0;
    for (const caller of CALLERS.slice(0, 9)) for (let n = 0; n < 35; n++) for (const name of ["now", "conifers"]) await all([ask(caller, name, spot(i++))]);
    expect([MODEL, PAST, AHEAD].map(heard)).toEqual([60, 30, 30]);
    // A person's own server asks as before
    expect([HOSTS.model.most, HOSTS.past.most, HOSTS.ahead.most]).toEqual([20, 20, 20]);
    const { text } = (await all([ask("a new one", "now", spot(999))]))[0]!;
    expect(text).toContain("Open-Meteo's pollen model has been asked 60 times in the last hour, the most this server does.");
    // 10,000 a day are free for everybody together, and each of these counts as one
    expect(24 * (60 + 30 + 30)).toBe(2_880);
  });
});

describe("when many ask at once", () => {
  test.each([3_000, 19_000, undefined])("and each source takes %s ms, every question ends in time, and nobody is left out for somebody else's questions", async (ms) => {
    const { ask, all } = parts(() => ms);
    const [greedy, ...others] = CALLERS.slice(0, 7);
    const answers = await all([
      ...Array.from({ length: 12 }, (_, i) => ask(greedy!, i % 2 ? "now" : "conifers", spot(i))),
      ...others.map((caller, i) => ask(caller, "now", spot(100 + i))),
    ]);
    for (const { after } of answers) expect(after).toBeLessThanOrEqual((PATIENCE + 20_000) / 1000);
    if (ms) for (const { text } of answers.slice(12)) expect(text).toContain("birch moderate");
    // Of 19 seconds each there would be time for two: both the greedy one's, which came first
    if (ms === 3_000) expect(answers.slice(12).filter(({ text }) => text.includes("Model for the place you asked about, grains"))).toHaveLength(6);
  });
});

test("what's kept shows the area, as the page says, but never the place that was asked about", async () => {
  const at = await publicServer();
  await call(await at.assistant("192.0.2.1"), "now", { latitude: 62.2437, longitude: 25.7561 });
  expect(at.hosts.heard.find((h) => h.host === MODEL)!.path).toContain("latitude=62.2&longitude=25.8&");
  await at.mf.dispose();
  const saved = onDisk(at.folder);
  expect(saved).toContain(`${MODEL} 62.2 25.8`);
  for (const finer of ["62.24", "25.75", "25.76"]) expect(saved).not.toContain(finer);
  // A tenth of a degree is 11 km to the north, and from Hanko to Utsjoki 6 to 4 to the east
  const east = [59.8, 70].map((latitude) => Math.round(11.12 * Math.cos((latitude * Math.PI) / 180)));
  expect(east).toEqual([6, 4]);
  expect([KEPT.en, KEPT.fi]).toEqual([expect.stringContaining("about 5 by 11 kilometres"), expect.stringContaining("noin 5 × 11 kilometrin")]);
});
