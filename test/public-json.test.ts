/** public.json: how the public server describes itself, to its own pages and to whoever lists it. */
import { readFileSync } from "node:fs";
import { Ajv } from "@modelcontextprotocol/server/validators/ajv";
import { describe, expect, test } from "vitest";
import about from "../public.json" with { type: "json" };
import schema from "../public.schema.json" with { type: "json" };
import { FRESH_DAYS } from "../src/data/norkko.ts";
import { PLACES } from "../src/places.ts";
import { everywhere, type FakeHosts, FILE, HOMEPAGE, type Instead } from "./emulator/hosts.ts";
import { program } from "./support/setup.ts";

const valid = new Ajv({ strict: false }).compile(schema);

test("is as its schema says, which misses nothing", () => {
  expect(valid(about), JSON.stringify(valid.errors)).toBe(true);
  for (const field of schema.required) expect(valid({ ...about, [field]: undefined }), field).toBe(false);
  for (const wrong of [
    { description: { ...about.description, fi: "x".repeat(101) } },
    { description: { en: "Only one language" } },
    { subdomain: "pollen" },
    { examples: { ...about.examples, en: about.examples.en.slice(0, 1) } },
    { sources: [{ ...about.sources[0], licence: undefined }] },
    { check: { ...about.check, expect: [] } },
  ]) expect(valid({ ...about, ...wrong }), JSON.stringify(wrong)).toBe(false);
});

test("knows nothing of where it's listed, and says what each source allows", () => {
  const text = JSON.stringify(about);
  const hosts = new Set((text.match(/https?:\/\/[^\s")]+/g) ?? []).map((url) => new URL(url).host));
  expect(hosts).toEqual(new Set([...about.sources.map((source) => new URL(source.url).host), "creativecommons.org"]));
  const [norkko, ...others] = about.sources;
  expect(norkko!.licence.en).toMatch(/^Norkko states no licence\./);
  expect(norkko!.licence.fi).toMatch(/^Norkko ei ilmoita lisenssiä\./);
  const known = readFileSync("docs/sources.md", "utf8");
  for (const { name, licence } of others) for (const all of [licence.en, licence.fi]) {
    const [said] = /^CC BY(-SA)? 4\.0 \(/.exec(all) ?? [];
    expect(said, name).toBeDefined();
    expect(known).toContain(said!.slice(0, -2));
  }
  // With coordinates any place in Finland is near one of the 8
  expect(about.places).toEqual([]);
  expect([about.about.en, about.about.fi]).toEqual([expect.stringContaining(`for ${PLACES.length} places`), expect.stringContaining(`joka kattaa ${PLACES.length} paikkakuntaa`)]);
});

describe("the question that shows whether it works", () => {
  const { check } = about;
  /** In a program that has asked nothing yet */
  async function answered(now: string, change: (hosts: FakeHosts) => void = () => undefined): Promise<boolean> {
    const { hosts, answers } = await program(now);
    change(hosts);
    const text = await answers.now(check.arguments).catch((err: Error) => err.message);
    return check.expect.every((said) => text.includes(said));
  }
  const all = (instead: Instead | "hang up", ...of: string[]) => (hosts: FakeHosts) => (hosts.instead = ({ host }) => (of.includes(host) ? instead : undefined));
  /** Anything that isn't Norkko's */
  const others = (instead: Instead | "hang up") => (hosts: FakeHosts) => (hosts.instead = ({ host }) => ([FILE, HOMEPAGE].includes(host) ? undefined : instead));

  test("is a tool's, about one of Norkko's places", () => {
    expect(check.tool).toBe("pollen_now");
    expect(PLACES.map(({ name }) => name)).toContain(check.arguments.place);
  });

  test.each(["2027-04-30T08:00:00+03:00", "2027-05-01T12:00:00+03:00", "2027-07-18T15:00:00+03:00", "2027-09-30T23:59:00+03:00"])("is answered at %s, also when nothing blooms or Open-Meteo is away", async (now) => {
    expect(await answered(now)).toBe(true);
    expect(await answered(now, (hosts) => Object.assign(hosts.bulletin, { now: everywhere(""), next: everywhere("") }))).toBe(true);
    expect(await answered(now, others("hang up"))).toBe(true);
    expect(await answered(now, all("hang up", HOMEPAGE))).toBe(true);
  });

  // Norkko's newest is months old then
  test.each(["2026-12-24T18:00:00+02:00", "2027-01-01T00:00:00+02:00", "2027-02-28T09:00:00+02:00"])("is answered at %s, with the last bulletin of autumn", async (now) => {
    for (const codes of ["", "P"]) {
      const autumn = (hosts: FakeHosts) => void Object.assign(hosts.bulletin, { day: "2026-09-18", now: everywhere(codes), next: everywhere(codes), nextDays: "19.09.2026 - 21.09.2026" });
      expect(await answered(now, autumn)).toBe(true);
      const { hosts, answers } = await program(now);
      autumn(hosts);
      expect(await answers.now(check.arguments)).toMatch(codes ? /^Norkko's newest bulletin is of .*: not today's situation\.\n/ : /^Norkko's newest bulletin is of .*: not today's situation\. From October to February that's usual\. That isn't “no pollen”/);
    }
    expect(FRESH_DAYS).toBeLessThan(30);
  });

  test.each<[string, Instead | "hang up"]>([
    ["nothing", "hang up"],
    ["a refusal", { status: 403 }],
    ["too many questions", { status: 429 }],
    ["an error", { status: 500 }],
    ["no such page", { status: 404 }],
    ["a web page", { body: "<html>Huoltokatko</html>" }],
    ["another form", { body: "TILANNE\r\nei tietoja" }],
  ])("isn't, when Norkko answers with %s", async (_, instead) => {
    expect(await answered("2027-05-10T08:00:00+03:00", all(instead, FILE))).toBe(false);
    expect(await answered("2027-05-10T08:00:00+03:00", all(instead, FILE, HOMEPAGE))).toBe(false);
  });
});
