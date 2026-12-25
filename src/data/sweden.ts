/** Pine and spruce counted in Sweden, across the sea: the only fresh counts of spruce that were found. What was seen: docs/sources.md. */
import { z } from "zod";
import type { Point } from "../places.ts";
import { addDays, dateOf, type Day, isDay } from "../when.ts";
import { type Gate, HOSTS, HOUR, type Read, utf8 } from "./gate.ts";

export interface Station extends Point {
  name: string;
  id: string;
  across: "sea" | "border";
}
const ID = "2a2a2a2a-2a2a-4a2a-aa2a-";
export const STATIONS: Station[] = [
  { name: "Stockholm", id: "2a2a2a303a32", across: "sea", latitude: 59.37, longitude: 18.06 },
  { name: "Umeå", id: "2a2a303a3138", across: "sea", latitude: 63.82, longitude: 20.3 },
  { name: "Piteå", id: "2a2a303a3231", across: "sea", latitude: 65.32, longitude: 21.48 },
  { name: "Kiruna", id: "2a2a303a3232", across: "border", latitude: 67.85, longitude: 20.3 },
];
const POLLEN = { pine: "2a313a323239", spruce: "2a313a323338" } as const;
export type Conifer = keyof typeof POLLEN;
/** Counts come up to a week late, so two weeks hold the newest */
export const BACK = 14;

const Answer = z.object({ items: z.array(z.object({ regionId: z.string(), pollenId: z.string(), date: z.string(), dailyCount: z.number().min(0).nullable(), technicalError: z.boolean().nullish() })) });

export interface Counted {
  day: Day;
  count: number;
}
export interface Counts {
  /** Undefined when no day has a count */
  newest?: Counted;
  /** Days without a count since the newest one that has it, or all of them: something went wrong at the station */
  failed: number;
}

export function readCounts(text: string, region: string, pollen: string): Counts {
  const { items } = Answer.parse(JSON.parse(text));
  const days = items.map((i) => {
    const day = i.date.slice(0, 10);
    // Another station's or plant's count would look the same
    if (!isDay(day) || i.regionId !== region || i.pollenId !== pollen) throw new Error("another form");
    return { day, count: i.technicalError ? null : i.dailyCount };
  });
  const counted = days.filter((d): d is Counted => d.count !== null).sort((a, b) => (a.day < b.day ? 1 : -1));
  const newest = counted[0];
  return { ...(newest && { newest }), failed: days.filter((d) => d.count === null && d.day > (newest?.day ?? "")).length };
}

export const counts = (gate: Gate, station: Station, conifer: Conifer): Promise<Read<Counts>> =>
  gate.read(HOSTS.sweden, `sweden ${station.name} ${conifer}`, 12 * HOUR, () => {
    const [region, pollen, today] = [ID + station.id, ID + POLLEN[conifer], dateOf(gate.now())];
    const query = new URLSearchParams({ region_id: region, pollen_id: pollen, start_date: addDays(today, -BACK), end_date: today, limit: "50" });
    return gate.ask(HOSTS.sweden, `https://api.pollenrapporten.se/v1/pollen-count?${query}`, (body) => readCounts(utf8(body), region, pollen));
  });
