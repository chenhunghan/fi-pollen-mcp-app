/**
 * The way to every source: how often its host is asked, how long it's left
 * alone after a failure, and what's kept of its answers. Everything it knows is in
 * the storage, so another process, or the server after a restart, knows it too.
 */
import { createHash } from "node:crypto";
import type { Kept } from "../kept.ts";
import { Tell } from "../tell.ts";
import { clock, dateOf, sayDay } from "../when.ts";
import { type Answer, NoAnswer, pauseOf, type Send } from "./send.ts";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** So long a failure is remembered. Waiting for a service that's down takes long each time */
export const AWAY = 2 * MINUTE;
/** An old answer is shown with its date when there's no newer one, but not for ever */
export const LASTS = 14 * DAY;

export interface Host {
  /** For the storage, and in HOST_IDS */
  id: string;
  /** Begins a sentence */
  name: string;
  /** Requests an hour at most */
  most: number;
  /** A 5xx says nothing about its other questions */
  apart?: true;
}
export const HOSTS = {
  file: { id: "siirto.siitepoly.fi", name: "Norkko's file", most: 6 },
  homepage: { id: "norkko.fi", name: "Norkko's homepage", most: 4 },
  monitors: { id: "ebas-nrt.nilu.no", name: "The page with FMI's monitors", most: 12, apart: true },
  archive: { id: "thredds.nilu.no", name: "The archive of FMI's monitors", most: 12 },
  sweden: { id: "api.pollenrapporten.se", name: "Sweden's pollen service", most: 12 },
  model: { id: "air-quality-api.open-meteo.com", name: "Open-Meteo's pollen model", most: 20 },
  past: { id: "archive-api.open-meteo.com", name: "Open-Meteo's weather archive", most: 20 },
  ahead: { id: "api.open-meteo.com", name: "Open-Meteo's weather forecast", most: 20 },
} as const satisfies Record<string, Host>;
/** On a computer, a reset waits for all of them */
export const HOST_IDS = Object.values(HOSTS).map((h) => h.id);

/** A whole answer has to be there in this time, and isn't larger than this */
const LIMITS = { ms: 20_000, bytes: 2_000_000 };

/** Runs one at a time for each host: on a computer over all of its processes */
export type Alone = <T>(name: string, run: () => Promise<T>) => Promise<T>;
/** One at a time for each host in this process, in the order they came. */
export function queues(): Alone {
  const last = new Map<string, Promise<unknown>>();
  return (name, run) => {
    const next = (last.get(name) ?? Promise.resolve()).then(run);
    last.set(
      name,
      next.catch(() => undefined),
    );
    return next;
  };
}
/** Whoever has waited this long for its turn doesn't ask any more: assistants give up after about a minute */
export const PATIENCE = 40_000;

export interface Read<T> {
  /** When it was read */
  at: number;
  value: T;
  /** Why it isn't newer, when it should be */
  old?: string;
}

/** A reader's word for an answer in the usual form that doesn't have what was asked for */
export class Without extends Error {}

/** Bytes that aren't UTF-8 are a failure, and never question marks in an answer */
export const utf8 = (body: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(body);

export class Gate {
  private kept: Kept;
  private send: Send;
  private alone: Alone;

  constructor(kept: Kept, send: Send, alone: Alone) {
    this.kept = kept;
    this.send = send;
    this.alone = alone;
  }

  now = (): number => this.kept.now();
  named: Kept["named"] = (...parts) => this.kept.named(...parts);

  /**
   * What `load` brings, `ms` old at most. When it can't be read again it's the last
   * answer, with the reason, or without one a Tell. Whoever asks for the same
   * meanwhile waits for it, but not for ever: `since` is when the question came.
   * `load` can't use this for the same host: it would wait for itself.
   */
  async read<T>(host: Host, name: string, ms: number, load: () => Promise<T>, since = this.now()): Promise<Read<T>> {
    const kept = () => this.kept.get<Read<T>>(name);
    const isFresh = (one: Read<T>): boolean => this.now() - one.at < ms;
    const had = kept();
    if (had && isFresh(had)) return had;
    try {
      return await this.alone(host.id, async () => {
        const meanwhile = kept();
        if (meanwhile && isFresh(meanwhile)) return meanwhile;
        if (this.now() - since >= PATIENCE) throw new Tell(`${host.name} wasn't asked this time: the answers before it took too long. Ask again in a minute.`);
        const read = { at: this.now(), value: await load() };
        this.write(name, read);
        return read;
      });
    } catch (err) {
      if (!had || !(err instanceof Tell)) throw err;
      return { ...had, old: err.message };
    }
  }

  private write(name: string, value: unknown): void {
    try {
      this.kept.put(name, value, LASTS);
    } catch {
      // No room in the storage. The answer is here all the same, and is only asked for again next time
    }
  }

  /** What `understand` makes of an answer. One that it can't use is a failure like any other, never an empty answer. */
  async ask<T>(host: Host, url: string, understand: (body: Uint8Array) => T): Promise<T> {
    // Only this question rests when its failure says nothing about the others: another station may be fine
    const question = { id: this.named("question", createHash("sha256").update(url).digest("base64url")), name: host.name };
    const { body } = await this.answer(host, question, url);
    try {
      return understand(body);
    } catch (err) {
      // Not what was thrown: its text could hold a part of the answer
      throw this.failed(question, err instanceof Without ? "came without what was asked for this time" : "answered in a form that this server doesn't know");
    }
  }

  /** An answer of 200, or a Tell with the reason. */
  private async answer(host: Host, question: { id: string; name: string }, url: string): Promise<Answer> {
    for (const { id } of [host, question]) {
      const away = this.kept.get<{ why: string }>(`away ${id}`);
      if (away) throw new Tell(away.why);
    }
    const limit = { what: `asked ${host.id}`, most: host.most, ms: HOUR };
    const allowed = this.kept.allow(limit);
    if (!allowed.ok) throw new Tell(`${host.name} has been asked ${host.most} times in the last hour, the most this server does. It can go on after ${this.after(allowed.waitMs)}.`);
    let answer: Answer;
    try {
      answer = await this.send(url, { ...LIMITS, again: () => this.kept.allow(limit).ok });
    } catch (err) {
      if (err instanceof NoAnswer) throw this.failed(host, "didn't answer");
      throw err;
    }
    const pause = pauseOf(answer, this.now());
    if (pause !== undefined) throw this.failed(host, "turned this server's request away", pause);
    if (answer.status !== 200) throw this.failed(answer.status < 500 || host.apart ? question : host, `answered with an error (${answer.status})`);
    return answer;
  }

  /** Remembers that it's in trouble, and says so. */
  private failed({ id, name }: { id: string; name: string }, what: string, ms = AWAY): Tell {
    const why = `${name} ${what}. It's asked again after ${this.after(ms)}.`;
    this.kept.put(`away ${id}`, { why }, ms);
    return new Tell(why);
  }
  /** With its day when that isn't today's, and never "tomorrow": it's kept. The minute after, so that it's true from its start on */
  private after(ms: number): string {
    const [today, at] = [dateOf(this.now()), this.now() + ms + MINUTE - 1];
    return `${clock(at)}${dateOf(at) === today ? "" : ` on ${sayDay(dateOf(at), today)}`}`;
  }
}
