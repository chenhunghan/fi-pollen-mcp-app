/**
 * The one object that does everything: it asks the sources,
 * keeps what they said, and answers the assistants. There's one named "owner", and a second
 * one, "keyring", that only keeps the key.
 */
import { DurableObject } from "cloudflare:workers";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { type Database, Kept } from "../kept.ts";
import { Answers } from "../answers.ts";
import { Gate, queues } from "../data/gate.ts";
import { createServer } from "../server.ts";
import { type Env, keysOf, newKey } from "./env.ts";
import { type Relay, relayed, through } from "./relay.ts";
import { type Connecting, Vault } from "./vault.ts";

/** Which assistant asks, added by index.ts once its token was checked */
export const GRANT = "X-Connected";

/** The SDK's own logger writes to the console */
const QUIET = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

function databaseOf(storage: DurableObjectStorage): Database {
  const all: Database["all"] = (sql, ...values) => storage.sql.exec(sql, ...values).toArray();
  return {
    all,
    run(sql, ...values) {
      all(sql, ...values);
      return Number(all("SELECT changes() AS n")[0]?.["n"]);
    },
    whole: (work) => storage.transactionSync(work),
  };
}

interface Parts {
  kept: Kept;
  vault: Vault;
  answers: Answers;
}

export class Pollen extends DurableObject<Env> {
  private parts: Promise<Parts> | undefined;

  /** Only asked of the object "keyring". Made at first use, and the same ever after. */
  madeKey(): string {
    const kept = new Kept(databaseOf(this.ctx.storage));
    if (kept.get("key") === undefined) kept.put("key", newKey());
    return kept.get<string>("key")!;
  }

  private open(): Promise<Parts> {
    this.parts ??= keysOf(this.env).then((keys) => {
      const kept = new Kept(databaseOf(this.ctx.storage), keys);
      return { kept, vault: new Vault(kept, keys, this.env.OWNER_PIN), answers: new Answers(new Gate(kept, relayed, queues())) };
    });
    this.parts.catch(() => (this.parts = undefined));
    return this.parts;
  }

  /** An assistant's request, already checked by index.ts. */
  answer(request: Request, relay: Relay): Promise<Response> {
    return through(relay, () => this.fetch(request));
  }
  /** Also called by the version before, while an update is under way. */
  override async fetch(request: Request): Promise<Response> {
    const { vault, answers } = await this.open();
    if (vault.isDisconnected(request.headers.get(GRANT) ?? "")) return new Response(null, { status: 401 });
    return createMcpHandler(() => createServer(answers), { logger: QUIET }).fetch(request);
  }

  // For the pages

  async checkPin(typed: string, address: string) {
    return (await this.open()).vault.checkPin(typed, address);
  }
  async allow(...limits: Parameters<Kept["allow"]>) {
    return (await this.open()).kept.allow(...limits);
  }
  async settingsRound() {
    return (await this.open()).vault.settingsRound();
  }
  async closeSettings() {
    (await this.open()).vault.closeSettings();
  }
  async connecting(what: Connecting) {
    return (await this.open()).vault.connecting(what);
  }
  async connection(id: string, browser: string) {
    return (await this.open()).vault.connection(id, browser);
  }
  async connected(id: string) {
    return (await this.open()).vault.connected(id);
  }
  async disconnect(grant: string) {
    (await this.open()).vault.disconnect(grant);
  }
  async areDisconnected(grants: string[]) {
    const { vault } = await this.open();
    return grants.map(vault.isDisconnected);
  }
}
