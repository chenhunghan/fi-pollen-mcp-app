/** Norkko's 8 places, and how far things are from each other. */
import { Tell } from "./tell.ts";

export interface Point {
  latitude: number;
  longitude: number;
}
export interface Place extends Point {
  name: string;
  /** In Swedish, where that's another name */
  also?: string;
}

/** In the order of the bulletin, from south to north */
export const PLACES: Place[] = [
  { name: "Turku", also: "Åbo", latitude: 60.45, longitude: 22.27 },
  { name: "Helsinki", also: "Helsingfors", latitude: 60.17, longitude: 24.94 },
  { name: "Imatra", latitude: 61.17, longitude: 28.76 },
  { name: "Kuopio", latitude: 62.89, longitude: 27.68 },
  { name: "Vaasa", also: "Vasa", latitude: 63.1, longitude: 21.62 },
  { name: "Oulu", also: "Uleåborg", latitude: 65.01, longitude: 25.47 },
  { name: "Rovaniemi", latitude: 66.5, longitude: 25.73 },
  { name: "Utsjoki", latitude: 69.91, longitude: 27.03 },
];
export const NAMES = PLACES.map((p) => p.name);

const RADIUS_KM = 6371;
const rad = (degrees: number): number => (degrees * Math.PI) / 180;
export function kmBetween(a: Point, b: Point): number {
  const [dLat, dLng] = [rad(b.latitude - a.latitude), rad(b.longitude - a.longitude)];
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * RADIUS_KM * Math.asin(Math.sqrt(h)));
}
export function nearest<T extends Point>(all: T[], to: Point): { one: T; km: number } {
  const [first] = all.map((one) => ({ one, km: kmBetween(one, to) })).sort((a, b) => a.km - b.km);
  return first!;
}

/** What leaves this server, and what's kept: about 5 by 11 km, which is as fine as the model is */
export const rounded = ({ latitude, longitude }: Point): Point => ({ latitude: Math.round(latitude * 10) / 10, longitude: Math.round(longitude * 10) / 10 });

/** Where somebody asks about: always near one of the 8 */
export interface Where extends Point {
  place: Place;
  /** Only when coordinates were given */
  km?: number;
}
export interface Asked {
  place?: string | null | undefined;
  latitude?: number | "" | null | undefined;
  longitude?: number | "" | null | undefined;
}

const plain = (name: string): string => name.normalize("NFC").trim().toLocaleLowerCase("fi");
const HOW = `Norkko has these 8 places: ${NAMES.join(", ")}. For anywhere else in Finland, give its latitude and longitude instead.`;

/** Undefined when no place was given. */
export function whereIs({ place, latitude, longitude }: Asked): Where | undefined {
  const name = plain(place ?? "");
  const given = [latitude, longitude].filter((n): n is number => typeof n === "number");
  if (name && given.length) throw new Tell("Give a place or coordinates, not both.");
  if (given.length === 1) throw new Tell("Give both the latitude and the longitude.");
  if (name) {
    const found = PLACES.find((p) => [p.name, p.also ?? ""].some((n) => plain(n) === name));
    if (!found) throw new Tell(`That place isn't in the bulletin. ${HOW}`);
    return { ...found, place: found };
  }
  if (!given.length) return undefined;
  const point = { latitude: given[0]!, longitude: given[1]! };
  if (point.latitude < 59 || point.latitude > 71 || point.longitude < 19 || point.longitude > 32) throw new Tell("Those coordinates aren't in Finland, which is all that this server knows: latitude 59 to 71, longitude 19 to 32.");
  const { one, km } = nearest(PLACES, point);
  return { ...point, place: one, km };
}
