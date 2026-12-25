/** One request for public data. An answer that leads elsewhere isn't followed. */
import packageJson from "../../package.json" with { type: "json" };

/** Says who really asks: never a browser */
export const USER_AGENT = `${packageJson.name}/${packageJson.version} (+${packageJson.homepage.replace("#readme", "")})`;

export interface Answer {
  status: number;
  headers: Record<string, string>;
  /** As they came: only their reader knows how they're written */
  body: Uint8Array;
}
export interface Limits {
  /** The whole answer has to be there in this time */
  ms: number;
  /** Unpacked */
  bytes: number;
  /** Counts one more request, for when the same has to be asked for twice. False when there have been enough */
  again: () => boolean;
}
export type Send = (url: string, limits: Limits) => Promise<Answer>;

/** Nothing came back that could be read to its end */
export class NoAnswer extends Error {}

/** Asks, and has the answer as soon as it begins. */
export const begin = (url: string, signal: AbortSignal, packed?: { headers: Record<string, string> }): Promise<Response> => fetch(url, { ...packed, headers: { "User-Agent": USER_AGENT, Accept: "*/*", ...packed?.headers }, redirect: "manual", signal });

/** Reads the answer that `ask` brings to its end, within the limits. */
export async function read({ ms, bytes }: Limits, ask: (signal: AbortSignal) => Promise<Response | undefined>): Promise<Answer> {
  // Not AbortSignal.timeout(): on Cloudflare that keeps the object awake for all this time, also after the answer
  const late = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NoAnswer()), ms);
  });
  const whole = async (): Promise<Answer> => {
    const res = await ask(late.signal);
    if (!res) throw new NoAnswer();
    const start = { status: res.status, headers: Object.fromEntries(res.headers) };
    // A no is one as soon as it begins. Were its page lost on the way, the host would be asked again in spite of it
    if (pauseOf(start, 0) !== undefined) {
      res.body?.cancel().catch(() => undefined);
      return { ...start, body: new Uint8Array() };
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      if ((size += chunk.length) > bytes) throw new NoAnswer();
      chunks.push(chunk);
    }
    const body = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      body.set(chunk, at);
      at += chunk.length;
    }
    return { ...start, body };
  };
  try {
    // One that comes by way of the Worker's handler doesn't hear the signal
    return await Promise.race([whole(), tooLate]);
  } catch {
    throw new NoAnswer();
  } finally {
    clearTimeout(timer);
    late.abort();
  }
}

export const send: Send = (url, limits) => read(limits, (signal) => begin(url, signal));

const MINUTE = 60_000;
/** How long a host is left alone after a no, unless it asks for longer */
const PAUSE = { 403: 60 * MINUTE, 429: 15 * MINUTE } as Record<number, number>;
const LONGEST = 24 * 60 * MINUTE;

/** Milliseconds to leave the host alone, or undefined when the answer isn't a no */
export function pauseOf({ status, headers }: Omit<Answer, "body">, now: number): number | undefined {
  const least = PAUSE[status];
  if (least === undefined) return undefined;
  const after = headers["retry-after"] ?? "";
  const asked = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - now || 0;
  return Math.min(Math.max(asked, least), LONGEST);
}
