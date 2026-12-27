/** The folder and the file on a person's computer. */
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { Gate, HOSTS, HOUR, oneQuestion, PATIENCE } from "../src/data/gate.ts";
import { aloneIn, clear, DIRECTORY_VARIABLE, FILE, locked, openFolder, openKept } from "../src/local/files.ts";
import { later, temporaryFolder } from "./support/setup.ts";

const posix = process.platform !== "win32";
const readOnly = (file: string) => (writeFileSync(file, ""), chmodSync(file, 0o400), file);

test.runIf(posix)("the folder can be another one, and becomes this person's only, also when it was there before", () => {
  const [umask, before] = [process.umask(), process.env[DIRECTORY_VARIABLE]];
  later(() => {
    process.umask(umask);
    if (before === undefined) delete process.env[DIRECTORY_VARIABLE];
    else process.env[DIRECTORY_VARIABLE] = before;
  });
  const folder = join(temporaryFolder(), "kept");
  mkdirSync(folder, { mode: 0o755 });
  expect(DIRECTORY_VARIABLE).toBe("FI_POLLEN_MCP_APP_DIR");
  process.env["FI_POLLEN_MCP_APP_DIR"] = folder;
  expect(openFolder()).toBe(folder);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
  expect(existsSync(join(homedir(), ".fi-pollen-mcp-app", folder))).toBe(false);
});

describe("the lock", () => {
  test("isn't waited for without end, and is free again afterwards", async () => {
    const file = join(temporaryFolder(), "one.lock");
    let go = (): void => undefined;
    const first = locked(file, () => new Promise<void>((done) => (go = done)));
    await expect(locked(file, async () => "too early", 100)).rejects.toThrow("Another assistant on this computer is still asking the same service");
    go();
    await first;
    await expect(locked(file, () => Promise.reject(new Error("its own fault")))).rejects.toThrow("its own fault");
    expect(await locked(file, async () => "free", 100)).toBe("free");
  });

  test("is only waited for when another process has it: in this one each takes its turn, however long it takes", async () => {
    const folder = temporaryFolder();
    const alone = aloneIn(folder, 50);
    const slow = alone("a.example", () => new Promise((done) => setTimeout(() => done("slow"), 300)));
    expect(await Promise.all([slow, alone("a.example", async () => "next"), alone("b.example", async () => "other")])).toEqual(["slow", "next", "other"]);
    let go = (): void => undefined;
    const elsewhere = locked(join(folder, "fetch-a.example.lock"), () => new Promise<void>((done) => (go = done)));
    await expect(alone("a.example", async () => "too early")).rejects.toThrow("Another assistant on this computer");
    go();
    await elsewhere;
  });

  test("is waited for no longer than a question goes on asking", async () => {
    const folder = temporaryFolder();
    let go = (): void => undefined;
    const elsewhere = locked(join(folder, "fetch-a.example.lock"), () => new Promise<void>((done) => (go = done)));
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    later(() => vi.useRealTimers());
    let said = "";
    const second = aloneIn(folder)("a.example", async () => "asked").catch((err: Error) => err.message).then((text) => (said = text));
    await new Promise((r) => setTimeout(r, 50));
    vi.setSystemTime(start + PATIENCE - 1_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(said).toBe("");
    vi.setSystemTime(start + PATIENCE + 1);
    expect(await second).toMatch(/^Another assistant on this computer is still asking/);
    go();
    await elsewhere;
    expect(await aloneIn(folder)("a.example", async () => "asked")).toBe("asked");
  });

  test("is no longer waited for by questions that have ended, so the next one doesn't stand behind them", async () => {
    const folder = temporaryFolder();
    let go = (): void => undefined;
    const elsewhere = locked(join(folder, `fetch-${HOSTS.file.id}.lock`), () => new Promise<void>((done) => (go = done)));
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    later(() => vi.useRealTimers());
    const { kept, close } = openKept();
    later(close);
    const gate = new Gate(kept, vi.fn(), aloneIn(folder));
    const said: string[] = [];
    const all = ["one", "two", "three", "four"].map((name) => oneQuestion(() => gate.read(HOSTS.file, name, HOUR, async () => name)).catch((err: Error) => said.push(err.message)));
    const after = async (ms: number) => (vi.setSystemTime(start + ms), await new Promise((r) => setTimeout(r, 500)), said.length);
    expect(await after(0)).toBe(0);
    expect(await after(PATIENCE + 1)).toBe(1);
    // Each began at the same time, and none waits for more than 45 seconds from then on
    expect(await after(44_000)).toBe(1);
    const ended = await after(45_001);
    go();
    await elsewhere;
    expect(ended).toBe(4);
    await Promise.all(all);
  });

  test("that can't be had at all is a fault at once, not somebody else's turn", async () => {
    const file = join(temporaryFolder(), "one.lock");
    writeFileSync(file, "x".repeat(8192));
    await expect(locked(file, async () => "never", 200)).rejects.toThrow("not a database");
  });
});

describe("the file", () => {
  test("changes that fail halfway leave nothing, and the next ones work", () => {
    const { kept, close } = openKept();
    later(close);
    const half = () =>
      kept.whole(() => {
        kept.put("a", 1);
        throw new Error("halfway");
      });
    expect(half).toThrow("halfway");
    expect(kept.get("a")).toBeUndefined();
    kept.whole(() => kept.put("a", 2));
    expect(kept.get("a")).toBe(2);
  });

  test.runIf(posix && process.getuid?.() !== 0)("one that can't be written isn't called damaged, and reset doesn't delete it", async () => {
    const folder = temporaryFolder();
    const file = readOnly(join(folder, FILE));
    expect(() => openKept(file)).toThrow("readonly");
    await expect(clear(folder, [])).rejects.toThrow("readonly");
    expect(existsSync(file)).toBe(true);
  });

  test("a damaged one goes with all that belongs to it", async () => {
    const folder = temporaryFolder();
    for (const name of [FILE, `${FILE}-journal`]) writeFileSync(join(folder, name), "x".repeat(8192));
    expect(() => openKept(join(folder, FILE))).toThrow("is damaged. Delete it with the command reset");
    await clear(folder, []);
    for (const name of [FILE, `${FILE}-journal`]) expect(existsSync(join(folder, name)), name).toBe(false);
    rmSync(folder, { recursive: true });
  });

  test("an old Node.js is told as such, and its warnings are only silenced for a moment", () => {
    const warn = process.emitWarning;
    const during: unknown[] = [];
    const without = vi.spyOn(process, "getBuiltinModule").mockImplementation(() => void during.push(process.emitWarning));
    later(() => without.mockRestore());
    expect(() => openKept()).toThrow(/needs Node\.js 22\.19 or newer, and this is v/);
    expect(during).toHaveLength(1);
    expect(during[0]).not.toBe(warn);
    expect(process.emitWarning).toBe(warn);
  });
});
