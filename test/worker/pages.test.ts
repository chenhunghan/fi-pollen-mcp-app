/** The pages of someone's own server, as fetched: what they say, and whom they keep out. */
import { describe, expect, test } from "vitest";
import { Keys } from "../../src/worker/keys.ts";
import { WORDS } from "../../src/worker/words.ts";
import { CLAUDE, field, heading, PIN, server } from "../support/server.ts";
import { seePage } from "../support/pages.ts";

const plain = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<[^>]+>/g, " ");

describe.each(["en", "fi"] as const)("every page, in %s", (language) => {
  const w = WORDS[language];
  const headers = { "Accept-Language": language === "fi" ? "fi-FI,en;q=0.5" : "en-GB" };
  const other = language === "fi" ? /\b(the|your|you|and|sign|this)\b/i : /\b(ja|sen|tämä\w*|palvelim\w+|avusta\w+|sinä|yhdist\w+)\b/i;
  /** Sees one page: its heading, and everything pages.ts asks of all of them */
  const see = async (res: Response | Promise<Response>, title: string, options: Parameters<typeof seePage>[3] = {}, status = 200) => {
    const html = await seePage(await res, `Server ${language}`, title, options);
    expect({ title: heading(html), status: (await res).status }).toEqual({ title, status });
    expect((await res).headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    // Other apps' own buttons and names stay in English
    expect(other.exec(plain(html.replace(/<b>[\s\S]*?<\/b>|<p class="say">[\s\S]*?<\/p>/g, "")))?.[0]).toBeUndefined();
    return html;
  };

  test("connecting an assistant", async () => {
    const at = await server();
    const get = (path: string) => at.get(path, { headers });
    await see(get("/"), w.which);
    for (const [key, name] of [["claude", "Claude"], ["chatgpt", "ChatGPT"]] as const) {
      expect(await see(get(`/?for=${key}`), w.copyAddress)).toContain(`data-copy="${at.origin}/mcp"`);
      await see(get(`/?for=${key}&then=add`), w.addIn(name));
    }
    await see(get("/?for=muse"), w.copyMessage);
    await see(get("/?for=muse&then=add"), w.pasteIn("Muse"));
    await see(get("/?for=other"), w.copyAddress);
    await see(get("/?for=other&then=add"), w.pasteIn(undefined));
    await see(get("/?for=constructor"), w.which);

    await see(get((await at.asking()).page), w.letUse("Claude"));
    await see(get((await at.asking("https://unknown.example/back", "Helsinki <b>Official</b>")).page), w.letUse("unknown.example"), { words: 50 });
    const own = await see(get((await at.asking("http://127.0.0.1:4000/back", "My app")).page), w.letUse(w.appHere));
    await see(at.send("/authorize", { id: field(own, "id"), pin: "wrong!" }, headers), w.letUse(w.appHere), { words: 50 }, 400);
    const done = await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.connected);
    expect(done).toContain(`http-equiv="refresh" content="0;url=http://127.0.0.1:4000/back?code=`);
    await see(at.send("/authorize", { id: field(own, "id"), pin: PIN }, headers), w.tooOld, {}, 400);
    await see(get("/no"), w.notConnected);
    await see(get("/authorize?client_id=none"), w.incomplete, {}, 400);
  });

  test("the settings", async () => {
    const at = await server({ bindings: { UPDATES_OFF: "someone/their-copy#main" } });
    const get = (path: string) => at.get(path, { headers });
    const send = (path: string, form: Record<string, string>) => at.send(path, form, headers);
    await see(get("/settings"), w.enterPin);
    await see(send("/settings", { pin: "000000" }), w.enterPin, {}, 400);
    await at.open();
    await see(get("/settings"), w.settings);
    await see(get("/settings?show=assistants"), w.nobodyCan);
    await at.connect(CLAUDE);
    await at.connect("https://unknown.example/back", "Something");
    const all = await see(get("/settings?show=assistants"), w.whoCan);
    const idOf = (name: string) => new RegExp(`show=assistants&#38;app=([^"]+)"><span>${name}<`).exec(all)?.[1] ?? "";
    const [claude, unknown] = [idOf("Claude"), idOf("Something")];
    await see(get(`/settings?show=assistants&app=${claude}`), w.disconnectWho("Claude"));
    expect(await see(get(`/settings?show=assistants&app=${unknown}`), w.disconnectWho("Something"))).toContain("unknown.example");
    await see(send("/settings", { action: "disconnect", app: claude }), w.disconnected("Claude"));
    const updates = await see(get("/settings?show=updates"), w.updatesTitle);
    const github = new URL(/href="(https:\/\/github\.com\/[^"]+)"/.exec(updates)![1]!.replaceAll("&#38;", "&"));
    expect(github.pathname).toBe("/someone/their-copy/new/main");
    expect(github.searchParams.get("filename")).toBe(".github/workflows/update-fi-pollen-mcp-app.yml");
    await see(send("/settings", { action: "close" }), w.settingsClosed);
    await see(get("/settings"), w.enterPin);
  });

  test("a server that isn't ready says what to do", async () => {
    const no = await server({ bindings: { OWNER_PIN: "" } });
    await see(no.get("/", { headers }), w.pinFirst, { technical: true }, 503);
    await see(no.send("/settings", { pin: "" }, headers), w.enterPin, {}, 400);
    const short = await server({ bindings: { OWNER_PIN: "12345" } });
    await see(short.get("/", { headers }), w.pinTooShort, { technical: true }, 503);
  });
});

describe("the settings are only the owner's", () => {
  test("without the PIN there's nothing to see or to press", async () => {
    const at = await server();
    const app = await at.connect();
    at.cookies.clear();
    for (const res of [at.get("/settings"), at.get("/settings?show=assistants"), at.send("/settings", { action: "close" }), at.send("/settings", { action: "disconnect", app: app.access_token.split(":")[1]! })]) {
      const html = await (await res).text();
      expect(heading(html)).toBe("Enter your PIN");
      expect(html).not.toContain("Claude");
    }
    expect((await app.renew(app.refresh_token)).ok).toBe(true);
  });

  test("other sites can't press the buttons", async () => {
    const at = await server();
    await at.open();
    const forms: Record<string, string>[] = [{ action: "close" }, { action: "disconnect", app: "x" }, { pin: PIN }];
    const theirs: Record<string, string>[] = [{ Origin: "https://evil.example" }, { Origin: "null" }, { Origin: "https://evil.example", "Sec-Fetch-Site": "same-origin" }];
    for (const headers of theirs) for (const form of forms) expect((await at.send("/settings", form, headers)).status).toBe(403);
    expect(heading(await (await at.get("/settings")).text())).toBe("Settings");
    // And the cookie isn't theirs to use: never sent along, never read by a script
    expect((await at.open()).headers.get("Set-Cookie")).toMatch(/^__Host-settings=.+; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900$/);
  });

  test("five wrong PINs close the door for 15 minutes, for that address and not for others", async () => {
    const at = await server();
    const error = async (pin: string) => /role="alert">([^<]+)/.exec(await (await at.send("/settings", { pin })).text())?.[1];
    for (let i = 0; i < 4; i++) expect(await error("000000")).toContain("isn&#39;t right");
    expect(await error("000000")).toContain("in 15 minutes");
    expect(await error(PIN)).toContain("in 15 minutes");
    expect((await at.send("/settings", { pin: PIN }, { "CF-Connecting-IP": "192.0.2.1" })).status).toBe(303);
    // The same for connecting an assistant
    const html = await (await at.get((await at.asking()).page)).text();
    expect((await at.send("/authorize", { id: field(html, "id"), pin: PIN })).status).toBe(400);
  });

  test("they close by themselves after 15 minutes, also for a browser that keeps the cookie", async () => {
    const at = await server();
    const namespace = await at.mf.getDurableObjectNamespace("POLLEN");
    const keys = new Keys(await (namespace.get(namespace.idFromName("keyring")) as unknown as { madeKey(): Promise<string> }).madeKey());
    const title = async (until: number) => {
      at.cookies.set("__Host-settings", keys.sign("settings", { round: 0, pin: keys.fingerprint(PIN), until }));
      return heading(await (await at.get("/settings")).text());
    };
    expect([await title(Date.now() + 600_000), await title(Date.now() - 1)]).toEqual([WORDS.en.settings, WORDS.en.enterPin]);
  });

  test("a new PIN closes settings that were open with the old one", async () => {
    const at = await server();
    await at.open();
    expect(heading(await (await at.get("/settings")).text())).toBe("Settings");
    await at.mf.dispose();
    const same = await server({ bindings: { OWNER_PIN: "135790" }, folder: at.folder });
    for (const [name, value] of at.cookies) same.cookies.set(name, value);
    expect(heading(await (await same.get("/settings")).text())).toBe("Enter your PIN");
  });

  test("closing them closes them in every browser", async () => {
    const at = await server();
    await at.open();
    const elsewhere = new Map(at.cookies);
    await at.send("/settings", { action: "close" });
    for (const [name, value] of elsewhere) at.cookies.set(name, value);
    expect(heading(await (await at.get("/settings")).text())).toBe("Enter your PIN");
  });
});
