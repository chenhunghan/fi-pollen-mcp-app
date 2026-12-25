import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { randomBytes } from "node:crypto";
import { Keys } from "./keys.ts";
import type { Pollen } from "./object.ts";

export interface Env {
  /** Asked for before an assistant is connected and before the settings open */
  OWNER_PIN?: string;
  /** Set by the build while a copy has no update workflow: "owner/repo#branch", or "unknown" */
  UPDATES_OFF?: string;
  POLLEN: DurableObjectNamespace<Pollen>;
  /** The connected assistants */
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
}

/** Kept, and run, only inside the EU. Requests to the sources leave from the Worker (relay.ts). */
function inEu(objects: Env["POLLEN"]): Env["POLLEN"] {
  try {
    return objects.jurisdiction("eu");
  } catch (err) {
    // Only the runtime on a developer's computer says this. After any other error, going on would store the data anywhere
    if (err instanceof Error && err.message === "Jurisdiction restrictions are not implemented in workerd.") return objects;
    throw err;
  }
}

/** Never change the names: another name is a new, empty object. */
const object = (env: Env, name: string) => {
  const objects = inEu(env.POLLEN);
  return objects.get(objects.idFromName(name));
};
/** The one that does everything. */
export const mine = (env: Env) => object(env, "owner");

/** Never the promise: the request that made it can end first, and then the others would wait for ever */
let keys: Keys | undefined;
/** With a key that the server made at first use, and keeps in an object of its own. */
export async function keysOf(env: Env): Promise<Keys> {
  return (keys ??= new Keys(await object(env, "keyring").madeKey()));
}
export const newKey = (): string => randomBytes(32).toString("hex");
