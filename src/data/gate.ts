/**
 * The way to every source: how often its host is asked, how long it's left
 * alone after a failure, and what's kept of its answers. Everything it knows is in
 * the storage, so another process, or the server after a restart, knows it too.
 */
import { AsyncLocalStorage } from "node:async_hooks";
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
/** … and after another one within the hour. Every two minutes, one monitor that's away would use up the requests of the others. The host itself only when another question failed too, or one that always fails would close it for all */
export const STILL_AWAY = 20 * MINUTE;
/** An old answer is shown with its date when there's no newer one, but not for ever */
export const LASTS = 14 * DAY;

export interface Host {
  /** For the storage, and in HOST_IDS */
  id: string;
  /** Begins a sentence */
  name: string;
  /** Requests an hour at most */
  most: number;
  /** One question's 5xx says nothing about the others. Only when another one's follows, before any answer, does it */
  apart?: true;
}
export const HOSTS = {
  file: { id: "siirto.siitepoly.fi", name: "Norkko's file", most: 6 },
  homepage: { id: "norkko.fi", name: "Norkko's homepage", most: 4 },
  monitors: { id: "ebas-nrt.nilu.no", name: "The page with FMI's monitors", most: 12, apart: true },
  archive: { id: "thredds.nilu.no", name: "The archive of FMI's monitors", most: 12 },
  sweden: { id: "api.pollenrapporten.se", name: "Sweden's pollen service", most: 12, apart: true },
  model: { id: "air-quality-api.open-meteo.com", name: "Open-Meteo's pollen model", most: 20, apart: true },
  past: { id: "archive-api.open-meteo.com", name: "Open-Meteo's weather archive", most: 20, apart: true },
  ahead: { id: "api.open-meteo.com", name: "Open-Meteo's weather forecast", most: 20, apart: true },
} as const satisfies Record<string, Host>;
/** On a computer, a reset waits for all of them */
export const HOST_IDS = Object.values(HOSTS).map((h) => h.id);

/** A whole answer has to be there in this time, and isn't larger than this */
const LIMITS = { ms: 20_000, bytes: 2_000_000 };
/** A question that has taken so long, also waiting for its turn, asks for nothing more. Assistants give up after about a minute, and the last answer can take 20 seconds */
export const PATIENCE = 25_000;

const question = new AsyncLocalStorage<{ since?: number }>();
/** All that `run` asks for is one question. It begins with the first of it */
export const oneQuestion = <T>(run: () => T): T => question.run({}, run);

/** Runs one at a time for each host: on a computer over all of its processes. Whoever asked waits for `left` more milliseconds */
export type Alone = <T>(name: string, run: () => Promise<T>, left?: () => number) => Promise<T>;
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

export interface Read<T> {
  /** When it was read */
  at: number;
  value: T;
  /** Why it isn't newer, when it should be */
  old?: string;
  /** In a server for everybody, its time could show when somebody asked for it */
  dayOnly?: boolean;
}

/** What's otherwise in a server for everybody, by the hosts' ids */
export interface ForAll {
  /** Requests an hour, in place of the host's `most` */
  most: Record<string, number>;
  /** … and in place of LASTS, where what's kept shows what somebody asked about */
  lasts: Record<string, number>;
}

/** A reader's word for an answer in the usual form that doesn't have what was asked for */
export class Without extends Error {}

/** Bytes that aren't UTF-8 are a failure, and never question marks in an answer */
export const utf8 = (body: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(body);

export class Gate {
  private kept: Kept;
  private send: Send;
  private alone: Alone;
  forAll?: ForAll;

  constructor(kept: Kept, send: Send, alone: Alone) {
    this.kept = kept;
    this.send = send;
    this.alone = alone;
  }

  now = (): number => this.kept.now();
  /** How long the question that asks has taken. The first call begins the count */
  private taken(): number {
    const now = this.now();
    const asking = question.getStore();
    return asking ? now - (asking.since ??= now) : 0;
  }
  named: Kept["named"] = (...parts) => this.kept.named(...parts);

  /**
   * Runs it when its turn at this host has come. After PATIENCE it asks for nothing
   * then, but another question may have brought the same by that time. So it waits
   * for as long as an answer to one that was asked in time can take. A question that
   * has taken too long already doesn't begin to wait.
   */
  private async turn<T>(host: Host, run: () => Promise<T>): Promise<T> {
    const taken = this.taken();
    if (taken >= PATIENCE) throw this.late(host);
    const ms = PATIENCE + LIMITS.ms - taken;
    const end = this.now() + ms;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(this.late(host)), ms);
    });
    try {
      return await Promise.race([this.alone(host.id, run, () => end - this.now()), late]);
    } finally {
      clearTimeout(timer);
    }
  }
  private late = (host: Host): Tell => this.away([host.id]) ?? new Tell(`${host.name} wasn't asked this time: the answers before it took too long. Ask again in a minute.`);
  /** Why one of these rests, and of two the one that does so for longer. Version 0.1.2 didn't keep until when */
  private away(ids: string[]): Tell | undefined {
    const [longest] = ids.flatMap((id) => this.kept.get<{ why: string; until?: number }>(`away ${id}`) ?? []).sort((a, b) => (b.until ?? 0) - (a.until ?? 0));
    return longest && new Tell(longest.why);
  }

  /**
   * What `load` brings, `ms` old at most. When it can't be read again it's the last
   * answer, with the reason, or without one a Tell. Whoever asks for the same
   * meanwhile waits for it. `load` can't use this for the same host: it would wait
   * for itself.
   */
  async read<T>(host: Host, name: string, ms: number, load: () => Promise<T>): Promise<Read<T>> {
    const kept = () => this.kept.get<Read<T>>(name);
    const isFresh = (one: Read<T>): boolean => this.now() - one.at < ms;
    const had = kept();
    if (had && isFresh(had)) return had;
    try {
      return await this.turn(host, async () => {
        const meanwhile = kept();
        if (meanwhile && isFresh(meanwhile)) return meanwhile;
        const read = { at: this.now(), value: await load() };
        this.write(name, read, this.forAll?.lasts[host.id]);
        return read;
      });
    } catch (err) {
      if (!(err instanceof Tell)) throw err;
      // Not `had`: during a long wait it can have run out, or another question has read it anew
      const last = kept();
      if (!last) throw err;
      return isFresh(last) ? last : { ...last, old: err.message, ...(this.forAll && { dayOnly: true }) };
    }
  }

  private write(name: string, value: unknown, ms = LASTS): void {
    try {
      this.kept.put(name, value, ms);
    } catch {
      // No room in the storage. The answer is here all the same, and is only asked for again next time
    }
  }

  /**
   * What `understand` makes of an answer. One that it can't use is a failure like any
   * other, never an empty answer. When one thing takes several requests, each says what
   * it's `of`: they rest together, and only the `last` one's answer ends that.
   */
  async ask<T>(host: Host, url: string, understand: (body: Uint8Array) => T, { of = url, last = true }: { of?: string; last?: boolean } = {}): Promise<T> {
    // Only this question rests when its failure says nothing about the others: another station may be fine
    const question = { id: this.named("question", createHash("sha256").update(of).digest("base64url")), name: host.name };
    const { body } = await this.answer(host, question, url);
    try {
      const understood = understand(body);
      if (last) for (const name of [`failed ${host.id}`, `error ${host.id}`, `failed ${question.id}`]) this.kept.remove(name);
      return understood;
    } catch (err) {
      // Not what was thrown: its text could hold a part of the answer
      throw this.failed(question, err instanceof Without ? "came without what was asked for this time" : "answered in a form that this server doesn't know");
    }
  }

  /** An answer of 200, or a Tell with the reason. */
  private async answer(host: Host, question: { id: string; name: string }, url: string): Promise<Answer> {
    const away = this.away([host.id, question.id]);
    if (away) throw away;
    if (this.taken() >= PATIENCE) throw this.late(host);
    const most = this.forAll?.most[host.id] ?? host.most;
    const limit = { what: `asked ${host.id}`, most, ms: HOUR };
    const allowed = this.kept.allow(limit);
    if (!allowed.ok) throw new Tell(`${host.name} has been asked ${most} times in the last hour, the most this server does. It can go on after ${this.after(allowed.waitMs)}.`);
    let answer: Answer;
    try {
      const again = (): boolean => {
        // Not the source's failure, so nothing rests
        if (this.taken() >= PATIENCE) throw this.late(host);
        return this.kept.allow(limit).ok;
      };
      answer = await this.send(url, { ...LIMITS, again });
    } catch (err) {
      if (err instanceof NoAnswer) throw this.failed(question, "didn't answer", host);
      throw err;
    }
    const pause = pauseOf(answer, this.now());
    if (pause !== undefined) throw this.rest(host, "turned this server's request away", pause);
    if (answer.status !== 200) throw this.failed(question, `answered with an error (${answer.status})`, answer.status < 500 ? undefined : host, host.apart);
    return answer;
  }

  /** Remembers that a question failed, and says so. With `host`, the others may fail too. When it's `apart`, that takes two of them */
  private failed(question: { id: string; name: string }, what: string, host?: Host, apart = false): Tell {
    let ms = this.kept.get(`failed ${question.id}`) === undefined ? AWAY : STILL_AWAY;
    this.kept.put(`failed ${question.id}`, 1, HOUR);
    if (host) {
      const name = `${apart ? "error" : "failed"} ${host.id}`;
      const last = this.kept.get<string>(name);
      const areTwo = last !== undefined && last !== question.id;
      // Two are enough until it answers
      this.kept.put(name, apart && areTwo ? "two" : question.id, HOUR);
      if (areTwo || !apart) {
        // Never for longer when it's `apart`: one station's two counts would close the others for good
        const all = areTwo && !apart ? STILL_AWAY : AWAY;
        this.rest(host, what, all);
        ms = Math.max(ms, all);
      }
    }
    return this.rest(question, what, ms);
  }
  private rest({ id, name }: { id: string; name: string }, what: string, ms: number): Tell {
    const why = `${name} ${what}. It's asked again after ${this.after(ms)}.`;
    this.kept.put(`away ${id}`, { why, until: this.now() + ms }, ms);
    return new Tell(why);
  }
  /** With its day when that isn't today's, and never "tomorrow": it's kept. The minute after, so that it's true from its start on */
  private after(ms: number): string {
    const [today, at] = [dateOf(this.now()), this.now() + ms + MINUTE - 1];
    return `${clock(at)}${dateOf(at) === today ? "" : ` on ${sayDay(dateOf(at), today)}`}`;
  }
}
