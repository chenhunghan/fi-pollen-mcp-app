/**
 * Pine in the air, by the Finnish Meteorological Institute's three automatic
 * monitors, which EBAS publishes: a page with the last four weeks up to now, and
 * an archive that can be a week behind. What was seen of both: docs/sources.md.
 *
 * Only `pinaceae` is read, the pine family. Their column for spruce, `picea`, was
 * 0 for two years at all three, also while spruce flowered: it's broken, and it
 * would say "no spruce pollen". Their other plants aren't reliable either.
 */
import type { Point } from "../places.ts";
import { Tell } from "../tell.ts";
import { dateOf, type Day } from "../when.ts";
import { type Gate, HOSTS, HOUR, type Read, utf8, Without } from "./gate.ts";

export interface Monitor extends Point {
  id: string;
  name: string;
  /** For "272 km away" */
  town: string;
  file: string;
}
export const MONITORS: Monitor[] = [
  { id: "FI0038U", name: "Kumpula, Helsinki", town: "Helsinki", latitude: 60.2, longitude: 24.96, file: "TZ/WJ/2U/TZWJ-2UP7" },
  { id: "FI0019R", name: "Vehmasmäki, Kuopio", town: "Kuopio", latitude: 62.74, longitude: 27.54, file: "B7/B4/V7/B7B4-V7UE" },
  { id: "FI0096G", name: "Sammaltunturi, Pallas, a fell at 565 m", town: "Pallas, Lapland", latitude: 67.97, longitude: 24.12, file: "EK/DT/X8/EKDT-X8SY" },
];

/** Grains/m³ on a day, as a mean over the hours that were measured */
export interface PineDay {
  day: Day;
  mean: number;
  hours: number;
}
const LEAST_HOURS = 12;
const HOUR_MS = 3_600_000;

/** Days in Finland, those with enough measured hours. An hour that wasn't measured is often no row at all, and one can have more than one, so hours are counted, not rows. */
export function daysOf(hours: { at: number; value: number }[], now: number): PineDay[] {
  const measured = new Map<number, number>();
  for (const { at, value } of hours) {
    if (!Number.isFinite(at) || at > now + HOUR_MS) throw new Error("a time that can't be");
    // An hour can come twice, once with a value and once without
    if (value >= 0) measured.set(at, value);
  }
  const days = new Map<Day, { values: number[]; hours: Set<number> }>();
  for (const [at, value] of measured) {
    const day = dateOf(at);
    const one = days.get(day) ?? { values: [], hours: new Set() };
    one.values.push(value);
    days.set(day, { ...one, hours: one.hours.add(Math.floor(at / HOUR_MS)) });
  }
  return [...days]
    .map(([day, { values, hours }]) => ({ day, mean: values.reduce((a, b) => a + b) / values.length, hours: hours.size }))
    .filter(({ hours }) => hours >= LEAST_HOURS)
    .sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The JSON object that starts here, by its brackets. The page's script isn't run */
function objectAt(text: string, start: number): unknown {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      do i = text.indexOf('"', i + 1);
      while (i > 0 && text[i - 1] === "\\");
      if (i < 0) break;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new Error("broke off");
}

const TRACE = "Pollen pinaceae [1/m3]";
const FIGURE = "var fig = ";
interface Trace {
  name?: string;
  x: string[];
  y: { dtype: string; bdata: string };
}

export function readPage(html: string, now: number): PineDay[] {
  // Only the figure that holds it: the page has several, a megabyte in all
  const start = html.lastIndexOf(FIGURE, html.indexOf(`"${TRACE}"`));
  // Seen once: the same page without this figure, half an hour after it had it
  if (start < 0) throw html.includes(FIGURE) ? new Without() : new Error("another form");
  const { data } = objectAt(html, start + FIGURE.length) as { data: Trace[] };
  const { x, y } = data.find((t) => t.name === TRACE)!;
  const bytes = Buffer.from(y.bdata, "base64");
  if (y.dtype !== "f8" || bytes.length !== x.length * 8) throw new Error("another form");
  return daysOf(
    x.map((time, i) => ({ at: Date.parse(`${/^\d{4}-\d\d-\d\dT\d\d:\d\d(?=:)/.exec(time)?.[0]}Z`), value: bytes.readDoubleLE(i * 8) })),
    now,
  );
}

/** "time[336]" and its numbers on the next line, as OPeNDAP writes an array */
function numbersIn(text: string, name: string): number[] {
  const [, length, row = ""] = new RegExp(`^${name}\\[(\\d+)\\]\\r?\\n(.+)$`, "m").exec(text) ?? [];
  const numbers = row.split(",").map((n) => Number.parseFloat(n));
  if (numbers.length !== Number(length)) throw new Error("another form");
  return numbers;
}
const COLUMN = "v_pollen_pinaceae_amean";
const SINCE_1900 = Date.UTC(1900, 0, 1);
const MINUTE = 60_000;

export function readArchive(text: string, now: number): PineDay[] {
  const [times, values] = [numbersIn(text, "time"), numbersIn(text, COLUMN)];
  if (times.length !== values.length) throw new Error("another form");
  return daysOf(
    times.map((days, i) => ({ at: SINCE_1900 + Math.round((days * 24 * HOUR_MS) / MINUTE) * MINUTE, value: values[i]! })),
    now,
  );
}

/** Two weeks of hours */
const ROWS = 336;

export class Monitors {
  private gate: Gate;
  constructor(gate: Gate) {
    this.gate = gate;
  }

  /** The page or, when that can't be read now, whichever of its last answer and the archive goes further. `old` says why. */
  async days({ id, file }: Monitor): Promise<Read<PineDay[]>> {
    const { gate } = this;
    const page = await gate
      .read(HOSTS.monitors, `pine ${id}`, 3 * HOUR, () => gate.ask(HOSTS.monitors, `https://ebas-nrt.nilu.no/plot-html/${id}`, (body) => readPage(utf8(body), gate.now())))
      .catch((err: unknown) => {
        if (err instanceof Tell) return { at: 0, value: [], old: err.message };
        throw err;
      });
    if (!page.old) return page;
    try {
      const archive = await gate.read(HOSTS.archive, `pine archive ${id}`, 3 * HOUR, () => this.fromArchive(file));
      const last = (days: PineDay[]): Day => days.at(-1)?.day ?? "";
      return last(archive.value) > last(page.value) ? { ...archive, old: [page.old, archive.old].filter(Boolean).join(" ") } : page;
    } catch (err) {
      if (err instanceof Tell) return { ...page, old: `${page.old} ${err.message}` };
      throw err;
    }
  }

  private async fromArchive(file: string): Promise<PineDay[]> {
    const { gate } = this;
    const url = `https://thredds.nilu.no/thredds/dodsC/ebas_doi/${file}.nc`;
    const lengthOf = (body: Uint8Array): number => {
      const n = Number(/\btime = (\d+)\];/.exec(utf8(body))?.[1]);
      if (!(n > 0)) throw new Error("another form");
      return n;
    };
    // Or its length would be asked for with every question while its rows can't be read
    const length = await gate.ask(HOSTS.archive, `${url}.dds`, lengthOf, { of: file, last: false });
    const rows = `%5B${Math.max(0, length - ROWS)}:1:${length - 1}%5D`;
    return gate.ask(HOSTS.archive, `${url}.ascii?time${rows},${COLUMN}${rows}`, (body) => readArchive(utf8(body), gate.now()), { of: file });
  }
}
