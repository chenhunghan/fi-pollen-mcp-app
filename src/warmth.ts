/**
 * When pine and spruce should flower most, by the spring's warmth: the sum of what
 * each day's mean is over 5 °C since 1 March. Checked against Turku's counts: pine's
 * highest day was within 5 days of it in 85 % of the years, spruce's in 77 %. It says
 * nothing about how much pollen there is. What was checked: docs/sources.md.
 */
import type { Temperatures } from "./data/openmeteo.ts";
import { type Day, eachDay } from "./when.ts";

const BASE = 5;
export const PEAK = { pine: 220, spruce: 140 } as const;
export type Conifer = keyof typeof PEAK;
/** In Lapland it was wrong by over three weeks */
export const NORTHMOST = 66;

export const isSeason = (today: Day): boolean => today.slice(5) >= "04-01" && today.slice(5) <= "07-15";

/** The day it's reached, or the last one that it isn't by */
export type Peak = { on: Day } | { after: Day };

/** Undefined when a day's temperature isn't known: the sum would be too small, and the day too late. */
export function peaks(past: Temperatures, ahead: Temperatures, year: string): Record<Conifer, Peak> | undefined {
  const means = new Map([...ahead, ...past.filter(([, mean]) => mean !== null)]);
  const last = [...means.keys()].sort().at(-1)!;
  const sums: { day: Day; sum: number }[] = [];
  let sum = 0;
  for (const day of eachDay({ from: `${year}-03-01`, to: last })) {
    const mean = means.get(day);
    if (mean === undefined || mean === null) return undefined;
    sum += Math.max(0, mean - BASE);
    sums.push({ day, sum });
  }
  const of = (least: number): Peak => {
    const reached = sums.find((s) => s.sum >= least);
    return reached ? { on: reached.day } : { after: last };
  };
  return { pine: of(PEAK.pine), spruce: of(PEAK.spruce) };
}
