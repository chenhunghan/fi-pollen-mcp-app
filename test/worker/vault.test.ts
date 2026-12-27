/** What keeps others out, with a clock of the test's own. In Node.js, where the same SQLite and crypto are. */
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test, vi } from "vitest";
import { Kept } from "../../src/kept.ts";
import { type Env, mine, newKey } from "../../src/worker/env.ts";
import { Keys, same } from "../../src/worker/keys.ts";
import { Pollen } from "../../src/worker/object.ts";
import { LIMITS, Vault } from "../../src/worker/vault.ts";
import { network } from "../../src/worker/address.ts";
import { ours } from "../../src/worker/view.ts";
import { later, memory } from "../support/setup.ts";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const KEYS = new Keys("k".repeat(32));
const HOUR = 3_600_000;

function vault(pin: string | undefined = "246813") {
  const clock = { now: 1_800_000_000_000 };
  // The same storage as a computer's, with the Worker's own way to hide what's in it
  const { database: db } = memory(() => clock.now);
  const kept = new Kept(db, KEYS, () => clock.now);
  const make = (own = pin) => new Vault(kept, KEYS, own);
  return { clock, make, kept, vault: make(), saved: () => JSON.stringify(db.all("SELECT * FROM kept")) };
}

describe("the PIN", () => {
  test("six characters are enough, fewer are like none", () => {
    expect(vault("123456").vault.checkPin("123456", "a")).toEqual({ ok: true });
    for (const pin of ["12345", ""]) expect(vault(pin).vault.checkPin(pin, "a")).toEqual({ ok: false, why: "unset" });
  });

  test("five wrong ones close it for that address for 15 minutes, also for the right one", () => {
    const { vault: v, clock } = vault();
    for (let i = 1; i < LIMITS.wrong; i++) expect(v.checkPin("0", "a")).toEqual({ ok: false, why: "wrong" });
    expect(v.checkPin("0", "a")).toMatchObject({ why: "locked" });
    expect(v.checkPin("246813", "a")).toEqual({ ok: false, why: "locked", waitMs: LIMITS.waitMs });
    expect(v.checkPin("246813", "b")).toEqual({ ok: true });
    clock.now += LIMITS.waitMs + 1;
    expect(v.checkPin("246813", "a")).toEqual({ ok: true });
  });

  test("guesses from many addresses run out too, and a new PIN starts over", () => {
    const { vault: v, make } = vault();
    for (let i = 0; i < LIMITS.wrongPerDay; i++) v.checkPin("0", `address ${i}`);
    expect(v.checkPin("246813", "the owner's")).toEqual({ ok: false, why: "locked-for-all", waitMs: 24 * HOUR });
    expect(make("864297").checkPin("864297", "the owner's")).toEqual({ ok: true });
    const again = vault();
    for (let i = 0; i < LIMITS.wrongPerDay; i++) again.vault.checkPin("0", `address ${i}`);
    again.clock.now += 24 * HOUR + 1;
    expect(again.vault.checkPin("246813", "the owner's")).toEqual({ ok: true });
  });

  test("each wrong one counts for a day of its own, and the right one starts that address over", () => {
    const { vault: v, clock } = vault();
    v.checkPin("0", "early");
    clock.now += 23 * HOUR;
    for (let i = 1; i < LIMITS.wrongPerDay; i++) v.checkPin("0", `address ${i}`);
    // Until the first of them is a day old
    expect(v.checkPin("246813", "the owner's")).toEqual({ ok: false, why: "locked-for-all", waitMs: HOUR });
    clock.now += HOUR;
    expect(v.checkPin("246813", "the owner's")).toEqual({ ok: true });

    const other = vault().vault;
    for (let round = 0; round < 3; round++) {
      for (let i = 1; i < LIMITS.wrong; i++) expect(other.checkPin("0", "a")).toEqual({ ok: false, why: "wrong" });
      expect(other.checkPin("246813", "a")).toEqual({ ok: true });
    }
  });

  test("a new one closes the settings in every browser, the first one and the same one don't", () => {
    const { vault: v, make } = vault();
    v.checkPin("246813", "a");
    make().checkPin("246813", "a");
    expect(v.settingsRound()).toBe(0);
    make("864297").checkPin("864297", "a");
    expect(v.settingsRound()).toBe(1);
    v.closeSettings();
    expect(v.settingsRound()).toBe(2);
  });

  test("a new one lets no assistant back in, and starts over only the wrong tries", () => {
    const { vault: v, make } = vault();
    for (let i = 0; i < LIMITS.wrong; i++) v.checkPin("0", "a");
    v.disconnect("gone");
    const changed = make("864297");
    expect(changed.checkPin("864297", "a")).toEqual({ ok: true });
    expect([changed.isDisconnected("gone"), changed.isDisconnected("another")]).toEqual([true, false]);
  });

  test("isn't in the storage, not even as something it could be found from", () => {
    const { vault: v, kept, saved } = vault();
    v.checkPin("246813", "a");
    expect(kept.get("pin")).toBe(KEYS.fingerprint("246813"));
    expect(new Keys("l".repeat(32)).fingerprint("246813")).not.toBe(KEYS.fingerprint("246813"));
    expect(saved()).not.toContain(KEYS.fingerprint("246813"));
    expect(saved()).not.toContain("246813\"");
  });
});

describe("an assistant on its way in", () => {
  const what = { request: { clientId: "c" }, who: { name: "Test", host: "h", ownComputer: false }, browser: "mine" } as unknown as Parameters<Vault["connecting"]>[0];
  test("belongs to one browser, ends after 15 minutes, and is let in once", () => {
    const { vault: v, clock, saved } = vault();
    const id = v.connecting(what);
    expect(saved()).not.toContain("Test");
    expect(v.connection(id, "another")).toBeUndefined();
    expect(v.connection(id, "mine")).toEqual(what);
    expect([v.connected(id), v.connected(id)]).toEqual([true, false]);
    const late = v.connecting(what);
    clock.now += LIMITS.connectMs + 1;
    expect([v.connection(late, "mine"), v.connected(late)]).toEqual([undefined, false]);
  });
  test("a limit counts nothing when another one is full", () => {
    const { kept, clock } = vault();
    const [one, all] = [{ what: "a", most: 1, ms: HOUR }, { what: "all", most: 2, ms: HOUR }];
    expect(kept.allow(one, all)).toEqual({ ok: true });
    for (let i = 0; i < 5; i++) expect(kept.allow(one, all)).toEqual({ ok: false, waitMs: HOUR });
    expect(kept.allow({ ...one, what: "b" }, all)).toEqual({ ok: true });
    clock.now += HOUR + 1;
    expect(kept.allow(one, all)).toEqual({ ok: true });
  });
  test("a limit holds for any stretch of time, not only from the first one on", () => {
    const { kept, clock } = vault();
    const hourly = { what: "a", most: 3, ms: HOUR };
    const after = (minutes: number) => ((clock.now += minutes * 60_000), kept.allow(hourly));
    expect([after(0), after(58), after(1)]).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    // Only the first is an hour old by then
    expect([after(1), after(0)]).toEqual([{ ok: true }, { ok: false, waitMs: 58 * 60_000 }]);
    expect([after(57), after(1), after(0)]).toEqual([{ ok: false, waitMs: 60_000 }, { ok: true }, { ok: false, waitMs: 60_000 }]);
  });
  test("what the version before counted in another form is no trouble", () => {
    const { kept } = vault();
    kept.put("limit a", { count: 1, until: kept.now() + HOUR }, HOUR);
    expect(kept.allow({ what: "a", most: 1, ms: HOUR })).toEqual({ ok: true });
  });
});

describe("what's kept", () => {
  test("goes when its time is over, also when nobody asks for it again", () => {
    const { kept, clock, saved } = vault();
    kept.put("where 60.2 24.9", 1, HOUR);
    clock.now += HOUR;
    expect(kept.get("where 60.2 24.9")).toBeUndefined();
    kept.put("other", 1);
    expect(saved()).toContain("other");
    expect(saved()).not.toContain("60.2");
  });
  test("two places never share a row", () => {
    const { kept } = vault();
    expect(kept.named("near", "6", "12")).not.toBe(kept.named("near", "61", "2"));
  });
});

describe("keys", () => {
  test("a new one is 32 random bytes", () => {
    expect(newKey()).toMatch(/^[0-9a-f]{64}$/);
    expect(newKey()).not.toBe(newKey());
  });
  test("what's sealed opens only under the same name, with the same key, and unchanged", () => {
    const sealed = KEYS.seal("stops", "secret");
    expect(KEYS.open("stops", sealed)).toBe("secret");
    expect(KEYS.open("pass", sealed)).toBeUndefined();
    expect(new Keys("l".repeat(32)).open("stops", sealed)).toBeUndefined();
    expect(KEYS.open("stops", `${sealed.startsWith("A") ? "B" : "A"}${sealed.slice(1)}`)).toBeUndefined();
    expect(KEYS.open("stops", "")).toBeUndefined();
    expect(KEYS.seal("stops", "secret")).not.toBe(sealed);
  });
  test("a signed value is taken only for what it was signed for", () => {
    const signed = KEYS.sign("settings", { round: 1 });
    expect(KEYS.verify("settings", signed)).toEqual({ round: 1 });
    expect(KEYS.verify("other", signed)).toBeUndefined();
    const other = `${Buffer.from('{"round":2}').toString("base64url")}.${signed.split(".")[1]}`;
    expect(KEYS.verify("settings", other)).toBeUndefined();
    // The same words for another purpose are another signature
    expect(new Set([KEYS.mask("x"), KEYS.fingerprint("x"), KEYS.sign("", "x").split(".")[1]]).size).toBe(3);
    expect([same("a", "a"), same("a", "ab"), same("", "a")]).toEqual([true, false, false]);
  });
});

test("one connection counts as one address", () => {
  expect(network("192.0.2.7")).toBe("192.0.2.7");
  expect(network("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
  expect(network("2001:DB8:0001:2::9")).toBe("2001:db8:1:2");
  expect(network("2001:db8::9")).toBe("2001:db8:0:0");
  expect(network("::ffff:192.0.2.7")).toBe("192.0.2.7");
  expect(network("1::3:4:5:6:7:8")).toBe("1:0:3:4");
  expect(network("::2:3:4:5:6:7:8")).toBe("0:2:3:4");
  expect(network("1:2:3:4:5:6:7::")).toBe("1:2:3:4");
  expect(network("::1")).toBe("0:0:0:0");
});

test("a form is taken only from this server's own pages", () => {
  const from = (headers: Record<string, string>) => ours(new Request("https://a.example/settings", { method: "POST", headers }));
  expect(from({ Origin: "https://a.example" })).toBe(true);
  expect(from({ Origin: "https://b.example" })).toBe(false);
  expect(from({ Origin: "null" })).toBe(false);
  expect(from({})).toBe(false);
  expect(from({ "Sec-Fetch-Site": "same-origin" })).toBe(true);
  expect(from({ "Sec-Fetch-Site": "same-site" })).toBe(false);
});

// Another name would be a new, empty object: the PIN tries and the assistants of people's copies are in this one
test("the object has the name that copies have, and is made inside the EU or not at all", () => {
  const of = (jurisdiction: (where: string) => unknown) => ({ POLLEN: { jurisdiction, idFromName: (name: string) => name, get: (name: string) => `anywhere: ${name}` } }) as unknown as Env;
  expect(mine(of((where) => ({ idFromName: (name: string) => name, get: (name: string) => `${where}: ${name}` })))).toBe("eu: owner");
  const fails = (message: string) => () => {
    throw new Error(message);
  };
  // Only the runtime on a developer's computer says this
  expect(mine(of(fails("Jurisdiction restrictions are not implemented in workerd.")))).toBe("anywhere: owner");
  expect(() => mine(of(fails("Something else")))).toThrow("Something else");
});

test("a key that couldn't be had once is asked for again the next time", async () => {
  const madeKey = vi.fn(async () => "k".repeat(32)).mockRejectedValueOnce(new Error("not now"));
  const env = { OWNER_PIN: "246813", POLLEN: { jurisdiction: () => env.POLLEN, idFromName: (name: string) => name, get: () => ({ madeKey }) } } as unknown as Env;
  const db = new DatabaseSync(":memory:");
  later(() => db.close());
  const storage = { sql: { exec: (sql: string, ...values: string[]) => ({ toArray: () => db.prepare(sql).all(...values) }) }, transactionSync: (work: () => unknown) => work() };
  const object = new Pollen({ storage } as unknown as DurableObjectState, env);
  await expect(object.checkPin("246813", "192.0.2.7")).rejects.toThrow("not now");
  expect(await object.checkPin("246813", "192.0.2.7")).toEqual({ ok: true });
});
