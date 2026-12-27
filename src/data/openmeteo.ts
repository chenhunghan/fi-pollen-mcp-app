/** Open-Meteo: the CAMS model's pollen, and each day's temperature since 1 March. What was seen: docs/sources.md. */
import { z } from "zod";
import { type Point, rounded } from "../places.ts";
import { addDays, dateOf, type Day, isDay } from "../when.ts";
import { type Gate, HOSTS, HOUR, type Read, utf8 } from "./gate.ts";

export const MODELLED = ["alder", "birch", "grass", "mugwort", "ragweed"] as const;
export type Modelled = (typeof MODELLED)[number];
/** The model has no more days than this */
const DAYS = 4;
const LEAST_HOURS = 12;

/** Grains/m³ as a day's mean. Null when it isn't known */
export interface Model {
  days: Day[];
  means: Record<Modelled, (number | null)[]>;
  /** How many hours of each day are known. Version 0.1.2 didn't keep it */
  hours?: Record<Modelled, number[]>;
}
const values = z.array(z.number().nullable());

export function readModel(text: string): Model {
  const { hourly } = z.object({ hourly: z.object({ time: z.array(z.string()).min(1), ...Object.fromEntries(MODELLED.map((p) => [`${p}_pollen`, values])) }) }).parse(JSON.parse(text)) as { hourly: { time: string[] } & Record<string, (number | null)[]> };
  // Local time, as it was asked for
  const dayOf = hourly.time.map((t) => t.slice(0, 10));
  const days = [...new Set(dayOf)];
  if (!days.every(isDay)) throw new Error("another form");
  const knownOf = (plant: Modelled) => {
    const all = hourly[`${plant}_pollen`]!;
    if (all.length !== dayOf.length) throw new Error("another form");
    return days.map((day) => all.filter((v, i): v is number => dayOf[i] === day && v !== null));
  };
  const mean = (known: number[]) => (known.length < LEAST_HOURS ? null : known.reduce((a, b) => a + b) / known.length);
  const each = <T>(of: (known: number[]) => T) => Object.fromEntries(MODELLED.map((p) => [p, knownOf(p).map(of)])) as Record<Modelled, T[]>;
  return { days, means: each(mean), hours: each((known) => known.length) };
}

export type Temperatures = [day: Day, mean: number | null][];
export function readTemperatures(text: string): Temperatures {
  const { daily } = z.object({ daily: z.object({ time: z.array(z.string()).min(1), temperature_2m_mean: values }) }).parse(JSON.parse(text));
  if (daily.time.length !== daily.temperature_2m_mean.length || !daily.time.every(isDay)) throw new Error("another form");
  return daily.time.map((day, i) => [day, daily.temperature_2m_mean[i]!]);
}

export class OpenMeteo {
  private gate: Gate;
  constructor(gate: Gate) {
    this.gate = gate;
  }

  private read<T>(host: (typeof HOSTS)["model" | "past" | "ahead"], path: string, at: Point, more: Record<string, string>, hours: number, understand: (text: string) => T): Promise<Read<T>> {
    const { gate } = this;
    // Never finer than this, neither sent nor kept
    const { latitude, longitude } = rounded(at);
    const query = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude), ...more, timezone: "Europe/Helsinki" });
    return gate.read(host, gate.named(host.id, `${latitude} ${longitude}`), hours * HOUR, () => gate.ask(host, `https://${host.id}/v1/${path}?${query}`, (body) => understand(utf8(body))));
  }

  model = (at: Point): Promise<Read<Model>> => this.read(HOSTS.model, "air-quality", at, { hourly: MODELLED.map((p) => `${p}_pollen`).join(","), forecast_days: String(DAYS) }, 6, readModel);

  /** Each day's mean since 1 March, up to yesterday */
  past(at: Point): Promise<Read<Temperatures>> {
    const today = dateOf(this.gate.now());
    return this.read(HOSTS.past, "archive", at, { start_date: `${today.slice(0, 4)}-03-01`, end_date: addDays(today, -1), daily: "temperature_2m_mean" }, 12, readTemperatures);
  }
  /** Today and the 6 days after it, and the 2 before: the other one may have been read yesterday, and would leave a hole */
  ahead = (at: Point): Promise<Read<Temperatures>> => this.read(HOSTS.ahead, "forecast", at, { daily: "temperature_2m_mean", past_days: "2", forecast_days: "7" }, 12, readTemperatures);
}
