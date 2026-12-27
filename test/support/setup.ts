import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterEach, vi } from "vitest";
import { Answers } from "../../src/answers.ts";
import { Gate, queues } from "../../src/data/gate.ts";
import { NoAnswer, send, type Send } from "../../src/data/send.ts";
import { openKept } from "../../src/local/files.ts";
import { createServer } from "../../src/server.ts";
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

/**
 * The tools as an assistant asks them, over imitated hosts that take their time, with
 * a clock that runs as fast as it can. `takes` says how long a host needs: undefined
 * when it never answers.
 */
export function timed(now: string, takes: (host: string) => number | undefined, over = (send: Send) => new Gate(memory(Date.now).kept, send, queues())) {
  vi.useFakeTimers({ now: Date.parse(now) });
  later(() => vi.useRealTimers());
  const hosts = new FakeHosts();
  const answers = new Answers(
    over((url, { ms }) => {
      const { host, pathname, search } = new URL(url);
      const heard = { method: "GET", host, path: pathname + search, headers: {} };
      hosts.heard.push(heard);
      const needs = takes(host) ?? Infinity;
      return new Promise((done, failed) => {
        setTimeout(() => {
          if (needs > ms) return failed(new NoAnswer());
          const { status = 200, headers = {}, body = "" } = hosts.usual(heard);
          done({ status, headers, body: typeof body === "string" ? new TextEncoder().encode(body) : body });
        }, Math.min(needs, ms));
      });
    }),
  );
  const handler = createMcpHandler(() => createServer(answers));
  return {
    hosts,
    /** What's said, and after how many seconds */
    async ask(name: string, args: object): Promise<{ text: string; after: number }> {
      const start = Date.now();
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: `pollen_${name}`, arguments: args } });
      const res = await handler.fetch(new Request("https://some.example.com/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body }));
      const { result } = JSON.parse((await res.text()).replace(/^[^{]*/, "")) as { result: { content: { text: string }[] } };
      return { text: result.content[0]!.text, after: (Date.now() - start) / 1000 };
    },
    /** Runs the clock on until all of these are done */
    async all<T>(asked: Promise<T>[]): Promise<T[]> {
      let done = false;
      const all = Promise.all(asked).finally(() => (done = true));
      while (!done) await vi.advanceTimersByTimeAsync(500);
      return all;
    },
  };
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
