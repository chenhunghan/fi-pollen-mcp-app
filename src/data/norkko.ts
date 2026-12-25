/**
 * Norkko, the pollen bulletin of the University of Turku: its text file, and its
 * homepage, which can be newer by weeks outside the season. What was seen of
 * both: docs/sources.md.
 */
import { PLACES } from "../places.ts";
import { Tell } from "../tell.ts";
import { decode, tidy } from "../text.ts";
import { dateOf, type Day, type Days, daysBetween, finnishDay } from "../when.ts";
import { type Gate, HOSTS, HOUR, type Read, utf8 } from "./gate.ts";

/** From Monday to Friday there's a new one every second or third day. An older one isn't today's situation */
export const FRESH_DAYS = 4;

/** What stands after a place: each a code as it came, with its meaning where the file explains it */
export interface Level {
  code: string;
  /** As the file's legend names it, "Koivu" */
  plant?: string;
  /** 1 is low, 3 is high */
  level?: number;
}
/** A place that isn't in it isn't in the bulletin. An empty one has no level given */
export type Levels = Record<string, Level[]>;
/** The file's codes. The homepage has none */
export interface Map {
  day: Day;
  now: Levels;
  next: Levels;
  nextDays?: Days;
  /** Its lines that weren't understood, as they came */
  unread: string[];
}
export interface Words {
  day: Day;
  /** Paragraphs, unchanged */
  now: string[];
  next: string[];
  nextDays?: Days;
}
export interface FromFile {
  map: Map;
  /** Missing when the file has no text with a date and an end */
  words?: Words;
}

const DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const dayIn = (line: string | undefined, today: Day): Day | undefined => {
  const [, d, m, y] = DATE.exec(line ?? "") ?? [];
  const day = y && finnishDay(d!, m!, y);
  // A bulletin from tomorrow is a slip, and how old it is can't be told
  return day && day <= today ? day : undefined;
};
/** "15.05.2027 - 17.05.2027", and as the homepage has it, "27.-29.6.2026" */
export function daysIn(line: string | undefined): Days | undefined {
  const [, d1, m1, y1, d2, m2, y2] = /^(\d{1,2})\.(?:(\d{1,2})\.)?(\d{4})?\s*[-–]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(line ?? "") ?? [];
  const to = y2 && finnishDay(d2!, m2!, y2);
  const from = to && finnishDay(d1!, m1 ?? m2!, y1 ?? y2);
  return from && from <= to ? { from, to } : undefined;
}

/** "Leppä L, Pähkinäpensas C": what each letter stands for in this file */
function legendIn(lines: string[]): Record<string, string> {
  const line = lines.find((l) => l.startsWith("Tunnukset:")) ?? "";
  const parts = line.slice("Tunnukset:".length).split(",").map((part) => /^(.+) (\p{Lu})$/u.exec(part.trim()));
  return Object.fromEntries(parts.flatMap((found) => (found ? [[found[2]!, found[1]!]] : [])));
}
function levelOf(code: string, legend: Record<string, string>): Level {
  const plant = /^(\p{Lu})\1{0,2}$/u.test(code) ? legend[code[0]!] : undefined;
  return plant ? { code, plant, level: code.length } : { code };
}
/** Whether a line begins with one of the 8 places, and what follows */
const PLACE = new RegExp(`^(${PLACES.map((p) => p.name).join("|")})(?!\\p{L})(.*)$`, "u");
function levelsIn(lines: string[], legend: Record<string, string>, unread: string[]): Levels {
  const levels: Levels = {};
  for (const line of lines) {
    const [, place, codes = ""] = PLACE.exec(line) ?? [];
    if (!place || levels[place]) unread.push(line);
    else levels[place] = codes.split(",").map((c) => c.trim()).filter(Boolean).map((c) => levelOf(c, legend));
  }
  return levels;
}

/** Lines, tidied, without the empty ones: they only stand between paragraphs */
const linesOf = (text: string): string[] => text.split(/\r?\n/).map(tidy).filter(Boolean);
/** Before, between and after the headings, which stand in a line of their own */
function sectionsIn(lines: string[]): { before: string[]; now?: string[]; next: string[] } {
  const [now, next] = ["TILANNE", "ENNUSTE"].map((h) => lines.indexOf(h)) as [number, number];
  if (now < 0) return { before: lines, next: [] };
  const end = next > now ? next : lines.length;
  return { before: lines.slice(0, now), now: lines.slice(now + 1, end), next: lines.slice(end + 1) };
}

/** Of windows-1252, what 0x80 to 0x9f are. Node.js 22 leaves them as they are, and they'd be lost: "–" and the quotes */
const HIGH = "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ";

/** Its own claim to be UTF-8 can become true one day. A wrong byte in it doesn't make it the other one, where "ä" would come as two letters */
function textOf(body: Uint8Array): string {
  const text = new TextDecoder().decode(body);
  return !text.includes("\uFFFD") || /[äö]/i.test(text) ? text : new TextDecoder("windows-1252").decode(body).replace(/[\x80-\x9f]/g, (c) => HIGH[c.charCodeAt(0) - 0x80]!);
}

export function readFile(body: Uint8Array, today: Day): FromFile {
  const lines = linesOf(textOf(body));
  const cut = lines.indexOf("(TEKSTIT)");
  const top = cut < 0 ? lines : lines.slice(0, cut);
  const legendAt = top.findIndex((l) => l.startsWith("Tunnukset:"));
  const map = sectionsIn(legendAt < 0 ? top : top.slice(0, legendAt));
  const legend = legendIn(top);
  const day = dayIn(map.now?.[0], today);
  const unread: string[] = [];
  const now = levelsIn(map.now?.slice(1) ?? [], legend, unread);
  // Without what comes after the levels it broke off in them, and the last one may be only a part
  if (!day || !Object.keys(now).length || (cut < 0 && legendAt < 0)) throw new Error("another form");
  const nextDays = daysIn(map.next[0]);
  const next = levelsIn(map.next.slice(nextDays ? 1 : 0), legend, unread);
  const notes = map.before.filter((l) => l !== "Siitepölytiedote, kartta");
  const words = cut < 0 ? undefined : wordsIn(lines.slice(cut + 1), notes, nextDays, today);
  return { map: { day, now, next, ...(nextDays && { nextDays }), unread: words ? unread : [...notes, ...unread] }, ...(words && { words }) };
}
function wordsIn(lines: string[], notes: string[], nextDays: Days | undefined, today: Day): Words | undefined {
  const end = lines.findIndex((l) => l === "(END)" || l.startsWith("©"));
  // It broke off, and its last paragraph may be only a part
  if (end < 0) return undefined;
  const { before, now, next } = sectionsIn(lines.slice(0, end));
  const day = before.map((l) => dayIn(l, today)).find(Boolean);
  if (!day || !now || now.length + next.length === 0) return undefined;
  const more = before.filter((l) => !DATE.test(l) && !/siitepölytiedote$/i.test(l));
  return { day, now: [...notes, ...more, ...now], next, ...(nextDays && { nextDays }) };
}

const BLOCK = /^(?:h[1-6]|p|div|li|ul|ol|section|article|blockquote|table|tr|td)$/;
/** What stands in these isn't shown, whatever it looks like. One that doesn't end goes on to the page's end */
const UNSEEN = /<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1>|$)/gi;
interface Block {
  kind: string;
  text: string;
}
/**
 * The texts from a heading to the end of the element that it's in. The page is cut
 * at every "<", so nothing in it can make this slow.
 */
function column(html: string, heading: string): Block[] | undefined {
  let blocks: Block[] | undefined;
  let kind = "";
  let text = "";
  let depth = 0;
  const flush = (): void => {
    const said = tidy(decode(text));
    if (said && blocks) blocks.push({ kind, text: said });
    if (said === heading && kind === "h2" && !blocks) blocks = [];
    text = "";
  };
  for (const piece of html.replace(UNSEEN, "").split("<").slice(1)) {
    const end = piece.indexOf(">");
    const [, closes, tag = ""] = /^(\/?)([a-z][a-z0-9]*)/.exec(piece) ?? [];
    if (BLOCK.test(tag)) {
      flush();
      kind = tag;
      if (blocks && tag === "div") depth += closes ? -1 : 1;
      if (depth < 0) return blocks;
    }
    if (tag === "br") text += " ";
    text += piece.slice(end + 1);
  }
  // The page broke off, and its last paragraph may be only a part
  return undefined;
}

export function readHomepage(html: string, today: Day): Words {
  const blocks = column(html, "Tiedote") ?? [];
  const day = blocks[0]?.kind === "h4" ? dayIn(blocks[0].text, today) : undefined;
  const at = blocks.findIndex((b) => b.kind === "h2" && b.text === "Ennuste");
  const [now, next] = at < 0 ? [blocks.slice(1), []] : [blocks.slice(1, at), blocks.slice(at + 1)];
  if (!day || now.length + next.length === 0) throw new Error("another form");
  const nextDays = next[0]?.kind === "h4" ? daysIn(next[0].text) : undefined;
  const texts = (some: Block[]) => some.map((b) => b.text);
  return { day, now: texts(now), next: texts(nextDays ? next.slice(1) : next), ...(nextDays && { nextDays }) };
}

/** The newest that could be read, from one of them or both */
export interface Bulletin {
  words?: Words;
  map?: Map;
  /** What failed on the way, each a sentence for the person */
  missing: string[];
  /** A newer one may be there: what was read is old, and the homepage couldn't be looked at */
  unsure: boolean;
  /** The file's own text is missing, and the homepage has none that's as new */
  noText: boolean;
}

const FILE = "https://siirto.siitepoly.fi/media/sptied.txt";
const HOMEPAGE = "https://norkko.fi/";

export class Norkko {
  private gate: Gate;
  constructor(gate: Gate) {
    this.gate = gate;
  }
  private today = (): Day => dateOf(this.gate.now());

  async newest(): Promise<Bulletin> {
    const missing: string[] = [];
    const failed = (err: unknown): undefined => {
      if (!(err instanceof Tell)) throw err;
      missing.push(err.message);
      return undefined;
    };
    const { gate } = this;
    const took = <T>(read: Read<T>): T => {
      if (read.old) missing.push(read.old);
      return read.value;
    };
    const file = await gate.read(HOSTS.file, "norkko file", 3 * HOUR, () => gate.ask(HOSTS.file, FILE, (body) => readFile(body, this.today()))).then(took, failed);
    const isNew = file?.words !== undefined && daysBetween(file.words.day, this.today()) <= FRESH_DAYS;
    if (isNew && !missing.length) return { ...file, missing, unsure: false, noText: false };
    const before = missing.length;
    const homepage = await gate.read(HOSTS.homepage, "norkko homepage", 6 * HOUR, () => gate.ask(HOSTS.homepage, HOMEPAGE, (body) => readHomepage(utf8(body), this.today()))).then(took, failed);
    const newer = homepage && homepage.day > (file?.words?.day ?? "");
    const words = newer ? homepage : file?.words;
    const noText = file !== undefined && !file.words && (homepage?.day ?? "") < file.map.day;
    return { ...(file && { map: file.map }), ...(words && { words }), missing, unsure: missing.length > before, noText };
  }
}
