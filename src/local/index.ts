/**
 * The command. Without a word after it, it's an MCP server on stdio for the
 * assistant that started it. The others are for the person, in a terminal.
 */
import { join } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import packageJson from "../../package.json" with { type: "json" };
import { Answers } from "../answers.ts";
import { Gate, HOST_IDS } from "../data/gate.ts";
import { send } from "../data/send.ts";
import { createServer } from "../server.ts";
import { Tell } from "../tell.ts";
import { aloneIn, clear, FILE, openFolder, openKept } from "./files.ts";

const HELP = `${packageJson.name} ${packageJson.version}, not made by Norkko, the University of Turku or the Finnish Meteorological Institute

An assistant starts it without anything after its name. You can use:
  reset     delete what was kept of the answers
`;

const say = (line: string): void => void process.stdout.write(`${line}\n`);

function runServer(): void {
  // Standard output belongs to MCP, and nothing is logged anywhere
  for (const way of ["log", "info", "debug", "warn", "error"] as const) console[way] = () => undefined;
  const folder = openFolder();
  const { kept } = openKept(join(folder, FILE));
  const answers = new Answers(new Gate(kept, send, aloneIn(folder)));
  // The assistant has gone
  process.stdin.once("end", () => process.exit()).once("close", () => process.exit());
  process.stdout.once("error", () => process.exit());
  serveStdio(() => createServer(answers));
}

async function main(command: string | undefined): Promise<void> {
  switch (command) {
    case undefined:
      return runServer();
    case "reset": {
      const folder = openFolder();
      await clear(folder, HOST_IDS);
      say(`Everything it kept is deleted from ${folder}.`);
      break;
    }
    default:
      say(HELP);
      process.exitCode = ["help", "--help", "-h", "--version", "-v"].includes(command) ? 0 : 1;
  }
}

try {
  await main(process.argv[2]);
} catch (err) {
  // Its own words. The rest is a fault, and its text could hold what was asked
  process.stderr.write(`${err instanceof Tell ? err.message : "Something in this program went wrong."}\n`);
  process.exitCode = 1;
}
