/** How often the sources are asked, what happens when one says no, and what's kept: with a clock that the test moves. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { Answers } from "../src/answers.ts";
import { type Alone, Gate, HOST_IDS, HOSTS, PATIENCE, queues, type Read, utf8 } from "../src/data/gate.ts";
import { type Answer, NoAnswer, read, send, type Send } from "../src/data/send.ts";
import { Kept } from "../src/kept.ts";
import { openKept } from "../src/local/files.ts";
import { Tell } from "../src/tell.ts";
import { AHEAD, EBAS, FakeHosts, FILE, HOMEPAGE, MODEL, PAST, SWEDEN, THREDDS } from "./emulator/hosts.ts";
import { later, memory, program, temporaryFolder } from "./support/setup.ts";

const NOW = "2027-06-02T10:00:00+03:00";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const bytes = (text: string) => new TextEncoder().encode(text);
const HOST = HOSTS.sweden;
const URL_A = "https://api.pollenrapporten.se/a";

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
    ["silence", new NoAnswer(), "Sweden's pollen service didn't answer.", 2],
    ["500", { status: 500 }, "Sweden's pollen service answered with an error (500).", 2],
    ["403", { status: 403 }, "Sweden's pollen service turned this server's request away.", 60],
    ["429", { status: 429 }, "Sweden's pollen service turned this server's request away.", 15],
    ["429 for longer", { status: 429, headers: { "retry-after": "7200" } }, "Sweden's pollen service turned this server's request away.", 120],
    ["429 until a time", { status: 429, headers: { "retry-after": "Wed, 02 Jun 2027 08:00:00 GMT" } }, "Sweden's pollen service turned this server's request away.", 60],
    ["429 for less than we wait", { status: 429, headers: { "retry-after": "1" } }, "Sweden's pollen service turned this server's request away.", 15],
    ["429 for a year", { status: 429, headers: { "retry-after": "31536000" } }, "Sweden's pollen service turned this server's request away.", 24 * 60],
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
    expect(await ask(URL_A)).toBe(`Sweden's pollen service ${said}. It's asked again after 10:02.`);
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
      await expect(g.ask(HOST, URL_A, utf8), how).rejects.toThrow(`Sweden's pollen service turned this server's request away. It's asked again after ${until}.`);
    }
    // Nobody reads it, so it isn't left open
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  test("a mistake of this program isn't told as the host's", async () => {
    const { ask, kept } = gate(() => new Error("a bug"));
    await expect(ask()).rejects.toThrow("a bug");
    expect(kept.get(`away ${HOST.id}`)).toBeUndefined();
  });
  test("what a reader throws isn't told: it could hold a part of the answer", async () => {
    const { gate: g } = gate(() => ({}));
    await expect(g.ask(HOST, URL_A, () => { throw new Error("secret part"); })).rejects.toThrow(/^Sweden's pollen service answered in a form that this server doesn't know\. It's asked again after 10:02\.$/);
  });
});

describe("the most requests in an hour", () => {
  test("hold for each host by itself, and the time that's told is true", async () => {
    const { ask, clock, send, gate: g } = gate(() => ({}));
    for (let i = 0; i < HOST.most; i++) expect(await ask(`${URL_A}${i}`)).toBe("ok");
    clock.at += 10 * MINUTE;
    expect(await ask()).toBe("Sweden's pollen service has been asked 12 times in the last hour, the most this server does. It can go on after 11:00.");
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
  test("whoever waited too long for its turn doesn't ask, and says why; the next question does", async () => {
    const { gate: g, clock } = gate(() => ({}));
    const load = vi.fn(async () => "x");
    const since = clock.at - PATIENCE;
    await expect(g.read(HOST, "a", HOUR, load, since)).rejects.toThrow(/^Sweden's pollen service wasn't asked this time: the answers before it took too long\. Ask again in a minute\.$/);
    expect(load).not.toHaveBeenCalled();
    expect((await g.read(HOST, "a", HOUR, load, since + 1)).value).toBe("x");
    // What somebody else has read meanwhile is told all the same
    expect((await g.read(HOST, "a", HOUR, load, since)).value).toBe("x");
    clock.at += HOUR;
    expect((await g.read(HOST, "a", HOUR, load, clock.at - PATIENCE)).old).toContain("wasn't asked this time");
    expect((await g.read(HOST, "a", HOUR, load)).value).toBe("x");
    expect(load).toHaveBeenCalledTimes(2);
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
  test("a slow archive costs about a minute, hides no other source, and the monitors that weren't asked say so", async () => {
    const { answers, hosts, clock } = await program(NOW);
    const start = clock.at;
    hosts.behind = 1;
    hosts.instead = (h) => {
      if (h.host === THREDDS) clock.at += 17_000;
      return h.host === EBAS ? { status: 500 } : undefined;
    };
    const text = await answers.conifers({});
    expect(text).toContain("Measured in Kumpula, Helsinki, pine family");
    expect(text).toMatch(/\nThe monitor in Sammaltunturi, .+ couldn't be read\. The page with FMI's monitors answered with an error \(500\)\. .+ The archive of FMI's monitors wasn't asked this time: the answers before it took too long\. Ask again in a minute\.\n/);
    expect(text).not.toContain("Another assistant");
    expect(clock.at - start).toBe(4 * 17_000);
    // The time is the question's, also when it went from the page on to the archive
    const other = await program(NOW);
    other.hosts.instead = (h) => (h.host === EBAS ? ((other.clock.at += PATIENCE), { status: 500 }) : undefined);
    expect(await other.answers.conifers({ place: "Helsinki" })).toContain("The archive of FMI's monitors wasn't asked this time");
    expect(other.hosts.asked.filter((a) => a.startsWith("length"))).toEqual([]);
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
