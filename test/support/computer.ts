/** A person's computer: the built command, with a home folder of its own and imitated hosts. */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { Client, type ClientOptions } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { FakeHosts } from "../emulator/hosts.ts";
import { later, temporaryFolder } from "./setup.ts";

export const COMMAND = resolve("dist/index.js");

/** `now` is what its clock says when the test begins */
export async function computer(now?: string) {
  const shift = now ? Date.parse(now) - Date.now() : 0;
  const hosts = await new FakeHosts(() => Date.now() + shift).start();
  later(() => hosts.stop());
  const home = temporaryFolder();
  const env: Record<string, string> = { PATH: process.env["PATH"] ?? "", HOME: home, TMPDIR: home, NODE_OPTIONS: `--import=${resolve("test/support/offline.mjs")}`, FAKE_HOSTS: hosts.url, FAKE_SHIFT: String(shift) };
  /** `first` runs before the program, in the same process */
  const start = (args: string[] = [], first = ""): ChildProcessWithoutNullStreams => {
    const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(first)}`, COMMAND, ...args], { env });
    later(() => child.kill("SIGKILL"));
    return child;
  };
  return {
    hosts,
    folder: join(home, ".fi-pollen-mcp-app"),
    start,
    /** As in a terminal */
    run: (args: string[], typed = "") =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
        const child = start(args);
        let [stdout, stderr] = ["", ""];
        child.stdout.on("data", (d) => (stdout += d));
        child.stderr.on("data", (d) => (stderr += d));
        child.once("close", (code) => done({ code, stdout, stderr }));
        child.stdin.on("error", () => undefined).end(typed);
      }),
    async assistant(options?: ClientOptions): Promise<Client> {
      const client = new Client({ name: "test", version: "1" }, options);
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [COMMAND], env, stderr: "pipe" }));
      later(() => client.close().catch(() => undefined));
      return client;
    },
  };
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { content } = (await client.callTool({ name: `pollen_${name}`, arguments: args })) as { content: { text: string }[] };
  return content[0]?.text ?? "";
}
