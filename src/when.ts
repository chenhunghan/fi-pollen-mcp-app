/** Days and times in Finland. A day is a text such as "2026-12-26", so that it can't turn into another one somewhere else. */

const DAY = 86_400_000;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Helsinki", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

export type Day = string;
export interface Days {
  from: Day;
  to: Day;
}

const partsOf = (at: number): Record<string, string> => Object.fromEntries(FORMAT.formatToParts(at).map(({ type, value }) => [type, value]));

export function dateOf(at: number): Day {
  const p = partsOf(at);
  return `${p["year"]}-${p["month"]}-${p["day"]}`;
}
/** "15:04" */
export function clock(at: number): string {
  const p = partsOf(at);
  return `${p["hour"]}:${p["minute"]}`;
}

/** Days are counted without a place: every one of them has 24 hours here */
const utc = (day: Day): number => Date.parse(`${day}T00:00:00Z`);
const dayAt = (ms: number): Day => new Date(ms).toISOString().slice(0, 10);
export const isDay = (text: string): boolean => !Number.isNaN(utc(text)) && dayAt(utc(text)) === text;
export const addDays = (day: Day, n: number): Day => dayAt(utc(day) + n * DAY);
export const daysBetween = (from: Day, to: Day): number => Math.round((utc(to) - utc(from)) / DAY);
export const eachDay = ({ from, to }: Days): Day[] => Array.from({ length: Math.max(0, daysBetween(from, to) + 1) }, (_, i) => addDays(from, i));

/** How long it is in Finland: 23 or 25 hours when the clocks change, which they do before noon */
export function hoursIn(day: Day): number {
  const noon = (d: Day): number => Number(clock(utc(d) + DAY / 2).slice(0, 2));
  return 24 + noon(addDays(day, -1)) - noon(day);
}

/** A day as Finns write it, "14.5.2027". Undefined when there's no such day */
export function finnishDay(day: string, month: string, year: string): Day | undefined {
  const found = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isDay(found) ? found : undefined;
}

const split = (day: Day) => ({ name: WEEKDAYS[(new Date(utc(day)).getUTCDay() + 6) % 7]!, n: Number(day.slice(8)), month: MONTHS[Number(day.slice(5, 7)) - 1]!, year: day.slice(0, 4) });
export const weekday = (day: Day): string => split(day).name.slice(0, 3);
/** "14 May", with its year when that isn't this one */
export function sayDay(day: Day, today: Day): string {
  const { n, month, year } = split(day);
  return `${n} ${month}${year === today.slice(0, 4) ? "" : ` ${year}`}`;
}
/** "29 May", of "05-29": the same day of any year */
export const sayDate = (date: string): string => `${Number(date.slice(3))} ${MONTHS[Number(date.slice(0, 2)) - 1]}`;
/** "Friday 14 May 2027" */
export function sayLongDay(day: Day): string {
  const { name, n, month, year } = split(day);
  return `${name} ${n} ${month} ${year}`;
}
/** "15–17 May", or "30 April – 2 May" */
export function sayDays({ from, to }: Days, today: Day): string {
  if (from === to) return sayDay(from, today);
  return from.slice(0, 7) === to.slice(0, 7) ? `${split(from).n}–${sayDay(to, today)}` : `${sayDay(from, today)} – ${sayDay(to, today)}`;
}
/** "today", "yesterday", "67 days old" */
export function sayAge(day: Day, today: Day): string {
  const n = daysBetween(day, today);
  return n === 0 ? "today" : n === 1 ? "yesterday" : `${n} days old`;
}
