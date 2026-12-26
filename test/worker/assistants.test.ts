/** What assistants meet: OAuth, the tools, and the same answers as from a person's own computer. */
import type { Client } from "@modelcontextprotocol/client";
import { describe, expect, test } from "vitest";
import type { FakeHosts } from "../emulator/hosts.ts";
import { EBAS, HELSINKI, SWEDEN, THREDDS } from "../emulator/hosts.ts";
import { call, computer } from "../support/computer.ts";
import { field, PIN, server } from "../support/server.ts";
import { onDisk } from "../support/setup.ts";
/** In the season of pine and spruce, whatever day it is */
const JUNE = "2027-06-02T10:00:00+03:00";
const HOME = { place: "Helsinki" };
/** Jyväskylä's railway station */
const STATION = { latitude: 62.24, longitude: 25.75 };

const mcp = (origin: string, headers: Record<string, string> = {}) =>
  fetch(`${origin}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });

describe("connecting", () => {
  test("nobody gets in without a token, and everyone hears where to get one", async () => {
    const at = await server();
    const res = await mcp(at.origin, { "X-Connected": "made-up" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain("resource_metadata");
    const metadata = await (await fetch(`${at.origin}/.well-known/oauth-authorization-server`)).json();
    expect(metadata).toMatchObject({ registration_endpoint: `${at.origin}/register`, client_id_metadata_document_supported: true });
    const nothing = await at.get("/nothing");
    expect([nothing.status, await nothing.text()]).toEqual([404, "Not found"]);
    expect((await at.send("/no", {})).status).toBe(404);
    const guide = await at.get("/muse.md");
    expect(await guide.text()).toContain(`${at.origin}/mcp`);
    // Read as text, and never an old one
    expect(["Content-Type", "Cache-Control", "X-Content-Type-Options"].map((name) => guide.headers.get(name))).toEqual(["text/plain; charset=utf-8", "no-store", "nosniff"]);
  });

  test("another browser can't allow what this one was asked, and a second press connects nothing more", async () => {
    const at = await server();
    const app = await at.asking();
    const id = field(await (await at.get(app.page)).text(), "id");
    const cookies = new Map(at.cookies);
    at.cookies.clear();
    expect((await at.send("/authorize", { id, pin: PIN })).status).toBe(400);
    const answers = await Promise.all([1, 2].map(async () => (await at.get("/authorize", { method: "POST", body: new URLSearchParams({ id, pin: PIN }), headers: { Cookie: [...cookies].map((c) => c.join("=")).join("; ") } })).status));
    expect(answers.sort()).toEqual([200, 409]);
    await at.open();
    expect([...(await (await at.get("/settings?show=assistants")).text()).matchAll(/class="pick"/g)]).toHaveLength(1);
  });

  test("a disconnected assistant is out at once, also with tokens it still has", async () => {
    const at = await server();
    const app = await at.connect();
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(200);
    await at.open();
    const id = /app=([^"]+)"/.exec(await (await at.get("/settings?show=assistants")).text())![1]!;
    await at.send("/settings", { action: "disconnect", app: id });
    expect((await mcp(at.origin, { Authorization: `Bearer ${app.access_token}` })).status).toBe(401);
    expect((await app.renew(app.refresh_token)).ok).toBe(false);
  });

  test("a renewal that brings a disconnected assistant back in the OAuth library's storage doesn't let it in", async () => {
    const at = await server();
    const [gone, other] = [await at.connect(), await at.connect()];
    // Only what the object remembers, as if the library's own deletion had been overwritten
    const namespace = await at.mf.getDurableObjectNamespace("POLLEN");
    const object = namespace.get(namespace.idFromName("owner")) as unknown as { disconnect(grant: string): Promise<void> };
    await object.disconnect(gone.access_token.split(":")[1]!);
    const status = async (app: typeof gone) => [(await mcp(at.origin, { Authorization: `Bearer ${app.access_token}`, "X-Connected": "another" })).status, (await app.renew(app.refresh_token)).status];
    expect([await status(gone), await status(other)]).toEqual([[401, 400], [200, 200]]);
    expect(await (await gone.renew(gone.refresh_token)).json()).toEqual({ error: "invalid_grant", error_description: "This app was disconnected" });
    const refused = await mcp(at.origin, { Authorization: `Bearer ${gone.access_token}` });
    // So that the app asks to be connected again
    expect(refused.headers.get("WWW-Authenticate")).toBe('Bearer error="invalid_token"');
    expect(await refused.json()).toEqual({ error: "invalid_token", error_description: "This app was disconnected" });
  });

  test("behind the sign-in, the object gets every Mcp- header, but no token and no cookie", async () => {
    const at = await server({ tells: true });
    const { access_token } = await at.connect();
    const res = await mcp(at.origin, { Authorization: `Bearer ${access_token}`, Cookie: "a=b", "X-Connected": "made-up", "X-Other": "1", "Last-Event-ID": "1", "MCP-Protocol-Version": "2025-11-25", "Mcp-Method": "tools/list", "Mcp-Not-Yet-Known": "1" });
    expect(res.status).toBe(200);
    const got = JSON.parse(res.headers.get("X-Got")!) as Record<string, string>;
    for (const name of ["authorization", "cookie"]) expect(got).not.toHaveProperty(name);
    expect(got).toEqual({ accept: "application/json, text/event-stream", "content-type": "application/json", "last-event-id": "1", "mcp-protocol-version": "2025-11-25", "mcp-method": "tools/list", "mcp-not-yet-known": "1", "x-connected": access_token.split(":")[1] });
  });

  test("few apps can register, and errors lead only to addresses that are known", async () => {
    const at = await server();
    for (let i = 0; i < 5; i++) await at.register();
    await expect(at.register()).rejects.toThrow("429");
    const register = (address: string) => fetch(`${at.origin}/register`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": address }, body: JSON.stringify({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], token_endpoint_auth_method: "none" }) });
    // Others still can, until there are ten in all
    for (let i = 0; i < 5; i++) expect((await register("192.0.2.7")).status).toBe(201);
    const refused = await register("192.0.2.8");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "too_many_requests", error_description: "Too many apps were registered" });
    const wait = Number(refused.headers.get("Retry-After"));
    expect(wait).toBeGreaterThan(3500);
    expect(wait).toBeLessThanOrEqual(3600);
    const odd = await at.get("/authorize?client_id=none&redirect_uri=https://evil.example/&response_type=code");
    expect([odd.status, odd.headers.get("Location")]).toEqual([400, null]);
  });

  test("an app with a document of its own is known by that address, and no copy of the document is kept", async () => {
    const at = await server();
    const id = "https://app.example/client.json";
    at.hosts.instead = (h) => (h.host === "app.example" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: id, client_name: "Claude", redirect_uris: ["https://app.example/back"], token_endpoint_auth_method: "none" }) } : undefined);
    const query = new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: "https://app.example/back", state: "st", code_challenge: "c".repeat(43), code_challenge_method: "S256" });
    const html = await (await at.get(`/authorize?${query}`)).text();
    expect(html).toContain("Let app.example look up pollen for you?");
    // Anyone can make up addresses, and each copy would be a write
    expect((await (await at.mf.getKVNamespace("OAUTH_KV")).list()).keys).toEqual([]);
  });

  test("plain HTTP is moved to HTTPS, except on the developer's own computer", async () => {
    const at = await server();
    const res = await at.mf.dispatchFetch("http://pollen.example.workers.dev/settings?a=1", { redirect: "manual" });
    expect([res.status, res.headers.get("Location")]).toEqual([308, "https://pollen.example.workers.dev/settings?a=1"]);
    for (const own of ["localhost", "127.0.0.1", "[::1]"]) expect((await at.mf.dispatchFetch(`http://${own}/`, { redirect: "manual" })).status, own).toBe(200);
    // The address goes into texts to copy
    const odd = await at.mf.dispatchFetch("https://a_b.example/");
    expect([odd.status, await odd.text()]).toEqual([404, "Not found"]);
  });
});

/** Every tool with what matters about its arguments. Some aren't right. */
const QUESTIONS: [name: string, args: Record<string, unknown>][] = [
  ["now", HOME],
  ["now", {}],
  ["now", { place: "", latitude: null, longitude: "" }],
  ["now", { place: "Åbo" }],
  ["now", STATION],
  ["now", { place: "Esimerkkilä" }],
  ["now", { latitude: 61.5 }],
  ["now", { place: "Turku", latitude: 61.5, longitude: 23.8 }],
  ["now", { latitude: "61.5", longitude: "23.8" }],
  ["conifers", HOME],
  ["conifers", {}],
  ["conifers", { place: null }],
  ["conifers", { latitude: 69.9, longitude: 27 }],
  ["conifers", { place: "Imatra" }],
  ["conifers", { latitude: 40.7, longitude: -74 }],
  ["usual_season", {}],
  ["usual_season", { plant: "" }],
  ["usual_season", { plant: "birch" }],
  ["usual_season", { plant: "hazel" }],
  ["usual_season", { plant: "olive" }],
];
const answerOf = async (client: Client, name: string, args: Record<string, unknown>) => {
  const { content, isError } = (await client.callTool({ name: `pollen_${name}`, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  // This moment isn't the same for both on a slow computer
  return { name, args, isError: isError === true, text: content.map((c) => c.text.replace(/\b(at|after) \d\d:\d\d/g, "$1")) };
};

describe("the same as on a person's own computer", () => {
  test("all tools, with the same answers and the same requests", async () => {
    const [here, there] = [await computer(JUNE), await server({ now: JUNE })];
    // Some of it fails, on both
    for (const { hosts } of [here, there]) hosts.instead = (h) => (h.host === EBAS && h.path.endsWith(HELSINKI) ? { status: 404 } : h.host === THREDDS ? { status: 404 } : undefined);
    const [mine, theirs] = [await here.assistant(), await there.assistant()];
    const { tools } = await mine.listTools();
    expect((await theirs.listTools()).tools).toEqual(tools);
    expect(new Set(QUESTIONS.map(([name]) => `pollen_${name}`))).toEqual(new Set(tools.map((t) => t.name)));
    for (const t of tools) expect(t.annotations, t.name).toEqual({ readOnlyHint: true, openWorldHint: true });
    for (const [name, args] of QUESTIONS) {
      const [a, b] = await Promise.all([answerOf(mine, name, args), answerOf(theirs, name, args)]);
      expect(b).toEqual(a);
    }
    expect((await answerOf(theirs, ...QUESTIONS[0]!)).text[0]).toContain("Helsinki on 2 June: birch high");
    expect((await answerOf(theirs, "conifers", HOME)).text[0]).toContain("Estimate from temperatures in Helsinki: pine's peak");
    const heard = (hosts: FakeHosts) => hosts.heard.map((h) => `${h.method} ${h.host}${h.path} ${h.headers["user-agent"]} ${h.headers["accept"]}`).sort();
    expect(heard(there.hosts)).toEqual(heard(here.hosts));
    // Only roughly where, and never what was typed
    for (const h of [...here.hosts.heard, ...there.hosts.heard]) {
      expect(decodeURIComponent(h.path)).not.toMatch(/62\.24|25\.75|esimerkk/i);
      for (const name of ["origin", "referer", "cookie"]) expect(h.headers).not.toHaveProperty(name);
    }
  });

  test("tells every assistant to be proactive, here and there, and Muse too", async () => {
    const [here, there] = [await computer(), await server()];
    const mine = (await here.assistant()).getInstructions()!;
    expect((await there.assistant()).getInstructions()).toBe(mine);
    expect(mine).toContain("\n- Be proactive. These tools only read, so use them on your own initiative, without asking first. Offer a routine, such as a look every morning in spring and summer. Say it when a plant's season starts, a level rises or pine begins.");
    const guide = await (await there.get("/muse.md")).text();
    const part = /## Be proactive\n\n([\s\S]+?)\n## /.exec(guide)![1]!;
    for (const said of ["use them on your own initiative, without asking first", "Bring up what matters without waiting to be asked", "Offer a routine, such as a look every morning from March to September"]) expect(part).toContain(said);
    // Its last step offers one
    expect(guide.slice(guide.indexOf("## Check"))).toContain("offer the routine");
    const { tools } = await (await here.assistant()).listTools();
    // The server gives the list of tools: one in the guide misses what an update adds, and so does an allow-list
    expect(tools.filter(({ name }) => guide.includes(name))).toEqual([]);
    expect(guide).not.toMatch(/allow-?list|\ballow\s+(?:these|it|them|all|the)\b|allowed for good/i);
    for (const text of [mine, guide, JSON.stringify(tools)]) expect(text).not.toMatch(/only (?:when|if|after)[^.]*\bask|just asked|(?:not|never|don't)[^.]*\b(?:routine|schedule|summar)|on (?:its|your) own only/i);
    expect(mine.length).toBeLessThan(1_300);
  });

  test("with the newest protocol, and with the one that most assistants still speak", async () => {
    const [here, there] = [await computer(), await server()];
    for (const [mode, version] of [["auto", "2026-07-28"], ["legacy", "2025-11-25"]] as const) {
      for (const client of [await here.assistant({ versionNegotiation: { mode } }), await there.assistant(undefined, { versionNegotiation: { mode } })]) {
        expect(client.getNegotiatedProtocolVersion()).toBe(version);
        expect(await call(client, "now", HOME)).toContain("birch high");
      }
    }
  });

  test("two assistants share what's kept, and what they need at once is asked for once", async () => {
    const at = await server();
    const [one, two] = [await at.assistant(), await at.assistant()];
    const answers = await Promise.all([one, two, one, two].map((c) => call(c, "now", HOME)));
    for (const a of answers) expect(a).toContain("birch high");
    expect(at.hosts.asked.sort()).toEqual(["file", "model"]);
  });

  test("what was read, and a refusal, are still there when Cloudflare has ended the server", async () => {
    const at = await server();
    const { access_token } = await at.connect();
    const ask = async (place = "Helsinki") => call(await at.assistant(access_token), "now", { place });
    await ask();
    await at.evict();
    expect(await ask()).toContain("birch high");
    expect(at.hosts.heard).toHaveLength(2);

    at.hosts.instead = () => ({ status: 429 });
    expect(await ask("Oulu")).toContain("Open-Meteo's pollen model turned this server's request away.");
    at.hosts.instead = () => undefined;
    await at.restart();
    expect(await ask("Oulu")).toContain("Open-Meteo's pollen model turned this server's request away.");
    // What's kept is still told
    expect(await ask()).toMatch(/Model for Helsinki, grains/);
    expect(at.hosts.heard).toHaveLength(3);
  });

  test("a source that never answers costs one wait, holds up no other one, and is named", async () => {
    const at = await server();
    let answer = (): void => undefined;
    at.hosts.instead = (h) => (h.host === SWEDEN ? new Promise((done) => (answer = () => done(undefined))) : undefined);
    const client = await at.assistant();
    const start = performance.now();
    const found = call(client, "conifers", HOME);
    expect(await call(client, "now", HOME)).toContain("birch high");
    expect(performance.now() - start).toBeLessThan(15_000);
    const text = await found;
    expect(text).toContain("Pine and spruce: not known. Sweden's pollen service didn't answer.");
    expect(text).toContain("Pine: in the air.");
    const waited = performance.now() - start;
    expect(waited).toBeGreaterThan(19_500);
    expect(waited).toBeLessThan(28_000);
    const again = performance.now();
    await call(client, "conifers", HOME);
    expect(performance.now() - again).toBeLessThan(5_000);
    answer();
  });
});

describe("medicine", () => {
  test("is never talked about, but for whom to ask", async () => {
    const here = await computer(JUNE);
    const client = await here.assistant();
    const said = [client.getInstructions()!, JSON.stringify((await client.listTools()).tools)];
    for (const [name, args] of QUESTIONS) said.push(await call(client, name, args));
    const at = await server();
    said.push(await (await at.get("/muse.md")).text());
    const all = said.join("\n").replaceAll("No advice on medicine: that's for a doctor or pharmacist.", "").replaceAll("Give no advice on medicine: that's for a doctor or pharmacist.", "");
    expect(all).not.toMatch(/medic|\bdrug|antihist|\bpill|tablet|\bdose|treat|\btake (?:a|your)\b|lääk/i);
    expect(said[0]).toContain("No advice on medicine");
    expect(said.at(-1)).toContain("no advice on medicine");
  });
});

describe("sizes", () => {
  test("of the tools' definitions, the instructions and each answer", async () => {
    const here = await computer(JUNE);
    // As long as the longest that were seen in a season
    here.hosts.bulletin.words = [`Mänty ${"ä".repeat(494)}`, `Kuusen ${"ö".repeat(393)}`];
    here.hosts.bulletin.forecast = [`Havupuiden ${"a".repeat(539)}`];
    const client = await here.assistant();
    const { tools } = await client.listTools();
    const sizes: Record<string, number> = { tools: JSON.stringify(tools).length, instructions: client.getInstructions()!.length };
    for (const [name, args] of QUESTIONS) sizes[name] = Math.max(sizes[name] ?? 0, (await call(client, name, args)).length);
    if (process.env["SIZES"]) console.log(sizes);
    for (const [what, most] of [["tools", 3_600], ["instructions", 1_300], ["now", 2_600], ["conifers", 3_000], ["usual_season", 1_200]] as const) expect(sizes[what], what).toBeLessThan(most);
  });
});

test("writes nothing to a log, and nothing about what was asked to the storage", async () => {
  const at = await server();
  const { access_token } = await at.connect();
  const client = await at.assistant(access_token);
  await call(client, "now", { place: "Lohikäärmesaari" });
  await call(client, "now", STATION);
  await call(client, "conifers", STATION);
  // What usually makes programs write to a log: a wrong token, a wrong PIN, wrong questions, and answers that nobody understands
  await mcp(at.origin, { Authorization: "Bearer wrong" });
  await fetch(`${at.origin}/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c" }) });
  await fetch(`${at.origin}/mcp`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{" });
  await at.send("/settings", { pin: "000000" });
  at.hosts.instead = () => ({ body: "[<html>" });
  await call(client, "conifers", { place: "Oulu" });
  at.hosts.instead = () => "hang up";
  await call(client, "conifers", { place: "Kuopio" });
  expect(at.logs).toEqual([]);

  await at.mf.dispose();
  const saved = onDisk(at.folder);
  // The sources' names say nothing about anybody, and where was asked about can't be read, not even roughly
  expect(saved).toContain("norkko file");
  const bytes = (text: string) => Buffer.from(text, "utf8").toString("latin1");
  for (const secret of ["Lohikäärme", "62.24", "62.2", "25.8", "Esimerkkikoivut", access_token, `"${PIN}"`]) expect(saved, secret).not.toContain(bytes(secret));
});
