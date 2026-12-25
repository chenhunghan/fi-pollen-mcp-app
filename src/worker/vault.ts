/**
 * What keeps other people out: wrong PINs, assistants that were disconnected,
 * and connections on their way. Synchronous, so no request can come in between
 * counting and deciding.
 */
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import type { Kept } from "../kept.ts";
import { type Keys, randomId, same } from "./keys.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

export const LIMITS = {
  /** A shorter OWNER_PIN is refused, like a missing one */
  leastPin: 6,
  /** Wrong PINs from one address before it has to wait */
  wrong: 5,
  waitMs: 15 * MINUTE,
  /** Wrong PINs from everyone in 24 hours before none is accepted: guesses from many addresses run out too. Connected assistants go on, and a new OWNER_PIN starts over */
  wrongPerDay: 50,
  /** How long a page to connect an assistant is good */
  connectMs: 15 * MINUTE,
  /** How long a disconnected assistant is remembered: an unused connection ends after 60 days */
  disconnectedMs: 61 * DAY,
} as const;

export type PinAnswer = { ok: true } | { ok: false; why: "wrong" | "unset" } | { ok: false; why: "locked" | "locked-for-all"; waitMs: number };

/** An assistant that wants to be connected */
export interface Connecting {
  request: AuthRequest;
  /** `known`: its name when we know its address. `name`: what it calls itself, or its verified domain */
  who: { known?: string; name: string; host: string; ownComputer: boolean };
  /** Hash of the cookie that ties it to one browser */
  browser: string;
}

export class Vault {
  private kept: Kept;
  private keys: Keys;
  private pin: string | undefined;

  constructor(kept: Kept, keys: Keys, pin: string | undefined) {
    this.kept = kept;
    this.keys = keys;
    this.pin = pin;
  }

  // The PIN

  checkPin(typed: string, address: string): PinAnswer {
    const { pin, kept } = this;
    if (!pin || pin.length < LIMITS.leastPin) return { ok: false, why: "unset" };
    return kept.whole(() => {
      this.noticeNewPin(pin);
      const now = kept.now();
      const all = (kept.get<number[]>("wrong") ?? []).filter((at) => at > now - DAY);
      if (all.length >= LIMITS.wrongPerDay) return { ok: false, why: "locked-for-all", waitMs: (all[0] ?? now) + DAY - now };
      const name = `wrong ${address}`;
      const mine = kept.get<{ count: number; until?: number }>(name) ?? { count: 0 };
      if (mine.until && mine.until > now) return { ok: false, why: "locked", waitMs: mine.until - now };
      if (same(typed, pin)) {
        kept.remove(name);
        return { ok: true };
      }
      kept.put("wrong", [...all, now], DAY);
      const count = mine.count + 1;
      const locked = count >= LIMITS.wrong;
      kept.put(name, { count, ...(locked && { until: now + LIMITS.waitMs }) }, LIMITS.waitMs);
      return locked ? { ok: false, why: "locked", waitMs: LIMITS.waitMs } : { ok: false, why: "wrong" };
    });
  }

  /** Only the owner of the Cloudflare account can change it, so it ends a lock that someone else caused. It also closes the settings everywhere. */
  private noticeNewPin(pin: string): void {
    const mark = this.keys.fingerprint(pin);
    const before = this.kept.get<string>("pin");
    if (before === mark) return;
    if (before !== undefined) {
      this.kept.removeAll("wrong");
      this.closeSettings();
    }
    this.kept.put("pin", mark);
  }

  // The settings

  /** The cookie of open settings has this number. */
  settingsRound = (): number => this.kept.get<number>("round") ?? 0;
  /** Closes them in every browser. */
  closeSettings(): void {
    this.kept.put("round", this.settingsRound() + 1);
  }

  // Assistants

  /** The OAuth library can lose a disconnection to a renewal that started before it, so the ids are refused here whatever it still has. */
  disconnect(grant: string): void {
    this.kept.put(`gone ${grant}`, 1, LIMITS.disconnectedMs);
  }
  isDisconnected = (grant: string): boolean => this.kept.get(`gone ${grant}`) !== undefined;

  connecting(what: Connecting): string {
    const id = randomId();
    this.kept.put(`connecting ${id}`, what, LIMITS.connectMs);
    return id;
  }
  /** Undefined for a browser that didn't start it, too. */
  connection(id: string, browser: string): Connecting | undefined {
    const found = this.kept.get<Connecting>(`connecting ${id}`);
    return found && same(found.browser, browser) ? found : undefined;
  }
  /** True for the one request that ends it, however often the button was pressed. */
  connected = (id: string): boolean => this.kept.remove(`connecting ${id}`);
}
