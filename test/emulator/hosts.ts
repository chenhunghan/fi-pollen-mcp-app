/** Everything this server asks, imitated: each request is led here under the name it asked for. All words, levels and numbers are invented. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { addDays, dateOf, type Day, eachDay } from "../../src/when.ts";

export const FILE = "siirto.siitepoly.fi";
export const HOMEPAGE = "norkko.fi";
export const EBAS = "ebas-nrt.nilu.no";
export const THREDDS = "thredds.nilu.no";
export const SWEDEN = "api.pollenrapporten.se";
export const MODEL = "air-quality-api.open-meteo.com";
export const PAST = "archive-api.open-meteo.com";
export const AHEAD = "api.open-meteo.com";
const NAMES: Record<string, string> = { [FILE]: "file", [HOMEPAGE]: "homepage", [SWEDEN]: "sweden", [MODEL]: "model", [PAST]: "past", [AHEAD]: "ahead" };

export const HELSINKI = "FI0038U";
export const KUOPIO = "FI0019R";
export const PALLAS = "FI0096G";
const FILES: Record<string, string> = { "TZ/WJ/2U/TZWJ-2UP7": HELSINKI, "B7/B4/V7/B7B4-V7UE": KUOPIO, "EK/DT/X8/EKDT-X8SY": PALLAS };
const REGIONS: Record<string, string> = { "2a2a2a303a32": "Stockholm", "2a2a303a3138": "Umeå", "2a2a303a3231": "Piteå", "2a2a303a3232": "Kiruna" };
const PLANTS: Record<string, string> = { "2a313a323239": "pine", "2a313a323338": "spruce" };
const ID = "2a2a2a2a-2a2a-4a2a-aa2a-";
/** What their broken column for spruce says here, so that it would be noticed */
export const PICEA = 7777;

const HOUR = 3_600_000;
export const finnish = (day: Day): string => day.split("-").reverse().join(".");

export interface Bulletin {
  day: Day;
  /** What stands after each place, "KKK, L". Undefined: it isn't in the bulletin */
  now: Record<string, string | undefined>;
  next: Record<string, string | undefined>;
  nextDays: string;
  /** Before the first heading */
  notes?: string[];
  words: string[];
  forecast: string[];
}
export const PLACES = ["Turku", "Helsinki", "Imatra", "Kuopio", "Vaasa", "Oulu", "Rovaniemi", "Utsjoki"];
/** So many levels for each place, in their order */
export const everywhere = (codes: string): Record<string, string> => Object.fromEntries(PLACES.map((p) => [p, codes]));
export const LEGEND = `Tunnukset: Leppä L, Pähkinäpensas C, Koivu K, Heinät H, Pujo P, Tuoksukki T
Keksitty selitys: yksi / kaksi / kolme;
mallirivi: X / XX / XXX`;

export function fileOf({ day, now, next, nextDays, notes = [], words, forecast }: Bulletin, legend = LEGEND): string {
  const rows = (all: Record<string, string | undefined>) => PLACES.flatMap((p) => (all[p] === undefined ? [] : [`${p} ${all[p]}`])).join("\r\n");
  return ["Siitepölytiedote, kartta", ...notes, "TILANNE", finnish(day), rows(now), "", "ENNUSTE", nextDays, rows(next), " ", "", legend, "Keräyspaikkakunnat: Turku, Helsinki, Imatra", "", "(TEKSTIT)", "", "Turun yliopiston siitepölytiedote ", finnish(day), "", "TILANNE", ...words, "", "ENNUSTE", ...forecast, "", "(END)", "© Turun yliopiston siitepölytiedotus 2027"].join("\r\n");
}
/** The page has a map with a heading of the same name before the text */
export const homepageOf = ({ day, words, forecast, nextDays }: Pick<Bulletin, "day" | "words" | "forecast"> & { nextDays?: string }): string => `<!DOCTYPE html>
<html lang="fi"><head><title>Norkko</title><script>var a = "<h2>Tiedote</h2>";</script></head><body>
<div class="map"><h2>Ennuste</h2><h4>Kartta</h4><p>Valitse paikkakunta</p></div>
<div class="row"><div class="col"><h2>Tiedote</h2><h4>${finnish(day)}</h4>${words.map((p) => `<p>${p}</p>`).join("\n")}
<h2>Ennuste</h2><h4>${nextDays ?? ""}</h4>${forecast.map((p) => `<p>${p}</p>`).join("\n")}</div></div>
<div class="footer"><p>Turun yliopisto</p></div></body></html>`;

export interface Counted {
  day: Day;
  count: number | null;
  failed?: boolean;
}
export interface Heard {
  method: string;
  host: string;
  path: string;
  headers: IncomingMessage["headers"];
}
export interface Instead {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}
type Other = Instead | "hang up" | undefined;
const json = (value: unknown, status = 200): Instead => ({ status, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });

export class FakeHosts {
  heard: Heard[] = [];
  now: () => number;
  /** In the file and on the homepage */
  bulletin: Bulletin;
  /** When the homepage has another one */
  newer: (Pick<Bulletin, "day" | "words" | "forecast"> & { nextDays?: string }) | undefined;
  /** Grains of the pine family by the hour. Undefined: no row. NaN: a row without a value */
  pine: Record<string, (at: number) => number | undefined>;
  /** The newest hour in the archive is so many days old */
  behind = 5;
  /** By "Stockholm pine", the newest anywhere */
  counts: Record<string, Counted[]> = {};
  /** Grains by the hour */
  modelled: (plant: string, day: Day, hour: number) => number | null = (plant, day) => (plant === "birch" ? 100 + 10 * Number(day.slice(8)) : plant === "grass" ? 0.4 : 0);
  /** Each day's mean */
  warmth: (day: Day) => number | null = () => 8;
  /** Another answer than the usual, for the tests of what goes wrong */
  instead: (heard: Heard) => Other | Promise<Other> = () => undefined;
  private server: Server | undefined;
  url = "";

  constructor(now: () => number = Date.now) {
    this.now = now;
    const today = dateOf(now());
    this.bulletin = {
      day: today,
      now: { ...everywhere("KK, L"), Helsinki: "KKK, L", Utsjoki: "" },
      next: { ...everywhere("KK"), Utsjoki: "" },
      nextDays: `${finnish(addDays(today, 1))} - ${finnish(addDays(today, 3))}`,
      words: ["Esimerkkikoivut kukkivat rannikolla.", "Lepän kausi on tässä mallissa lopuillaan."],
      forecast: ["Keksitty tuuli kuljettaa koivun hiukkasia pohjoiseen."],
    };
    this.pine = { [HELSINKI]: () => 85, [KUOPIO]: () => 12, [PALLAS]: () => 0 };
    for (const station of Object.values(REGIONS)) for (const [plant, count] of [["pine", 640], ["spruce", 3]] as const) this.counts[`${station} ${plant}`] = [6, 5, 4].map((n) => ({ day: addDays(today, -n), count: n === 5 ? null : count, failed: n === 5 }));
  }

  /** What it was asked, in order: "file", "monitor FI0038U", "archive FI0038U" */
  get asked(): string[] {
    return this.heard.map(({ host, path }) => {
      if (host === EBAS) return `monitor ${path.split("/").at(-1)}`;
      if (host === THREDDS) return `${path.includes(".dds") ? "length" : "archive"} ${FILES[/ebas_doi\/(.+)\.nc/.exec(path)?.[1] ?? ""]}`;
      return NAMES[host] ?? host;
    });
  }

  async start(): Promise<this> {
    this.server = createServer(this.handle).listen(0, "127.0.0.1");
    await new Promise((done) => this.server!.once("listening", done));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop(): void {
    this.server?.close();
    this.server?.closeAllConnections();
  }

  handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const heard: Heard = { method: String(req.method), host: String(req.headers["x-meant-for"] ?? req.headers.host), path: String(req.url), headers: req.headers };
    this.heard.push(heard);
    const other = await this.instead(heard);
    if (other === "hang up") return void req.socket.destroy();
    const { status = 200, headers = {}, body = "" } = other ?? this.usual(heard);
    const packed = heard.host !== FILE && /\bgzip\b/.test(String(req.headers["accept-encoding"]));
    res.writeHead(status, { ...(packed && { "Content-Encoding": "gzip" }), ...headers }).end(packed ? gzipSync(body) : body);
  };

  usual({ method, host, path }: Heard): Instead {
    const url = new URL(path, `https://${host}`);
    const answer = method === "GET" ? this.answer(host, url) : undefined;
    return answer ?? { status: 404, body: "<!DOCTYPE html><title>404</title>" };
  }
  private answer(host: string, url: URL): Instead | undefined {
    const q = url.searchParams;
    switch (host) {
      case FILE:
        // It says that it's UTF-8, and isn't
        return url.pathname === "/media/sptied.txt" ? { headers: { "Content-Type": "text/plain; charset=UTF-8" }, body: Buffer.from(fileOf(this.bulletin), "latin1") } : undefined;
      case HOMEPAGE:
        return url.pathname === "/" ? { headers: { "Content-Type": "text/html; charset=UTF-8" }, body: homepageOf(this.newer ?? this.bulletin) } : undefined;
      case EBAS: {
        const id = /^\/plot-html\/(\w+)$/.exec(url.pathname)?.[1] ?? "";
        return this.pine[id] && { body: this.plotPage(id) };
      }
      case THREDDS:
        return this.archive(url);
      case SWEDEN:
        return url.pathname === "/v1/pollen-count" ? this.sweden(q) : undefined;
      case MODEL: {
        if (url.pathname !== "/v1/air-quality") return undefined;
        const days = this.days(q);
        const time = days.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, "0")}:00`));
        return json({ hourly: { time, ...Object.fromEntries(q.get("hourly")!.split(",").map((name) => [name, time.map((t) => this.modelled(name.replace("_pollen", ""), t.slice(0, 10), Number(t.slice(11, 13))))])) } });
      }
      case PAST:
      case AHEAD: {
        if (url.pathname !== (host === PAST ? "/v1/archive" : "/v1/forecast") || q.get("daily") !== "temperature_2m_mean") return undefined;
        const time = this.days(q);
        return json({ daily: { time, temperature_2m_mean: time.map((d) => this.warmth(d)) } });
      }
    }
    return undefined;
  }

  private days(q: URLSearchParams): Day[] {
    if (q.get("timezone") !== "Europe/Helsinki") throw new Error("Its days would be in UTC");
    const today = dateOf(this.now());
    if (q.has("start_date")) return eachDay({ from: q.get("start_date")!, to: q.get("end_date")! });
    return eachDay({ from: addDays(today, -Number(q.get("past_days") ?? 0)), to: addDays(today, Number(q.get("forecast_days")) - 1) });
  }

  /** The measured hours, each at its middle, up to an hour ago */
  private hours(id: string, last: number, count: number): { at: number; value: number }[] {
    const end = Math.floor((last - HOUR) / HOUR) * HOUR + HOUR / 2;
    return Array.from({ length: count }, (_, i) => end - (count - 1 - i) * HOUR).flatMap((at) => {
      const value = this.pine[id]!(at);
      return value === undefined ? [] : [{ at, value }];
    });
  }
  plotPage(id: string): string {
    const rows = this.hours(id, this.now(), 28 * 24);
    const trace = (name: string | undefined, of: (row: { value: number }) => number) => ({ ...(name && { name }), x: rows.map((r) => `${new Date(r.at).toISOString().slice(0, 19)}.000000000`), y: { dtype: "f8", bdata: Buffer.from(new Float64Array(rows.map(of)).buffer).toString("base64") } });
    const fig = (...data: object[]) => `<script>(function(){ var fig = ${JSON.stringify({ data, layout: { title: { text: 'a "}" in a title', subtitle: "" } } })}; Plotly.newPlot("a", fig.data); })();</script>`;
    return `<!DOCTYPE html><title>EBAS</title>${fig(trace(undefined, () => 5555), trace("Temperature", () => 5))}${fig(trace("Pollen alnus [1/m3]", () => PICEA), trace("Pollen picea [1/m3]", () => PICEA), trace("Pollen pinaceae [1/m3]", (r) => r.value))}${fig(trace("Pressure", () => 1000))}`;
  }

  private archive(url: URL): Instead | undefined {
    const [, file = "", kind] = /^\/thredds\/dodsC\/ebas_doi\/(.+)\.nc\.(dds|ascii)$/.exec(url.pathname) ?? [];
    const id = FILES[file];
    if (!id) return undefined;
    const all = this.hours(id, this.now() - this.behind * 24 * HOUR, 60 * 24);
    if (kind === "dds") return { body: `Dataset {\n    Float64 time[time = ${all.length}];\n    Float64 v_pollen_picea_amean[time = ${all.length}];\n    Float64 v_pollen_pinaceae_amean[time = ${all.length}];\n} ebas_doi/${file}.nc;\n` };
    const [, from, to] = /^\?time\[(\d+):1:(\d+)\],v_pollen_pinaceae_amean\[\1:1:\2\]$/.exec(decodeURIComponent(url.search)) ?? [];
    if (!to || Number(to) >= all.length) return { status: 400, body: "Error { code = 400; }" };
    const some = all.slice(Number(from), Number(to) + 1);
    const array = (name: string, values: number[]) => `${name}[${values.length}]\n${values.join(", ")}\n\n`;
    return { body: `Dataset {\n    Float64 time[time = ${some.length}];\n} ebas_doi/${file}.nc;\n---------------------------------------------\n${array("time", some.map((r) => (r.at - Date.UTC(1900, 0, 1)) / (24 * HOUR)))}${array("v_pollen_pinaceae_amean", some.map((r) => r.value))}` };
  }

  private sweden(q: URLSearchParams): Instead {
    const [regionId, pollenId] = [q.get("region_id") ?? "", q.get("pollen_id") ?? ""];
    const all = regionId.startsWith(ID) && pollenId.startsWith(ID) ? this.counts[`${REGIONS[regionId.slice(ID.length)]} ${PLANTS[pollenId.slice(ID.length)]}`] : undefined;
    if (!all) return json({ detail: "no such region or pollen" }, 422);
    const items = all.filter((c) => c.day >= q.get("start_date")! && c.day <= q.get("end_date")!).map((c) => ({ pollenId, regionId, dailyCount: c.count, countDescription: null, technicalError: c.failed ?? false, date: `${c.day}T00:00:00` }));
    return json({ _meta: {}, _links: {}, items });
  }
}
