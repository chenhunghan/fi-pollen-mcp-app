/**
 * When each plant usually flowered in Turku from 1974 to 2013. Made by
 * scripts/usual.mjs from Turun yliopisto, "Turun siitepölydata 1974–2013",
 * doi 10.5281/zenodo.53963, CC BY 4.0. Changed: percentiles were computed.
 */

export interface Usual {
  /** So many of the 40 years had enough pollen to tell */
  years: number;
  /**
   * The day that 1 year in 10 was before, the middle one, and the day that 1 in 10
   * was after. `start` is when 5 % of the year's pollen had come, `end` when 95 % had.
   */
  start: Dates;
  top: Dates;
  end: Dates;
}
export type Dates = [early: string, median: string, late: string];

export const USUAL = {
  alder: { years: 39, start: ["03-05", "03-29", "04-11"], top: ["03-16", "04-08", "04-24"], end: ["04-21", "05-04", "05-26"] },
  birch: { years: 40, start: ["04-18", "05-03", "05-13"], top: ["04-27", "05-08", "05-21"], end: ["05-16", "05-27", "06-11"] },
  spruce: { years: 22, start: ["05-08", "05-18", "05-28"], top: ["05-12", "05-25", "06-03"], end: ["06-01", "06-17", "07-25"] },
  pine: { years: 40, start: ["05-18", "05-29", "06-08"], top: ["05-28", "06-05", "06-15"], end: ["06-12", "06-23", "07-05"] },
  grass: { years: 40, start: ["06-02", "06-08", "06-22"], top: ["06-21", "07-05", "07-24"], end: ["08-07", "08-16", "09-05"] },
  mugwort: { years: 40, start: ["07-16", "07-24", "07-29"], top: ["07-25", "08-05", "08-12"], end: ["08-15", "08-24", "09-11"] },
} satisfies Record<string, Usual>;
export type Plant = keyof typeof USUAL;
/** Norkko has levels for them, but this table can't have days */
export const UNKNOWN = {
  hazel: "Hazel: not known. Only 4 of the 40 years had enough of its pollen to tell.",
  ragweed: "Ragweed: not in these counts.",
} as const;
