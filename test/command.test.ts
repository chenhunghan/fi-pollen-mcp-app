import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { HOST_IDS } from "../src/data/gate.ts";
import { clear, FILE, locked, lockOf, openKept } from "../src/local/files.ts";
import { HELSINKI, KUOPIO } from "./emulator/hosts.ts";
import { call, computer } from "./support/computer.ts";
import { later, onDisk, program, temporaryFolder, until } from "./support/setup.ts";

const ended = (child: { once(event: "exit", fn: (code: number | null) => void): unknown }) => new Promise<number | null>((done) => child.once("exit", done));
const HOME = { place: "Helsinki" };
const HELLO = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } };

describe("the command", () => {
  test("answers an assistant, and what it read is there the next time, in a folder that only this person can read", async () => {
    const pc = await computer();
    const first = await pc.assistant();
    expect(await call(first, "now", HOME)).toContain("birch high");
    await first.close();
    expect(await call(await pc.assistant(), "now", HOME)).toContain("birch high");
    expect(pc.hosts.asked.sort()).toEqual(["file", "model"]);
    if (process.platform !== "win32") {
      expect(statSync(pc.folder).mode & 0o777).toBe(0o700);
      for (const file of readdirSync(pc.folder)) expect(statSync(join(pc.folder, file)).mode & 0o077, file).toBe(0);
    }
  });

  test("two assistants at once: each source is asked once", async () => {
    const pc = await computer();
    const [one, two] = await Promise.all([pc.assistant(), pc.assistant()]);
    const all = await Promise.all([call(one, "conifers"), call(two, "conifers"), call(one, "conifers", { place: "Kuopio" }), call(two, "conifers", { place: "Kuopio" })]);
    for (const text of all) expect(text).toContain("Measured in Vehmasmäki, Kuopio");
    expect(pc.hosts.asked.filter((a) => /file|monitor/.test(a)).sort()).toEqual(["file", "monitor FI0019R", "monitor FI0038U", "monitor FI0096G"]);
    expect(new Set(pc.hosts.heard.map((h) => h.path)).size).toBe(pc.hosts.heard.length);
  });

  test("ends with its assistant, also while a service hasn't answered", async () => {
    const pc = await computer();
    let answer = (): void => undefined;
    pc.hosts.instead = () => new Promise((done) => (answer = () => done(undefined)));
    const child = pc.start();
    const end = ended(child);
    const say = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say(HELLO);
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "pollen_now", arguments: {} } });
    await until("the service to be asked", () => pc.hosts.heard.length === 1);
    const left = Date.now();
    child.stdin.end();
    expect(await end).toBe(0);
    // Not only once the service has been given up
    expect(Date.now() - left).toBeLessThan(10_000);
    answer();
  });

  test("ends at once and without a word when nobody reads its answers any more, also while a service hasn't answered", async () => {
    const pc = await computer();
    pc.hosts.instead = () => new Promise(() => undefined);
    const child = pc.start();
    const end = ended(child);
    let [answers, faults] = ["", ""];
    child.stdout.on("data", (d) => (answers += d));
    child.stderr.on("data", (d) => (faults += d));
    const say = (message: object) => child.stdin.on("error", () => undefined).write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    say(HELLO);
    await until("the first answer", () => answers.includes("\n"));
    say({ method: "notifications/initialized" });
    say({ id: 2, method: "tools/call", params: { name: "pollen_now", arguments: {} } });
    await until("the service to be asked", () => pc.hosts.heard.length === 1);
    const left = Date.now();
    child.stdout.destroy();
    say({ id: 3, method: "ping" });
    expect([await end, faults]).toEqual([0, ""]);
    expect(Date.now() - left).toBeLessThan(10_000);
  });

  test.runIf(process.platform !== "win32")("only the protocol is on standard output, and nothing is logged, whatever a library says", async () => {
    const child = (await computer()).start([], "process.on('SIGUSR2', () => { for (const way of ['log', 'info', 'debug', 'warn', 'error']) console[way](way + ' secret'); process.stderr.write('.'); })");
    let [answers, others] = ["", ""];
    child.stdout.on("data", (d) => (answers += d));
    child.stderr.on("data", (d) => (others += d));
    child.stdin.write(`${JSON.stringify(HELLO)}\n`);
    await until("the first answer", () => answers.includes("\n"));
    child.kill("SIGUSR2");
    await until("the library to have spoken", () => others.includes("."));
    expect(others).toBe(".");
    expect(answers).not.toContain("secret");
  });

  test.runIf(process.platform !== "win32" && process.getuid?.() !== 0)("a fault of its own is told without its text", async () => {
    const pc = await computer();
    mkdirSync(pc.folder);
    writeFileSync(join(pc.folder, FILE), "", { mode: 0o400 });
    for (const args of [[], ["reset"]]) expect(await pc.run(args)).toEqual({ code: 1, stdout: "", stderr: "Something in this program went wrong.\n" });
    expect(existsSync(join(pc.folder, FILE))).toBe(true);
  });

  test("where somebody asked about is only roughly on the disk, and a place that isn't known not at all", async () => {
    const pc = await computer();
    const client = await pc.assistant();
    await call(client, "now", { latitude: 62.24, longitude: 25.75 });
    expect(await call(client, "now", { place: "Esimerkkilä" })).toContain("isn't in the bulletin");
    const saved = onDisk(pc.folder);
    expect(saved).toContain("62.2 25.8");
    for (const asked of ["62.24", "25.75", "Esimerkk", "esimerkk"]) expect(saved.replace(/Esimerkkikoivut/g, "")).not.toContain(asked);
  });

  test("reset deletes everything, also a damaged file", async () => {
    const pc = await computer();
    await call(await pc.assistant(), "now", HOME);
    expect(onDisk(pc.folder)).toContain("60.2 24.9");
    expect(await pc.run(["reset"])).toMatchObject({ code: 0, stdout: expect.stringContaining("Everything it kept is deleted") });
    expect(onDisk(pc.folder)).not.toContain("60.2 24.9");
    const { database, close } = openKept(join(pc.folder, FILE));
    expect(database.all("SELECT * FROM kept")).toEqual([]);
    close();
    writeFileSync(join(pc.folder, FILE), "x".repeat(8192));
    expect(await pc.run([])).toMatchObject({ code: 1, stderr: expect.stringContaining("is damaged. Delete it with the command reset") });
    expect(await pc.run(["reset"])).toMatchObject({ code: 0 });
    expect(existsSync(join(pc.folder, FILE))).toBe(false);
  });

  test("after a reset, an assistant that's open goes on: it asks again", async () => {
    const pc = await computer();
    const open = await pc.assistant();
    await call(open, "now");
    expect(await pc.run(["reset"])).toMatchObject({ code: 0 });
    expect(await call(open, "now")).toContain("birch high");
    // And it shares what it has with the next one
    await call(await pc.assistant(), "now");
    expect(pc.hosts.asked).toEqual(["file", "file"]);
  });

  test("reset waits for whichever host is being asked, so nothing is written down after it", async () => {
    // One that's missing in the list wouldn't be waited for
    const at = await program("2027-06-02T10:00:00+03:00");
    at.hosts.bulletin.day = "2027-05-01";
    at.hosts.instead = (h) => (h.path.endsWith(HELSINKI) || h.path.endsWith(KUOPIO) ? { body: "no trace" } : undefined);
    await Promise.all([at.answers.now(HOME), at.answers.conifers(HOME)]);
    expect(new Set(HOST_IDS)).toEqual(new Set(at.database.all("SELECT name FROM kept WHERE name LIKE 'times asked %'").map((r) => String(r["name"]).slice(12))));
    for (const service of [HOST_IDS[0]!, HOST_IDS.at(-1)!]) {
      const folder = temporaryFolder();
      const { kept, close } = openKept(join(folder, FILE));
      later(close);
      let answer = (): void => undefined;
      const asking = locked(join(folder, lockOf(service)), () => new Promise<void>((done) => (answer = () => done(kept.put("something", 1)))));
      const reset = clear(folder, HOST_IDS);
      answer();
      expect(kept.get("something")).toBe(1);
      await Promise.all([asking, reset]);
      expect(kept.get("something")).toBeUndefined();
    }
  });

  test("an unknown word explains what there is, and touches nothing", async () => {
    const pc = await computer();
    expect(await pc.run(["setup"])).toMatchObject({ code: 1, stdout: expect.stringContaining("reset     delete what was kept of the answers") });
    for (const word of ["--help", "help", "-h", "--version", "-v"]) expect(await pc.run([word]), word).toMatchObject({ code: 0, stdout: expect.stringMatching(/^fi-pollen-mcp-app \d+\.\d+\.\d+/) });
    expect(existsSync(pc.folder)).toBe(false);
  });
});
