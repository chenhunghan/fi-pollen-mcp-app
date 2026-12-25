/** What each page says and where it leads, word for word, with an imitated OAuth library and an object of the test's own. */
import { describe, expect, test, vi } from "vitest";
import { assistantAt, trusted } from "../../src/worker/assistants.ts";
import { authorize, pinInput, pinProblem } from "../../src/worker/authorize.ts";
import type { Env } from "../../src/worker/env.ts";
import { grantOf, refreshTokenOf } from "../../src/worker/grants.ts";
import { languageOf, page } from "../../src/worker/html.ts";
import { landing } from "../../src/worker/landing.ts";
import { settingsPages } from "../../src/worker/settings.ts";
import type { PinAnswer } from "../../src/worker/vault.ts";
import { type View, view } from "../../src/worker/view.ts";
import { WORDS } from "../../src/worker/words.ts";

/** The library itself needs Cloudflare's runtime */
const { AuthorizationError } = vi.hoisted(() => ({ AuthorizationError: class extends Error {} }));
vi.mock("@cloudflare/workers-oauth-provider", () => ({ AuthorizationError }));
vi.mock("../../docs/update-fi-pollen-mcp-app.yml", () => ({ default: "name: update" }));

const AT = "https://pollen.example";
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const OTHER = "https://unknown.example/back";
const DAY_2 = Date.parse("2026-12-24T22:30:00Z") / 1000;

interface Grant {
  id: string;
  clientId: string;
  createdAt: number;
  redirectUri?: string;
}
/** Opened with the PIN, as the object and the library would be */
async function owner(grants: Grant[] = [], more: Partial<Env> = {}) {
  const object = {
    madeKey: async () => "k".repeat(32),
    settingsRound: async () => 0,
    closeSettings: vi.fn(async () => undefined),
    checkPin: vi.fn(async (typed: string): Promise<PinAnswer> => (typed === "246813" ? { ok: true } : { ok: false, why: "wrong" })),
    allow: vi.fn<(...limits: { what: string }[]) => Promise<{ ok: boolean; waitMs?: number }>>(async () => ({ ok: true })),
    connecting: vi.fn(async () => "i".repeat(22)),
    connection: vi.fn(async (): Promise<unknown> => undefined),
    connected: vi.fn(async () => true),
    disconnect: vi.fn<(id: string) => Promise<void>>(async () => undefined),
    areDisconnected: async (ids: string[]) => ids.map((id) => id.startsWith("gone")),
  };
  const library = {
    listUserGrants: vi.fn(async (_: string, { cursor }: { cursor?: string }) => {
      const from = Number(cursor ?? 0);
      return { items: grants.slice(from, from + 100), ...(grants.length > from + 100 && { cursor: String(from + 100) }) };
    }),
    lookupClient: vi.fn(async (id: string) => {
      if (id === "broken") throw new Error("not there");
      return { clientName: id === "nameless" ? "" : id === "long" ? "n".repeat(70) : id, redirectUris: [OTHER] };
    }),
    revokeGrant: vi.fn<(id: string, user: string) => Promise<void>>(async (id) => {
      if (id === "gone-badly") throw new Error("not now");
    }),
    parseAuthRequest: vi.fn(async (): Promise<unknown> => ({ redirectUri: CLAUDE, scope: [] })),
    describeConsent: vi.fn(async () => ({ clientName: "Something", redirectHost: "claude.ai", redirectIsLoopback: false }) as object),
    completeAuthorization: vi.fn<(what: object) => Promise<{ redirectTo: string }>>(async () => ({ redirectTo: `${CLAUDE}?code=1&state=2` })),
  };
  const env = { OWNER_PIN: "246813", POLLEN: { jurisdiction: () => env.POLLEN, idFromName: (name: string) => name, get: () => object }, OAUTH_PROVIDER: library, ...more } as unknown as Env;
  const pages = async (path: string, form?: Record<string, string>, headers: Record<string, string> = {}) =>
    settingsPages(new Request(AT + path, { ...(form && { method: "POST", body: new URLSearchParams(form) }), headers: { Origin: AT, Cookie: cookie, ...headers } }), env);
  let cookie = "";
  cookie = (await pages("/settings", { pin: "246813" })).headers.get("Set-Cookie")!.split(";")[0]!;
  return { env, object, library, pages };
}

/** What a person sees, without what's folded away, and where the links lead */
async function seen(res: Response | Promise<Response>) {
  const html = await (await res).text();
  const main = /<main>([\s\S]*)<\/main>/.exec(html)![1]!;
  const undo = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)));
  const lines = undo(main.replace(/<\/summary>[\s\S]*?<\/details>/g, "").replace(/<b>|<\/b>/g, "").replace(/<[^>]+>/g, "\n")).split("\n").filter((l) => l.trim());
  return { lines, links: [...main.matchAll(/href="([^"]+)"/g)].map((m) => undo(m[1]!)).filter((l) => !l.startsWith("https://dash.")), forms: [...main.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => `${m[1]}=${m[2]}`), buttons: [...main.matchAll(/<button class="(\w+)">/g)].map((m) => m[1]) };
}
const refusals: [Exclude<PinAnswer, { ok: true }>, string][] = [
  [{ ok: false, why: "unset" }, "This server has no PIN yet, or a too short one. Its first page says how to set it."],
  [{ ok: false, why: "wrong" }, "That PIN isn't right. Try again."],
  [{ ok: false, why: "locked", waitMs: 14.2 * 60_000 }, "Too many wrong tries. Try again in 15 minutes."],
  [{ ok: false, why: "locked-for-all", waitMs: 22.5 * 3_600_000 }, "Too many wrong tries. No PIN works for 23 hours, or until you change it. Your assistants keep working."],
];

describe("the settings", () => {
  test("say who can use the server and lead on, and to updates only when they're off", async () => {
    const at = await owner([{ id: "a", clientId: "Something", createdAt: 1, redirectUri: OTHER }, { id: "b", clientId: "x", createdAt: 2, redirectUri: CLAUDE }, { id: "c", clientId: "x", createdAt: 3, redirectUri: CLAUDE }]);
    expect(await seen(at.pages("/settings"))).toEqual({ lines: ["Settings", "Assistants", "Claude, Something", "Close settings", "Who made this?"], links: ["/settings?show=assistants"], forms: ["action=close"], buttons: ["quiet"] });
    expect((await seen(at.pages("/settings?show=updates"))).lines[0]).toBe("Settings");
    const off = await owner([], { UPDATES_OFF: "unknown" });
    expect(await seen(off.pages("/settings"))).toMatchObject({ lines: ["Settings", "Assistants", "None yet", "Updates", "Off", "Close settings", "Who made this?"], links: ["/settings?show=assistants", "/settings?show=updates"] });
    // Without knowing where the copy is, it can only be done by hand
    expect(await seen(off.pages("/settings?show=updates"))).toMatchObject({ lines: ["Turn on updates", "Open your copy on GitHub.", expect.stringContaining("Add a file named .github/workflows/"), expect.stringContaining("Put in it what's in docs/"), "Wait a few minutes.", "Back", "What does it do?"], links: ["/settings"] });
    const known = await owner([], { UPDATES_OFF: "someone/their-copy#main" });
    expect(await seen(known.pages("/settings?show=updates"))).toMatchObject({ lines: ["Turn on updates", "Open GitHub. It's all filled in.", "Press Commit changes…", "Press Commit changes again.", "Wait a few minutes.", "Open GitHub", "Back", "What does it do?"], links: [expect.stringContaining("https://github.com/someone/their-copy/new/main?"), "/settings"] });
  });

  test("the assistants: the newest first, with the day in Finland, and by a name that's known or verified", async () => {
    const at = await owner([
      { id: "old", clientId: "Something", createdAt: DAY_2 - 86_400, redirectUri: OTHER },
      { id: "new", clientId: "x", createdAt: DAY_2, redirectUri: CLAUDE },
      { id: "own", clientId: "https://app.example/client.json", createdAt: DAY_2 - 2 * 86_400, redirectUri: OTHER },
      { id: "nameless", clientId: "nameless", createdAt: DAY_2 - 3 * 86_400 },
      { id: "broken", clientId: "broken", createdAt: DAY_2 - 4 * 86_400 },
      { id: "long", clientId: "long", createdAt: DAY_2 - 5 * 86_400 },
    ]);
    const { lines, links } = await seen(at.pages("/settings?show=assistants"));
    expect(lines).toEqual(["Who can use this server?", "Claude", "Since 25 December 2026", "Something", "Since 24 December 2026", "app.example", "Since 23 December 2026", "An app without a name", "Since 22 December 2026", "An app without a name", "Since 21 December 2026", "n".repeat(60), "Since 20 December 2026", "Back"]);
    expect(links).toEqual([...["new", "old", "own", "nameless", "broken", "long"].map((id) => `/settings?show=assistants&app=${id}`), "/settings"]);
    expect((await seen(at.pages("/settings?show=assistants", undefined, { "Accept-Language": "fi" }))).lines[2]).toMatch(/25\. joulukuuta 2026/);
    expect(at.library.lookupClient).not.toHaveBeenCalledWith("https://app.example/client.json");

    const ask = async (id: string) => seen(at.pages(`/settings?show=assistants&app=${id}`));
    expect(await ask("new")).toEqual({ lines: ["Disconnect Claude?", "It can't look things up here any more. You can connect it again.", "Disconnect", "Keep it"], links: ["/settings?show=assistants"], forms: ["action=disconnect", "app=new"], buttons: ["go"] });
    expect((await ask("old")).lines).toContain("It goes back to unknown.example.");
    // The address it registered, when the connection itself has none
    expect((await ask("nameless")).lines).toContain("It goes back to unknown.example.");
    expect((await ask("broken")).lines).toContain("It goes back to an unknown address.");
    expect(await seen((await owner()).pages("/settings?show=assistants"))).toMatchObject({ lines: ["No assistant is connected", "Connect an assistant", "Back"], links: ["/", "/settings"] });
  });

  test("all of them are listed, also past the first hundred, but none that was disconnected", async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: i === 120 ? "gone-1" : i === 121 ? "gone-badly" : `id-${i}`, clientId: "x", createdAt: 1000 - i, redirectUri: CLAUDE }));
    const at = await owner(many);
    const { links } = await seen(at.pages("/settings?show=assistants"));
    expect(links).toHaveLength(248 + 1);
    expect(links.join()).not.toContain("gone");
    // One that a late renewal has written back is deleted again
    expect(at.library.revokeGrant.mock.calls).toEqual([["gone-1", "owner"], ["gone-badly", "owner"]]);
    // Not without end
    const endless = await owner(Array.from({ length: 900 }, (_, i) => ({ id: `id-${i}`, clientId: "x", createdAt: 1, redirectUri: CLAUDE })));
    await endless.pages("/settings");
    expect(endless.library.listUserGrants).toHaveBeenCalledTimes(5);
  });

  test("disconnecting takes away both, what the object and what the library know, and only of one that's there", async () => {
    const at = await owner([{ id: "a", clientId: "x", createdAt: 1, redirectUri: CLAUDE }]);
    expect((await seen(at.pages("/settings", { action: "disconnect", app: "made-up" }))).lines[0]).toBe("Who can use this server?");
    expect([at.object.disconnect.mock.calls, at.library.revokeGrant.mock.calls]).toEqual([[], []]);
    expect(await seen(at.pages("/settings", { action: "disconnect", app: "a" }))).toMatchObject({ lines: ["Claude is disconnected", "Back", "Didn't know this one?"], links: ["/settings"] });
    expect([at.object.disconnect.mock.calls, at.library.revokeGrant.mock.calls]).toEqual([[["a"]], [["a", "owner"]]]);
  });

  test("closing, a form from elsewhere, other methods and nonsense", async () => {
    const at = await owner();
    const closed = await at.pages("/settings", { action: "close" });
    expect(closed.headers.get("Set-Cookie")).toBe("__Host-settings=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0");
    expect((await seen(closed)).lines).toEqual(["Settings are closed", "You can close this page."]);
    expect(at.object.closeSettings).toHaveBeenCalledOnce();
    expect(await seen(at.pages("/settings", { action: "close" }, { Origin: "https://evil.example" }))).toMatchObject({ lines: ["Start again", "Nothing was changed.", "Open Settings"], links: ["/settings"] });
    expect((await settingsPages(new Request(`${AT}/settings`, { method: "PUT" }), at.env)).status).toBe(405);
    expect((await settingsPages(new Request(`${AT}/settings`, { method: "POST", body: "{", headers: { Origin: AT, "Content-Type": "application/json" } }), at.env)).status).toBe(200);
  });

  test("the PIN's page, before and after a wrong one, and after the right one", async () => {
    const at = await owner();
    const no = { Cookie: "" };
    expect(await seen(at.pages("/settings", undefined, no))).toEqual({ lines: ["Enter your PIN", "Then you can change your settings.", "Your server's PIN", "Next"], links: [], forms: [], buttons: ["go"] });
    expect((await seen(at.pages("/settings", { pin: "000000" }, no))).lines).toEqual(["Enter your PIN", "That PIN isn't right. Try again.", "Then you can change your settings.", "Your server's PIN", "Next", "Forgot your PIN?"]);
    const right = await at.pages("/settings", { pin: "246813" }, no);
    expect([right.status, right.headers.get("Location"), right.headers.get("Cache-Control")]).toEqual([303, "/settings", "no-store"]);
  });
});

describe("the PIN", () => {
  test.each(refusals)("%o is said as it is", (refused, text) => {
    expect(pinProblem(view(new Request(AT), {} as Env) as View, refused)).toBe(text);
  });
  test("phones show digits only when it has nothing else, and the cursor is in the field only after a wrong one", () => {
    const [digits, letters, none] = ["246813", "2468ab", undefined].map((OWNER_PIN) => ({ OWNER_PIN }) as Env);
    expect(pinInput(digits!, "PIN")).toContain('inputmode="numeric"');
    for (const env of [letters!, none!]) expect(pinInput(env, "PIN")).not.toContain("inputmode");
    expect(pinInput(digits!, "PIN")).not.toContain("autofocus");
    expect(refusals.map(([refused]) => pinInput(digits!, "PIN", refused).includes("autofocus"))).toEqual([false, true, false, false]);
  });
});

describe("connecting", () => {
  const asks = (env: Env) => authorize(new Request(`${AT}/authorize?x=1`, { headers: { "CF-Connecting-IP": "192.0.2.7" } }), env);
  const presses = (env: Env, form: Record<string, string>, cookie = `__Host-connect-${"i".repeat(22)}=b`) => authorize(new Request(`${AT}/authorize`, { method: "POST", body: new URLSearchParams(form), headers: { Cookie: cookie } }), env);
  const ID = "i".repeat(22);
  const FORM = { id: ID, pin: "246813" };

  test("the question tells an app that's known from one that isn't and from one on this computer", async () => {
    const at = await owner();
    const known = await asks(at.env);
    expect(known.headers.get("Set-Cookie")).toMatch(new RegExp(`^__Host-connect-${ID}=[\\w-]{22,}; .+ Max-Age=900$`));
    expect(await seen(known)).toEqual({ lines: ["Let Claude look up pollen for you?", "It only looks things up, and changes nothing.", "Only if you just asked for this.", "Your server's PIN", "Allow", "No"], links: ["/no"], forms: [`id=${ID}`], buttons: ["go"] });
    at.library.parseAuthRequest.mockResolvedValue({ redirectUri: OTHER });
    at.library.describeConsent.mockResolvedValueOnce({ clientName: "n".repeat(70), redirectHost: "unknown.example", redirectIsLoopback: false });
    const unknown = await asks(at.env);
    expect(await unknown.clone().text()).toContain('<p class="warn">');
    expect((await seen(unknown)).lines.slice(0, 3)).toEqual(["Let unknown.example look up pollen for you?", "It only looks things up, and changes nothing.", `We don't know this app. It calls itself “${"n".repeat(60)}”. Go on only if you're setting it up yourself.`]);
    at.library.describeConsent.mockResolvedValueOnce({ clientName: "My app", redirectHost: "127.0.0.1:4000", redirectIsLoopback: true });
    const own = await asks(at.env);
    expect(await own.clone().text()).not.toContain('class="warn"');
    expect((await seen(own)).lines.slice(0, 3)).toEqual(["Let an app on this computer look up pollen for you?", "It only looks things up, and changes nothing.", "It calls itself “My app”. Only if you just asked for this."]);
    // A domain is verified, a name isn't
    at.library.describeConsent.mockResolvedValueOnce({ clientName: "My app", clientDomain: "app.example", redirectHost: "unknown.example", redirectIsLoopback: false });
    expect((await seen(asks(at.env))).lines[2]).toContain("“app.example”");
  });

  test("an address that opens it too often waits, and is told how long", async () => {
    const at = await owner();
    await asks(at.env);
    expect(at.object.allow.mock.calls[0]).toEqual([{ what: expect.stringMatching(/^pages [\w-]{22}$/), most: 20, ms: 900_000 }]);
    at.object.allow.mockResolvedValueOnce({ ok: false, waitMs: 61_000 });
    const no = await asks(at.env);
    expect([no.status, (await seen(no)).lines]).toEqual([429, ["Too many tries", "Try again in 2 minutes."]]);
    expect(at.library.parseAuthRequest).toHaveBeenCalledOnce();
  });

  test("an error goes back only to an address that's known", async () => {
    const at = await owner();
    const failing = (back?: string) => {
      const err = Object.assign(new AuthorizationError("wrong"), { redirectUri: back, redirectTo: back && `${back}?error=invalid_request` });
      at.library.parseAuthRequest.mockRejectedValueOnce(err);
      return asks(at.env);
    };
    const back = await failing(CLAUDE);
    expect([back.status, back.headers.get("Location")]).toEqual([302, `${CLAUDE}?error=invalid_request`]);
    for (const other of [OTHER, undefined]) {
      const res = await failing(other);
      expect([res.status, res.headers.get("Location"), (await seen(res)).lines]).toEqual([400, null, ["Something is missing", "Go back to your assistant and start again."]]);
    }
    at.library.parseAuthRequest.mockRejectedValueOnce(Object.assign(new Error("its own fault"), { redirectUri: CLAUDE, redirectTo: CLAUDE }));
    expect((await asks(at.env)).status).toBe(400);
  });

  test("the answer goes back by itself, and to whom is said", async () => {
    const at = await owner();
    const who = (more: object) => at.object.connection.mockResolvedValueOnce({ request: { scope: ["s"] }, who: { name: "My app", host: "unknown.example", ownComputer: false, ...more } });
    for (const [more, name] of [[{ known: "Claude", ownComputer: true }, "Claude"], [{ ownComputer: true }, "your app"], [{}, "unknown.example"]] as const) {
      who(more);
      const done = await presses(at.env, FORM);
      expect(done.headers.get("Set-Cookie")).toMatch(new RegExp(`^__Host-connect-${ID}=; .+ Max-Age=0$`));
      expect(await done.clone().text()).toContain('<main><div class="tick"></div><h1>');
      expect(await seen(done)).toMatchObject({ lines: ["Done", `Going back to ${name}…`, `Go to ${name}`], links: [`${CLAUDE}?code=1&state=2`] });
    }
    expect(at.library.completeAuthorization).toHaveBeenLastCalledWith({ request: { scope: ["s"] }, userId: "owner", metadata: {}, scope: ["s"], props: {} });
    who({ known: "Claude" });
    expect(await seen(presses(at.env, { ...FORM, pin: "000000" }))).toMatchObject({ lines: ["Let Claude look up pollen for you?", "That PIN isn't right. Try again.", "It only looks things up, and changes nothing.", "Only if you just asked for this.", "Your server's PIN", "Allow", "Forgot your PIN?"], links: [] });
    expect(at.library.completeAuthorization).toHaveBeenCalledTimes(3);
  });

  test("one that's finished, too old or nonsense connects nothing", async () => {
    const at = await owner();
    const finished = ["This is already finished", "Go back to your assistant, and connect again if it isn't connected."];
    const tooOld = ["This page is too old", "Go back to your assistant and start again."];
    const say = async (res: Response) => [res.status, (await seen(res)).lines];
    expect(await say(await presses(at.env, FORM))).toEqual([409, finished]);
    expect(await say(await presses(at.env, FORM, ""))).toEqual([400, tooOld]);
    at.object.connection.mockClear();
    expect(await say(await presses(at.env, { id: "x" }, "__Host-connect-x=b"))).toEqual([400, tooOld]);
    expect(await say(await authorize(new Request(`${AT}/authorize`, { method: "POST", body: "{", headers: { "Content-Type": "application/json" } }), at.env))).toEqual([400, tooOld]);
    expect(at.object.connection).not.toHaveBeenCalled();
    // Two presses at once: the second one
    at.object.connection.mockResolvedValueOnce({ request: {}, who: { name: "a", host: "b" } });
    at.object.connected.mockResolvedValueOnce(false);
    expect(await say(await presses(at.env, FORM))).toEqual([409, finished]);
    expect(at.library.completeAuthorization).not.toHaveBeenCalled();
  });

  test("the first page, one step at a time", async () => {
    const page = (query: string, env: Partial<Env> = { OWNER_PIN: "246813" }) => seen(landing(new Request(`${AT}/${query}`), env as Env));
    expect(await page("")).toMatchObject({ lines: ["Which assistant do you use?", "ChatGPT", "Claude", "Muse", "Another one", "Settings", "Who made this?"], links: ["/?for=chatgpt", "/?for=claude", "/?for=muse", "/?for=other", "/settings"] });
    for (const [key, name] of [["chatgpt", "ChatGPT"], ["claude", "Claude"], ["other", "your assistant"]]) expect(await page(`?for=${key}`)).toMatchObject({ lines: ["Copy your address", `You need it next, in ${name}.`, `${AT}/mcp`, "Copy"], links: [`/?for=${key}&then=add`] });
    const muse = await page("?for=muse");
    expect([muse.lines[0], muse.lines[1], muse.lines.at(-1), muse.links]).toEqual(["Copy this message", "You need it next, in Muse.", "Copy", ["/?for=muse&then=add"]]);
    expect(muse.lines.join(" ")).toContain(`${AT}/muse.md`);
    expect(await page("?for=chatgpt&then=add")).toMatchObject({ lines: ["Add it in ChatGPT", expect.stringContaining("Add custom MCP server"), "Name it Pollen and paste the address.", expect.stringContaining("Create as a plugin"), "Open ChatGPT", "Copy it again"], links: ["https://chatgpt.com/plugins", "/?for=chatgpt"] });
    expect(await page("?for=claude&then=add")).toMatchObject({ lines: ["Add it in Claude", expect.stringContaining("Add custom connector"), expect.stringContaining("Continue"), expect.stringContaining("Connect"), "Open Claude", "Copy it again"], links: ["https://claude.ai/customize/connectors", "/?for=claude"] });
    expect(await page("?for=muse&then=add")).toMatchObject({ lines: ["Paste it in Muse", "Send it as a message. Muse does the rest.", "Copy it again"], links: ["/?for=muse"] });
    expect(await page("?for=other&then=add")).toMatchObject({ lines: ["Paste it in your assistant", "Look for “Add a connector” in its settings.", "Copy it again"], links: ["/?for=other"] });
    for (const [pin, title] of [[undefined, "Choose a PIN first"], ["12345", "Your PIN is too short"]] as const) {
      const { lines, links } = await page("", pin === undefined ? {} : { OWNER_PIN: pin });
      expect([lines[0], lines.at(-1), links]).toEqual([title, "I've done it", ["/"]]);
      expect(lines.join("\n")).toContain("Set the secret OWNER_PIN: a new PIN only you know, at least 6 characters.");
    }
  });
});

test("only the whole address of a chat app is known, and errors go to those and to this computer", () => {
  const known = { [CLAUDE]: "Claude", "https://claude.com/api/mcp/auth_callback": "Claude", "https://chatgpt.com/connector_platform_oauth_redirect": "ChatGPT", "https://agent.meta.ai/api/hatch/oauth/callback": "Muse" };
  for (const [address, name] of Object.entries(known)) expect([assistantAt(address), trusted(address)]).toEqual([name, true]);
  for (const address of ["https://chatgpt.com/other", OTHER, "https://localhost.example/", "https://127.0.0.1.example/", "app://localhost/", "nothing", ""]) expect([assistantAt(address), trusted(address)], address).toEqual([undefined, false]);
  for (const address of ["http://localhost:4000/back", "http://127.0.0.1/", "https://[::1]:1/"]) expect(trusted(address), address).toBe(true);
});

test("the grant and the refresh token are read as the library reads them", async () => {
  expect(["owner:grant:secret", "owner:grant", "owner::secret", "a:b:c:d", "", null, undefined].map(grantOf)).toEqual(["grant", undefined, undefined, undefined, undefined, undefined, undefined]);
  const token = (body: string, type: string | undefined = "application/x-www-form-urlencoded") => refreshTokenOf(new Request(`${AT}/token`, { method: "POST", body: new TextEncoder().encode(body), ...(type && { headers: { "Content-Type": type } }) }));
  const FORM = "grant_type=refresh_token&refresh_token=a%3Ab%3Ac";
  for (const type of ["application/x-www-form-urlencoded", "Application/X-WWW-Form-Urlencoded ; charset=utf-8"]) expect(await token(FORM, type)).toBe("a:b:c");
  expect([await token(FORM, "text/plain"), await token(FORM, ""), await token(FORM.replace("=refresh_token&", "=authorization_code&"))]).toEqual([null, null, null]);
});

test("the pages are in Finnish when the browser prefers it to English", () => {
  const said = { fi: "fi", "fi-FI,en;q=0.5": "fi", "en,fi;q=0.9": "en", "en;q=0.5, FI;q=0.8": "fi", "en; q=0.5, fi; q=0.9": "fi", "sv, fi;q=0.3": "fi", "fi;q=0": "en", "sv": "en", "": "en" };
  expect(Object.fromEntries(Object.keys(said).map((wanted) => [wanted, languageOf(wanted)]))).toEqual(said);
  expect(languageOf(null)).toBe("en");
});

test("every text is there in both languages, with what's put into it", () => {
  /** Each text by its place, with marks put into those that take something */
  const all = (what: unknown, at = ""): [string, string][] => {
    if (typeof what === "string") return [[at, what]];
    if (typeof what !== "function") return Object.entries(what as object).flatMap(([key, one]) => all(one, `${at}.${key}`));
    const marks = Array.from({ length: what.length }, (_, i) => `<${i}>`);
    const said = all(what(...marks), at);
    for (const mark of marks) expect(said.map(([, text]) => text).join(), at).toContain(mark);
    return said;
  };
  const [en, fi] = [all(WORDS.en), all(WORDS.fi)];
  expect(fi.map(([at]) => at)).toEqual(en.map(([at]) => at));
  for (const [i, [at, text]] of en.entries()) {
    expect(text.trim() && fi[i]![1].trim(), at).not.toBe("");
    expect(fi[i]![1], at).not.toBe(text);
  }
  expect([WORDS.en.pasteIn(undefined), WORDS.fi.pasteIn(undefined)]).toEqual(["Paste it in your assistant", "Liitä se avustajaasi"]);
  // The two that lead to Cloudflare say where to press
  for (const language of ["en", "fi"] as const) {
    const [own, other] = language === "en" ? ["Go to ", "Avaa "] : ["Avaa ", "Go to "];
    for (const text of [WORDS[language].newPin, WORDS[language].didntKnowMore, WORDS[language].setPin(6)[0]!]) {
      expect(text).toContain('<a href="https://dash.cloudflare.com" target="_blank" rel="noopener noreferrer">Cloudflare</a>');
      expect(text).toContain(own);
      expect(text).not.toContain(other);
    }
  }
});

test("every page is kept nowhere, shown inside no other one, and runs only its own scripts", async () => {
  const [plain, both] = [page({ language: "en", title: "A <b> & \"c\"" }), page({ language: "fi", title: "A", error: "<i>", body: '<form></form><a data-copy="x">', copies: true })];
  expect(Object.fromEntries(plain.headers)).toEqual({
    "content-type": "text/html; charset=utf-8",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "cache-control": "no-store",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
  });
  expect(both.headers.get("Content-Security-Policy")).toMatch(/ script-src 'sha256-[^']+=' 'sha256-[^']+=';/);
  const [one, two] = [await plain.text(), await both.text()];
  expect([plain.status, both.status]).toEqual([200, 200]);
  expect(one).toContain("<title>A &#60;b&#62; &#38; &#34;c&#34;</title>");
  expect(one).not.toMatch(/<script|http-equiv/);
  // The error comes first in the tab's title, and is read out
  expect(two).toContain("<title>Virhe: A</title>");
  expect(two).toContain('role="alert">&#60;i&#62;</p>');
  expect([one, two].map((html) => /data-busy="([^"]+)"/.exec(html)![1])).toEqual(["One moment…", "Hetki…"]);
  expect(await page({ language: "en", title: "A", error: "b" }).text()).toContain("<title>Error: A</title>");
});
