/** Requests to the sources leave from the Worker's `fetch` handler, which is in Finland, and not from the object. */
import { request } from "node:http";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type Alone, Gate, HOSTS, utf8 } from "../../src/data/gate.ts";
import { NoAnswer } from "../../src/data/send.ts";
import type { Env } from "../../src/worker/env.ts";
import { type Relay, relayed, through, visit } from "../../src/worker/relay.ts";
import { FILE, HOMEPAGE } from "../emulator/hosts.ts";
import { call } from "../support/computer.ts";
import { server } from "../support/server.ts";
import { memory, until } from "../support/setup.ts";

const { waited } = vi.hoisted(() => ({ waited: [] as Promise<unknown>[] }));
vi.mock("cloudflare:workers", () => ({ waitUntil: (work: Promise<unknown>) => waited.push(work) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const PAGE = `https://${HOMEPAGE}/`;
const LIMITS = { ms: 20_000, bytes: 1000, again: () => true };
const HOME = { place: "Helsinki" };
const FOUND = "birch high";
/** A question that passes only the gate */
const alone: Alone = (_, run) => run();
const asking = (gate: Gate) => gate.read(HOSTS.homepage, "page", 3_600_000, () => gate.ask(HOSTS.homepage, PAGE, utf8)).then((r) => r.value);
const page = async () => utf8((await relayed(PAGE, LIMITS)).body);
const gone = () => Promise.reject(new Error("The handler is gone"));
/** As Cloudflare gives it to the object */
function given(send: Relay) {
  const letGo = vi.fn();
  const given = vi.fn();
  const over = (dispose: () => void) => Object.assign((...r: Parameters<Relay>) => send(...r), { [Symbol.dispose]: dispose });
  return { letGo, given, relay: Object.assign(over(given), { dup: () => over(letGo) }) as Relay };
}
const by = (send: Relay, run: () => Promise<unknown>) => through(given(send).relay, async () => Response.json(await run())).then((r) => r.json());
const urls = (at: Awaited<ReturnType<typeof server>>) => at.hosts.heard.map((h) => `https://${h.host}${h.path}`);
/** An answer that breaks off after its first bytes */
const broken = (status = 200) => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode("[")), c.error(new Error("gone"))) }), { status });

describe("on the built server", () => {
  test.each(["auto", "legacy"] as const)("every request leaves from the handler, and every packed answer reaches the object as it came (%s)", async (mode) => {
    const at = await server({ lasts: Infinity });
    // Old enough for the homepage to be asked too
    at.hosts.bulletin.day = "2026-01-02";
    const client = await at.assistant(undefined, { versionNegotiation: { mode } });
    expect(await call(client, "now", HOME)).toContain(FOUND);
    at.hosts.instead = (h) => (h.path.startsWith("/plot-html/") ? { status: 302, headers: { Location: "https://elsewhere.example/" } } : undefined);
    // One that leads elsewhere comes back as it is, too
    expect(await call(client, "conifers", HOME)).toContain("answered with an error (302)");
    expect(at.hosts.asked).toEqual(expect.arrayContaining(["file", "homepage", "model", "length FI0038U", "archive FI0038U", "sweden"]));
    expect(at.logs.sort()).toEqual(urls(at).sort());
  });

  test("a large page comes through whole, as from the object", async () => {
    const [at, other] = [await server({ lasts: Infinity }), await server({ lasts: 0 })];
    const answers = await Promise.all(
      [at, other].map(async (s) => {
        s.hosts.instead = (h) => (h.path.startsWith("/plot-html/") ? { body: `${"<p>x</p>".repeat(200_000)}${s.hosts.plotPage("FI0038U")}` } : undefined);
        return call(await s.assistant(), "conifers", HOME);
      }),
    );
    for (const answer of answers) expect(answer).toContain("Pine: in the air.");
    expect([at.logs.length, other.logs.length]).toEqual([at.hosts.heard.length, 0]);
  });

  test("once the handler is gone, the rest is asked from the object, each once", async () => {
    const at = await server({ lasts: 1 });
    expect(await call(await at.assistant(), "now", HOME)).toContain(FOUND);
    expect(at.logs).toHaveLength(1);
    expect(at.hosts.asked.sort()).toEqual(["file", "model"]);
  });

  test("a no that came by way of the handler holds", async () => {
    const at = await server({ lasts: Infinity });
    const client = await at.assistant();
    at.hosts.instead = () => ({ status: 403, body: "<html>no</html>" });
    for (let i = 0; i < 2; i++) expect(await call(client, "now", HOME)).toMatch(/Norkko's file turned this server's request away.+Norkko's homepage turned .+pollen model turned/);
    expect(at.hosts.asked.sort()).toEqual(["file", "homepage", "model"]);
    expect(at.logs.sort()).toEqual(urls(at).sort());
  });

  test("an assistant that hangs up while a page is on its way doesn't make it asked for twice", async () => {
    const at = await server({ lasts: Infinity });
    const { access_token } = await at.connect();
    let go = (): void => undefined;
    const held = new Promise<undefined>((resolve) => (go = () => resolve(undefined)));
    at.hosts.instead = (h) => (h.host === FILE ? held : undefined);
    // The token is for the server's usual address
    const headers = { Host: new URL(at.origin).host, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    const left = request(new URL("/mcp", await at.direct()).href, { method: "POST", headers }).on("error", () => undefined);
    left.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "pollen_now", arguments: {} } }));
    await until("the file to be asked for", () => at.hosts.asked.includes("file"));
    left.socket!.resetAndDestroy();
    // Long enough for the server to notice
    await new Promise((r) => setTimeout(r, 300));
    const second = call(await at.assistant(access_token), "now");
    go();
    expect(await second).toContain(FOUND);
    expect(at.hosts.asked).toEqual(["file"]);
    expect(at.logs).toEqual(urls(at));
  });

  test("the version before can still ask while an update is under way", async () => {
    const at = await server();
    const objects = await at.mf.getDurableObjectNamespace("POLLEN");
    const object = objects.get(objects.idFromName("owner"));
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "pollen_now", arguments: {} } });
    const answer = await object.fetch(`${at.origin}/mcp`, { method: "POST", body, headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" } });
    expect(await answer.text()).toContain(FOUND);
    expect(at.hosts.asked).toEqual(["file"]);
  });
});

describe("the handler", () => {
  const env = { POLLEN: { jurisdiction: () => env.POLLEN, idFromName: (name: string) => name, get: (name: string) => name } } as unknown as Env;

  test("stays until the object lets it go", async () => {
    waited.length = 0;
    const relay = visit(env, (object, given) => (expect(object).toBe("owner"), given)) as Relay & Disposable;
    let over = false;
    void waited[0]!.then(() => (over = true));
    await new Promise((r) => setTimeout(r, 5));
    expect([waited.length, over]).toEqual([1, false]);
    relay[Symbol.dispose]();
    await waited[0];
  });

  test("asks for a packed answer, says when it's there without asking anything, and gives up in time", async () => {
    const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetched);
    const relay = visit(env, (_, given) => given);
    expect(await relay()).toBeUndefined();
    expect(fetched).not.toHaveBeenCalled();
    expect(await (await relay(PAGE, 1000))!.text()).toBe("ok");
    expect(fetched.mock.calls[0]).toMatchObject([PAGE, { headers: { "Accept-Encoding": "gzip" }, encodeResponseBody: "manual", redirect: "manual" }]);
    fetched.mockImplementation((_url, { signal }) => new Promise((_done, no) => signal!.addEventListener("abort", () => no(new Error("aborted")))));
    // Nothing, and not an error: that would look as if the handler were gone
    expect(await relay(PAGE, 20)).toBeUndefined();
  });
});

describe("the relay", () => {
  test("an answer that breaks off gives the function back, and breaks off for the assistant too", async () => {
    const { relay, letGo } = given(async () => undefined);
    const answer = await through(relay, async () => broken());
    await expect(answer.text()).rejects.toThrow("gone");
    expect(letGo).toHaveBeenCalledOnce();
  });

  test("the page of a no isn't read, and doesn't go on coming", async () => {
    const cancel = vi.fn();
    const answer = await through(given(async () => new Response(new ReadableStream({ cancel }), { status: 403 })).relay, async () => new Response(null, { status: (await relayed(PAGE, LIMITS)).status }));
    expect(answer.status).toBe(403);
    expect(cancel).toHaveBeenCalledOnce();
  });

  test("whoever waits for what another one asked gets it, though that one's handler is gone", async () => {
    const direct = vi.fn(async () => new Response("one"));
    vi.stubGlobal("fetch", direct);
    const { kept } = memory();
    let last: Promise<unknown> = Promise.resolve();
    const gate = new Gate(kept, relayed, (_, run) => {
      const next = last.then(run);
      last = next.catch(() => undefined);
      return next;
    });
    let leave = () => {};
    const left = new Promise<void>((resolve) => (leave = resolve));
    const second = vi.fn(async () => new Response("[2]"));
    const answers = Promise.all([by(async () => left.then(gone), () => asking(gate)), by(second, () => asking(gate))]);
    leave();
    expect(await answers).toEqual(["one", "one"]);
    expect(direct).toHaveBeenCalledOnce();
    expect(second).not.toHaveBeenCalled();
  });

  test("each one that waits in the queue asks by way of its own handler", async () => {
    vi.stubGlobal("fetch", vi.fn(gone));
    let last: Promise<unknown> = Promise.resolve();
    const gate = new Gate(memory().kept, relayed, (_, run) => {
      const next = last.then(run);
      last = next.catch(() => undefined);
      return next;
    });
    const asked: string[] = [];
    const handler = (who: string): Relay => async (url) => {
      if (url) asked.push(`${who} ${new URL(url).pathname}`);
      return new Response(who);
    };
    const ask = (who: string) => by(handler(who), () => gate.read(HOSTS.homepage, who, 1000, () => gate.ask(HOSTS.homepage, `${PAGE}${who}`, utf8)));
    await Promise.all(["one", "two"].map(ask));
    expect(asked).toEqual(["one /one", "two /two"]);
  });

  test("an answer that breaks off with its handler is asked for again, once", async () => {
    const direct = vi.fn(async () => new Response("whole"));
    vi.stubGlobal("fetch", direct);
    let there = true;
    const relay: Relay = async (url) => {
      if (url) return broken();
      return there ? undefined : gone();
    };
    // The service's own fault: that's no answer
    await expect(by(relay, () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
    there = false;
    expect(await by(relay, page)).toBe("whole");
    expect(direct).toHaveBeenCalledOnce();
  });

  test.each([403, 429])("a %i whose page was lost with the handler is still a no, and nothing is asked again", async (status) => {
    const direct = vi.fn(async () => new Response("[]"));
    vi.stubGlobal("fetch", direct);
    const gate = new Gate(memory().kept, relayed, alone);
    const handler = vi.fn(async (url?: string) => (url ? broken(status) : gone()));
    for (let i = 0; i < 2; i++) await expect(by(handler, () => asking(gate))).rejects.toThrow("turned this server's request away");
    expect(handler).toHaveBeenCalledOnce();
    expect(direct).not.toHaveBeenCalled();
  });

  test("what's asked for again counts, and the limits hold for it too", async () => {
    const direct = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", direct);
    const clock = { now: Date.parse("2026-12-24T10:00:00Z") };
    const { kept } = memory(() => clock.now);
    const gate = new Gate(kept, relayed, alone);
    const limit = { what: `asked ${HOSTS.homepage.id}`, most: HOSTS.homepage.most, ms: 3_600_000 };
    expect(await by(gone, () => asking(gate))).toBe("ok");
    expect(kept.get<number[]>(`times ${limit.what}`)).toHaveLength(2);
    // Only one more is allowed, and that one is lost
    kept.allow(limit);
    clock.now += 3_600_000 - 1;
    await expect(by(gone, () => gate.ask(HOSTS.homepage, PAGE, utf8))).rejects.toThrow("didn't answer");
    expect(direct).toHaveBeenCalledOnce();
  });

  test.each([
    ["gzip", gzipSync],
    ["br", brotliCompressSync],
  ])("a body packed with %s is unpacked in the object, and its size counts unpacked", async (how, pack) => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    const packed = (text: string): Relay => async (url?: string) => (url ? new Response(pack(text), { headers: { "Content-Encoding": how, "Last-Modified": "x" } }) : undefined);
    expect(await by(packed("mänty"), page)).toBe("mänty");
    expect(await by(packed("mänty"), () => relayed(PAGE, LIMITS))).toMatchObject({ headers: { "last-modified": "x" } });
    await expect(by(packed("x".repeat(LIMITS.bytes + 1)), () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    await expect(by(async (url) => (url ? new Response("not packed", { headers: { "Content-Encoding": how } }) : undefined), () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
  });

  test("no answer, and one that's too long, are that, and no reason to ask again", async () => {
    const direct = vi.fn();
    vi.stubGlobal("fetch", direct);
    for (const answer of [undefined, new Response("x".repeat(LIMITS.bytes + 1))]) await expect(by(async (url) => (url ? answer : undefined), () => relayed(PAGE, LIMITS))).rejects.toBeInstanceOf(NoAnswer);
    expect(direct).not.toHaveBeenCalled();
  });

  test("a handler that's lost without a word keeps nobody waiting, and isn't asked again", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", async () => new Response("from the object"));
    const lost = vi.fn(() => new Promise<never>(() => undefined));
    const said = by(lost, async () => {
      await relayed(PAGE, LIMITS);
      return page();
    });
    await vi.advanceTimersByTimeAsync(LIMITS.ms + 5000);
    expect(await said).toBe("from the object");
    // The page, and whether it's still there
    expect(lost).toHaveBeenCalledTimes(2);
  });

  test("the function is kept until a streamed answer has ended, and then given back", async () => {
    const { relay, letGo, given: first } = given(async () => new Response("late"));
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const answer = await through(relay, async () => {
      const { readable, writable } = new TransformStream();
      void (async () => {
        await held;
        const { body } = await relayed(PAGE, LIMITS);
        const writer = writable.getWriter();
        await writer.write(body);
        await writer.close();
      })();
      return new Response(readable, { status: 201, headers: { "X-A": "b" } });
    });
    expect([answer.status, answer.headers.get("X-A")]).toEqual([201, "b"]);
    expect(first).toHaveBeenCalledOnce();
    expect(letGo).not.toHaveBeenCalled();
    go();
    expect(await answer.text()).toBe("late");
    expect(letGo).toHaveBeenCalledOnce();

    const other = given(async () => undefined);
    await through(other.relay, async () => new Response(null, { status: 202 }));
    await expect(through(other.relay, () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(other.letGo).toHaveBeenCalledTimes(2);
  });

  test("the function is given back when the assistant hangs up, but not before what's on its way is there", async () => {
    const endless = () => new Response(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array(3)) }));
    // At once, and once something is there for it
    for (const ms of [0, 5]) {
      const { relay, letGo } = given(async () => undefined);
      const answer = await through(relay, async () => endless());
      if (ms) await new Promise((r) => setTimeout(r, ms));
      await answer.body!.cancel();
      expect(letGo).toHaveBeenCalledOnce();
    }

    vi.stubGlobal("fetch", async () => new Response("from the object"));
    let arrive = () => {};
    const { relay, letGo } = given(() => new Promise((resolve) => (arrive = () => resolve(new Response("from the handler")))));
    let work: Promise<string[]> | undefined;
    const answer = await through(relay, async () => {
      work = (async () => [await page(), await page()])();
      return endless();
    });
    await answer.body!.cancel();
    expect(letGo).not.toHaveBeenCalled();
    arrive();
    // The next one has no handler any more
    expect(await work).toEqual(["from the handler", "from the object"]);
    expect(letGo).toHaveBeenCalledOnce();
  });
});
