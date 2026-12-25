import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { Answers } from "../../src/answers.ts";
import { Gate, queues } from "../../src/data/gate.ts";
import { send } from "../../src/data/send.ts";
import { openKept } from "../../src/local/files.ts";
import { FakeHosts } from "../emulator/hosts.ts";

const undo: (() => unknown)[] = [];
/** Runs after the test, the latest first. */
export const later = (fn: () => unknown): void => void undo.push(fn);
afterEach(async () => {
  for (const fn of undo.splice(0).reverse()) await fn();
});

export function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "fi-pollen-test-"));
  later(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return folder;
}

/** What's remembered, in memory only, with a clock that the test moves */
export function memory(now?: () => number) {
  const { kept, database, close } = openKept(undefined, now);
  later(close);
  return { kept, database };
}

/** The program's parts over imitated hosts, in memory only, with a clock that the test moves */
export async function program(now: string) {
  const clock = { at: Date.parse(now) };
  const hosts = await new FakeHosts(() => clock.at).start();
  process.env["FAKE_HOSTS"] = hosts.url;
  const { kept, database, close } = openKept(undefined, () => clock.at);
  later(() => {
    delete process.env["FAKE_HOSTS"];
    hosts.stop();
    close();
  });
  const gate = new Gate(kept, send, queues());
  return { clock, hosts, kept, database, gate, answers: new Answers(gate) };
}

/** Everything on the disk, as text */
export const onDisk = (folder: string): string =>
  readdirSync(folder, { recursive: true, encoding: "utf8", withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "latin1"))
    .join("\n");

/** Waits until something is true, however long this computer needs. */
export async function until<T>(what: string, look: () => T | Promise<T>, ms = 40_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error(`Waited in vain: ${what}`);
}
