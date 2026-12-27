/**
 * What the tools say. Each line says what kind of knowledge it is: said by Norkko,
 * measured or counted, calculated, or usual. They're never mixed, and what's
 * missing or old never reads as "no pollen".
 */
import type { Gate, Read } from "./data/gate.ts";
import { type Monitor, MONITORS, Monitors, type PineDay } from "./data/monitors.ts";
import { type Bulletin, FRESH_DAYS, type Level, type Levels, type Map as Codes, Norkko } from "./data/norkko.ts";
import { MODELLED, type Model, OpenMeteo } from "./data/openmeteo.ts";
import { BACK, type Conifer, type Counts, counts, type Station, STATIONS } from "./data/sweden.ts";
import { type Asked, nearest, PLACES, type Where, whereIs } from "./places.ts";
import { Tell } from "./tell.ts";
import { and, cut, MOST_CHARACTERS, own } from "./text.ts";
import { type Dates, type Plant, UNKNOWN, USUAL } from "./usual.ts";
import { isSeason, NORTHMOST, type Peak, peaks } from "./warmth.ts";
import { addDays, clock, dateOf, type Day, type Days, daysBetween, eachDay, hoursIn, sayAge, sayDate, sayDay, sayDays, sayLongDay, weekday } from "./when.ts";

/** A day's mean of pine, in grains/m³. Outside the season none of 1,869 station days reached 30, and four reached 10 */
const CLEAR = 30;
const SOME = 10;
/** An older measurement says nothing about today */
const MEASURED_DAYS = 3;
/** Within this, a monitor's town needn't be named in the first line */
const HERE_KM = 50;
/** Further away, Sweden's counts tell nothing */
const SWEDEN_KM = 400;
/** So many characters of the bulletin's two parts at most, so that the whole answer fits */
const MOST_WORDS = [2_600, 1_800] as const;

const ISNT_NONE = "That isn't “no pollen”.";
const NO_LEVEL = "“No level given” isn't “no pollen”.";
const NORKKO = "Turun yliopiston siitepölytiedotus (Norkko, https://norkko.fi/)";
const LEVELS = ["low", "moderate", "high"] as const;
const PLANTS: Record<string, string> = { Leppä: "alder", Pähkinäpensas: "hazel", Koivu: "birch", Heinät: "grass", Pujo: "mugwort", Tuoksukki: "ragweed" };
/** Anywhere in a word: "metsäkuusi". "Kuusi" is also "six", and showing one too many is better than hiding a spruce. Only 16, 60 and 600 are clearly numbers */
const SPRUCE = /havupu|kuuse|kuusi(?!toista|kym|sat)|kuust/i;
const CONIFERS = new RegExp(`mänt|männ|${SPRUCE.source}`, "i");
/** A line isn't cut to less than this. There are never 30 of them */
const LEAST_LINE = 150;

type Line = string | undefined | false;
const lines = (...all: Line[]): string => all.filter(Boolean).join("\n");
/** The answer, never too long: what's too much is taken from the longest lines, so each one is still there, and the last names the sources. */
export function whole(...all: Line[]): string {
  const said = all.filter((line): line is string => Boolean(line));
  const text = said.join("\n");
  if (text.length <= MOST_CHARACTERS) return text;
  said.unshift("NOT ALL: this answer was too long. Its longest lines are cut at “…”.");
  for (;;) {
    const over = said.join("\n").length - MOST_CHARACTERS;
    if (over <= 0) return said.join("\n");
    const longest = said.slice(0, -1).reduce((most, line, i) => (line.length > said[most]!.length ? i : most), 0);
    // One less for the quote that has to end again
    const short = cut(said[longest]!, Math.max(LEAST_LINE, said[longest]!.length - over) - 1);
    said[longest] = short.lastIndexOf("“") > short.lastIndexOf("”") ? `${short}”` : short;
  }
}
/** Then a bulletin comes only now and then. By Turku's counts, nothing usually starts before March or ends after September */
const isWinter = (today: Day): boolean => today.slice(5) >= "10-01" || today.slice(5) < "03-01";
/** No level for any of the places, which are all in it, now or in the days to come, and no line that could be one */
const isBare = ({ now, next, unread }: Codes): boolean => !unread.length && PLACES.every(({ name }) => isEmpty(now, name) && isEmpty(next, name));
/** When it isn't from a whole day */
const sayPart = (hours: number | undefined, whole: number): string => (hours !== undefined && hours < whole ? ` (${hours} hours)` : "");
/** A little isn't 0 */
const amount = (n: number): string => (n > 0 && n < 0.5 ? "under 1" : String(Math.round(n)));

type Tried<T> = Read<T> | { why: string };
/** One source's failure is told, and hides no other source. */
const tried = <T>(work: Promise<Read<T>>): Promise<Tried<T>> =>
  work.catch((err: unknown) => {
    if (err instanceof Tell) return { why: err.message };
    throw err;
  });

function sayLevels(all: Level[] | undefined, today: string): string {
  if (!all) return `not in this ${today}`;
  if (!all.length) return "no level given";
  return all.map(({ code, plant, level }) => (plant ? `${PLANTS[plant] ?? own(plant, 40)} ${LEVELS[level! - 1]}` : `${own(code, 40)} (meaning not known)`)).join(", ");
}
/** A legend can have them one day. Undefined when no place has a level of them */
function conifersIn(map: Codes | undefined): Codes | undefined {
  const only = (levels: Levels): Levels => Object.fromEntries(Object.entries(levels).map(([place, all]) => [place, all.filter(({ plant }) => plant && CONIFERS.test(plant))]));
  const found = map && { ...map, now: only(map.now), next: only(map.next), unread: [] };
  return found && [found.now, found.next].some((levels) => Object.values(levels).some((all) => all.length)) ? found : undefined;
}
const isEmpty = (levels: Levels, place: string): boolean => levels[place]?.length === 0;

export class Answers {
  private norkko: Norkko;
  private monitors: Monitors;
  private weather: OpenMeteo;
  private gate: Gate;

  constructor(gate: Gate) {
    this.gate = gate;
    this.norkko = new Norkko(gate);
    this.monitors = new Monitors(gate);
    this.weather = new OpenMeteo(gate);
  }
  /** Asked again after every wait: midnight can pass while a source is slow */
  private today = (): Day => dateOf(this.gate.now());

  // What Norkko says

  async now(asked: Asked): Promise<string> {
    const where = whereIs(asked);
    const [bulletin, model] = await Promise.all([this.norkko.newest(), where && tried(this.weather.model(where))]);
    const today = this.today();
    const { words, map } = bulletin;
    const day = newestOf(bulletin);
    if (!day && (!model || "why" in model)) throw new Tell([`Norkko's bulletin couldn't be read, so nothing is known here. ${ISNT_NONE}`, ...bulletin.missing, ...(model ? [model.why] : [])].join(" "));
    const [now, next] = words ? [words.now, words.next].map((p) => p.join(" ")) as [string, string] : ["", ""];
    return whole(
      day ? this.about(bulletin, day, today) : `Norkko's bulletin couldn't be read, so no level is known here. ${ISNT_NONE} ${bulletin.missing.join(" ")}`,
      sayCut(now, next),
      where?.km !== undefined && `Nearest of Norkko's 8 places: ${where.place.name}, ${where.km} km away.`,
      ...(map ? (where ? this.levelsAt(map, where.place.name, today) : this.levelsEverywhere(map, today)) : []),
      words && `Norkko's words${words.day === day ? "" : ` of ${sayDay(words.day, today)}`}: ${now ? own(now, MOST_WORDS[0]) : "none about the situation."}${next ? ` ${sayForecast(words.nextDays, today)}: ${own(next, MOST_WORDS[1])}` : " No forecast was found in the text."}`,
      model && where && sayModel(model, where, today),
      "For pine and spruce, ask pollen_conifers.",
      `Sources: ${[day && NORKKO, model && !("why" in model) && "CAMS ENSEMBLE via Open-Meteo (CC BY 4.0)"].filter(Boolean).join("; ")}.`,
    );
  }

  /** How old it is, and what couldn't be read of it. */
  private about({ words, map, missing, unsure, noText }: Bulletin, day: Day, today: Day): string {
    const isOld = daysBetween(day, today) > FRESH_DAYS;
    const why = missing.join(" ");
    const isUsual = isWinter(today) && !unsure && words?.day === day && map?.day === day && isBare(map);
    return [
      isOld ? `Norkko's newest bulletin${unsure ? " that could be read" : ""} is of ${sayLongDay(day)}, ${sayAge(day, today)}: not today's situation.${isUsual ? ` From October to February that's usual. ${ISNT_NONE.slice(0, -1)}: hazel and alder can start early.` : ""}` : `Norkko's bulletin of ${sayLongDay(day)}, ${sayAge(day, today)}.`,
      noText && sayNoText("its text", words, today),
      !map ? `NOT ALL: its levels by place couldn't be read. ${ISNT_NONE} ${why}` : unsure ? `${day < today ? "There may be a newer one. " : ""}${why}` : map.day < day && missing.length > 0 && `Its levels by place couldn't be read. ${why}`,
    ].filter(Boolean).join(" ");
  }

  private levelsAt({ day, now, next, nextDays, unread }: Codes, place: string, today: Day): (string | false)[] {
    if (isEmpty(now, place) && isEmpty(next, place)) return [`${place} on ${sayDay(day, today)}: no level given. ${ISNT_NONE}`, sayUnread(unread)];
    return [
      `${lastLevels(day, today)}${place} on ${sayDay(day, today)}: ${sayLevels(now[place], "bulletin")}. ${sayForecast(nextDays, today)}: ${sayLevels(next[place], "forecast")}.`,
      (isEmpty(now, place) || isEmpty(next, place)) && NO_LEVEL,
      sayUnread(unread),
      sayMeaning([now[place], next[place]]),
    ];
  }
  private levelsEverywhere({ day, now, next, nextDays, unread }: Codes, today: Day): (string | false)[] {
    if (PLACES.every(({ name }) => isEmpty(now, name) && isEmpty(next, name))) return [`On ${sayDay(day, today)}, no level is given for any of the 8 places. ${ISNT_NONE}`, sayUnread(unread)];
    const groups = new Map<string, string[]>();
    for (const { name } of PLACES) {
      const said = `${sayLevels(now[name], "bulletin")}. Forecast: ${sayLevels(next[name], "forecast")}.`;
      groups.set(said, [...(groups.get(said) ?? []), name]);
    }
    const none = [...groups.keys()].some((g) => g.includes("no level given"));
    return [
      `${lastLevels(day, today)}Levels on ${sayDay(day, today)}. ${sayForecast(nextDays, today)}, after them:`,
      ...[...groups].map(([said, places]) => `- ${places.join(", ")}: ${said}`),
      none && NO_LEVEL,
      sayUnread(unread),
      sayMeaning([...Object.values(now), ...Object.values(next)]),
    ];
  }

  // Pine and spruce

  async conifers(asked: Asked): Promise<string> {
    const where = whereIs(asked);
    const near = where ? [nearest(MONITORS, where)] : MONITORS.map((one) => ({ one, km: undefined }));
    const station = where && nearest(STATIONS, where);
    const inSweden = station && station.km <= SWEDEN_KM ? station : undefined;
    // Once: the day can change while a source is slow
    const season = isSeason(this.today());
    const estimates = where && season && where.latitude < NORTHMOST;
    const [bulletin, measured, pine, spruce, past, ahead] = await Promise.all([
      this.norkko.newest(),
      Promise.all(near.map(async ({ one, km }) => ({ one, km, read: await this.monitors.days(one) }))),
      inSweden && tried(counts(this.gate, inSweden.one, "pine")),
      inSweden && tried(counts(this.gate, inSweden.one, "spruce")),
      estimates && tried(this.weather.past(where)),
      estimates && tried(this.weather.ahead(where)),
    ]);
    const today = this.today();
    const said = this.sayConifers(bulletin, today);
    const levels = conifersIn(bulletin.map);
    const seen = measured.map(({ read }) => statusOf(read.value, today).what).filter((what) => what !== "unknown");
    return whole(
      said.cut,
      `Pine: ${where ? sayStatus(statusOf(measured[0]!.read.value, today), measured[0]!, today) : sayStatuses(measured, today)} Spruce: no fresh measurement in Finland${said.spruce ? ", but see Norkko's words" : ""}.`,
      ...(levels ? ["Norkko's levels, only those of conifers:", ...(where ? this.levelsAt(levels, where.place.name, today) : this.levelsEverywhere(levels, today))] : []),
      ...measured.map((m) => sayMeasured(m, today)),
      seen.length > 0 && `${CLEAR} or more is a clear sign of pine.${seen.includes("low") ? " A low number isn't “none”: the monitors miss some." : ""}`,
      said.text,
      inSweden ? saySweden(inSweden, { pine: pine!, spruce: spruce! }, today) : where && `Sweden's counts: no station within ${SWEDEN_KM} km.`,
      past && ahead ? sayEstimate(past, ahead, where!, today) : where && season && `Estimate from temperatures: none this far north, where it was weeks wrong.`,
      `Usual in Turku in 1974–2013: ${(["pine", "spruce"] as const).map((p) => `${p} from ${sayDate(USUAL[p].start[1])} to ${sayDate(USUAL[p].end[1])}, highest about ${sayDate(USUAL[p].top[1])}`).join("; ")}. Some years 10 days earlier or later, and later further north.`,
      "Their pollen can be seen as yellow dust, but gives symptoms only to a few, says Norkko.",
      !where && "With a place there's more: Sweden's counts and an estimate.",
      `Sources: ${[measured.some(({ read }) => read.value.length) && "FMI/EBAS (CC BY 4.0)", [pine, spruce].some((s) => s && !("why" in s)) && "Naturhistoriska riksmuseet (CC BY-SA 4.0)", (bulletin.words || levels) && NORKKO, past && ahead && !("why" in past || "why" in ahead) && "Open-Meteo (CC BY 4.0)", "Turun yliopisto, doi 10.5281/zenodo.53963 (CC BY 4.0)"].filter(Boolean).join("; ")}.`,
    );
  }

  /** The whole paragraphs that speak of them. */
  private sayConifers({ words, missing, unsure, noText }: Bulletin, today: Day): { text: string; spruce: boolean; cut?: string | false } {
    const gone = noText && sayNoText("the text of Norkko's newest bulletin", words, today);
    if (!words) return { text: `Norkko's words couldn't be read. ${missing.join(" ")}`, spruce: false, cut: gone };
    const isOld = daysBetween(words.day, today) > FRESH_DAYS;
    const [now, next] = [words.now, words.next].map((all) => all.filter((p) => CONIFERS.test(p)).join(" ")) as [string, string];
    const from = `${sayDay(words.day, today)}${isOld ? ` (${sayAge(words.day, today)}, not today's situation)` : ""}`;
    const newer = unsure ? ` There may be a newer one. ${missing.join(" ")}` : "";
    if (!now && !next) return { text: `No Finnish word for pine or spruce was found in the text of Norkko's bulletin of ${from}. It often has none.${newer}`, spruce: false, cut: gone };
    const quotes = [now && own(now, MOST_WORDS[0]), next && `${sayForecast(words.nextDays, today)}: ${own(next, MOST_WORDS[1])}`].filter(Boolean).join(" ");
    return { text: `Norkko, ${from}, only its paragraphs about conifers: ${quotes}${newer}`, spruce: !isOld && SPRUCE.test(`${now} ${next}`), cut: lines(gone, sayCut(now, next)) };
  }

  // What's usual

  usual(plant: Plant | keyof typeof UNKNOWN | "" | null | undefined): string {
    const row = (p: Plant): string => {
      const { years, start, top, end } = USUAL[p];
      const say = ([early, median, late]: Dates) => `${sayDate(median)} (${sayDate(early)}–${sayDate(late)})`;
      return `${p[0]!.toUpperCase()}${p.slice(1)}: from ${say(start)} to ${say(end)}, highest ${say(top)}.${years < 30 ? ` From ${years} years: in the other ${40 - years} it hardly flowered.` : ""}`;
    };
    const rows = plant ? [plant in USUAL ? row(plant as Plant) : UNKNOWN[plant as keyof typeof UNKNOWN]] : [...Object.keys(USUAL).map((p) => row(p as Plant)), ...Object.values(UNKNOWN)];
    return lines(
      "What was usual in Turku from 1974 to 2013, not what is now. Springs have changed since: birch's highest day came 9 days earlier in the later half. Further north it's later.",
      ...rows,
      "From when 5 % of the year's pollen had come to when 95 % had. In brackets: 8 years of 10 were between these days.",
      "Source: Turun yliopisto, Turun siitepölydata 1974–2013, doi 10.5281/zenodo.53963 (CC BY 4.0), percentiles computed.",
    );
  }
}

const newestOf = ({ words, map }: Bulletin): Day | undefined => [words?.day, map?.day].filter((d) => d !== undefined).sort().at(-1);
const sayNoText = (what: string, words: Bulletin["words"], today: Day): string => `NOT ALL: ${what} couldn't be read${words ? `, and the newest that could be is of ${sayDay(words.day, today)}` : ""}.`;
const lastLevels = (day: Day, today: Day): string => (daysBetween(day, today) > FRESH_DAYS ? "Last levels, not today's: " : "");
const sayForecast = (days: Days | undefined, today: Day): string => (days ? `Forecast for ${sayDays(days, today)}${days.to < today ? ", over now" : ""}` : "Forecast, for days that aren't told");
const sayCut = (now: string, next: string): string | false => (now.length > MOST_WORDS[0] || next.length > MOST_WORDS[1]) && "NOT ALL: Norkko's text is too long for this answer, and is cut at “…”. The whole is at https://norkko.fi/.";
const sayUnread = (unread: string[]): string | false => unread.length > 0 && `Also in the bulletin, not understood here: ${own(unread.join(" / "), 300)}`;
const sayMeaning = (all: (Level[] | undefined)[]): string | false => all.some((levels) => levels?.some((l) => l.level)) && "Low: some allergic people may get symptoms. Moderate: many may. High: most do.";

/** "Read on 14 May at 10:00", and why there's nothing newer */
const sayOld = ({ at, old, dayOnly }: Read<unknown>, today: Day): string => (old ? ` Read on ${sayDay(dateOf(at), today)}${dayOnly ? "" : ` at ${clock(at)}`}. ${old}` : "");

// Calculated

function sayModel(model: Tried<Model>, { place, km }: Where, today: Day): string {
  const name = `Model for ${km === undefined ? place.name : "the place you asked about"}`;
  if ("why" in model) return `${name}: not known. ${model.why}`;
  const { days, means, hours } = model.value;
  const from = days.findIndex((d) => d >= today);
  if (from < 0) return `${name}: not known for today.${sayOld(model, today)}`;
  const span = [...new Set([days[from]!, days.at(-1)!])].map(weekday).join("–");
  // It isn't known whether the model tells the 25th hour of the day when the clocks go back
  const all = MODELLED.map((plant) => ({ plant, some: means[plant].slice(from), parts: means[plant].map((n, i) => (n === null ? "" : sayPart(hours?.[plant][i], Math.min(24, hoursIn(days[i]!))))).slice(from) }));
  const shown = all.filter(({ some, parts }) => some.some((n, i) => n !== null && (n >= 1 || parts[i])));
  const partly = [...new Set(shown.flatMap(({ parts }) => parts.filter(Boolean)))].map((part) => `“${part.trim()}”`);
  const rest = all.filter((a) => !shown.includes(a));
  const [low, unknown] = [rest.filter(({ some }) => !some.includes(null)), rest.filter(({ some }) => some.includes(null))].map((some) => and(some.map((s) => s.plant)));
  return [
    `${name}, grains/m³ a day, ${span}:`,
    ...shown.map(({ plant, some, parts }) => `${plant} ${some.map((n, i) => (n === null ? "?" : `${amount(n)}${parts[i]}`)).join(", ")}.`),
    low && `Under 1: ${low}.`,
    unknown && `Not known on every day: ${unknown}.`,
    shown.some(({ some }) => some.includes(null)) && "“?” is not known.",
    partly.length > 0 && `${and(partly)}: the rest of that day is not known.`,
    "It can be far off: Norkko comes first.",
  ].filter(Boolean).join(" ") + sayOld(model, today);
}

function sayEstimate(past: Tried<[Day, number | null][]>, ahead: Tried<[Day, number | null][]>, { place, km }: Where, today: Day): string {
  const name = `Estimate from temperatures ${km === undefined ? `in ${place.name}` : "at the place you asked about"}`;
  const failed = [past, ahead].flatMap((t) => ("why" in t ? [t.why] : []));
  if ("why" in past || "why" in ahead) return `${name}: none. ${[...new Set(failed)].join(" ")}`;
  const peak = peaks(past.value, ahead.value, today.slice(0, 4));
  if (!peak) return `${name}: none, because some day's temperature is missing.${sayOld(past, today)}${sayOld(ahead, today)}`;
  const say = (p: Peak): string => ("on" in p ? `${p.on < today ? "was" : "is"} near ${sayDay(p.on, today)}` : `comes after ${sayDay(p.after, today)}`);
  return `${name}: pine's peak ${say(peak.pine)}, spruce's ${say(peak.spruce)}, usually within 5 days. It says nothing about how much.${sayOld(past, today)}${sayOld(ahead, today)}`;
}

// Measured

/** `day` is the one it was seen on. `less`: a newer one was measured, and had less */
type Status = { what: "unknown" } | { what: "clear" | "some" | "low"; day: Day; less: boolean };
interface Measured {
  one: Monitor;
  km: number | undefined;
  read: Read<PineDay[]>;
}

/** By the fresh days: the newest clear one, else the newest with some. One calm day doesn't hide what was just before it. */
export function statusOf(days: PineDay[], today: Day): Status {
  const fresh = days.filter((d) => daysBetween(d.day, today) <= MEASURED_DAYS);
  // As they're shown, so that a 30 that's told is a 30 here
  const isOver = (least: number) => (d: PineDay) => Math.round(d.mean) >= least;
  const newest = fresh.at(-1);
  if (!newest) return { what: "unknown" };
  for (const [what, least] of [["clear", CLEAR], ["some", SOME]] as const) {
    const found = fresh.findLast(isOver(least));
    if (found) return { what, day: found.day, less: found !== newest };
  }
  return { what: "low", day: newest.day, less: false };
}
function sayStatus(status: Status, { one, km = 0 }: Pick<Measured, "one" | "km">, today: Day): string {
  if (status.what === "unknown") return "not known today.";
  const { what, day, less } = status;
  const where = km > HERE_KM ? ` in ${one.town}, ${km} km away` : "";
  // Yesterday is as new as a whole day gets
  const when = less || daysBetween(day, today) > 1 ? ` on ${sayDay(day, today)}` : "";
  return `${{ clear: "in the air", some: "perhaps a little", low: "little or none seen" }[what]}${where}${when}${less ? ", less since" : ""}.`;
}
function sayStatuses(all: Measured[], today: Day): string {
  const groups = new Map<string, string[]>();
  for (const m of all) {
    const said = sayStatus(statusOf(m.read.value, today), { one: m.one, km: 0 }, today).slice(0, -1);
    groups.set(said, [...(groups.get(said) ?? []), m.one.town]);
  }
  return `${[...groups].map(([said, towns]) => `${said} in ${and(towns)}`).join("; ")}.`;
}

function sayMeasured({ one, km, read }: Measured, today: Day): string {
  const name = `${one.name}${km === undefined ? "" : ` (${km} km)`}`;
  const newest = read.value.at(-1);
  if (!newest) return read.old ? `The monitor in ${name} couldn't be read. ${read.old}` : `The monitor in ${name} has measured no whole day of pine in the last four weeks.`;
  const why = read.old ? ` Newer days couldn't be read. ${read.old}` : "";
  if (daysBetween(newest.day, today) > MEASURED_DAYS) return `The monitor in ${name} last measured on ${sayDay(newest.day, today)}, ${sayAge(newest.day, today)}: ${amount(newest.mean)} grains/m³ of the pine family. That says nothing about today.${why}`;
  // From the day that the first line tells
  const status = statusOf(read.value, today);
  const from = [addDays(newest.day, -2), ...("day" in status ? [status.day] : [])].sort()[0]!;
  const days = eachDay({ from, to: newest.day }).map((day) => {
    const found = read.value.find((d) => d.day === day);
    return `${sayDay(day, today)} ${found ? `${amount(found.mean)}${sayPart(found.hours, hoursIn(day))}` : "not known"}`;
  });
  return `Measured in ${name}, pine family, grains/m³ a day: ${days.join(", ")}.${why}`;
}

const sayTimes = (days: number): string => `${days} day${days === 1 ? "" : "s"}`;
/** Of Sweden only, never a word about Finland. */
function saySweden({ one, km }: { one: Station; km: number }, all: Record<Conifer, Tried<Counts>>, today: Day): string {
  const say = (tree: Conifer): string => {
    const read = all[tree];
    if ("why" in read) return `not known. ${read.why}`;
    const { newest, failed } = read.value;
    if (newest) return `${newest.count} on ${sayDay(newest.day, today)}${failed ? `, and since then the station failed on ${sayTimes(failed)}` : ""}.${read.old ? ` Newer ones couldn't be read. ${read.old}` : ""}`;
    if (read.old) return `not known. ${read.old}`;
    return failed ? `not known, the station failed on ${sayTimes(failed)}.` : `no counts published in the last ${BACK} days.`;
  };
  const [pine, spruce] = [say("pine"), say("spruce")];
  return `Counted in ${one.name}, Sweden (${km} km, across the ${one.across}), grains/m³ a day. ${pine === spruce ? `Pine and spruce: ${pine}` : `Pine: ${pine} Spruce: ${spruce}`}`;
}
