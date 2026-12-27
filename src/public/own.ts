/**
 * All that's only this project's in its public server, beside public.json. The
 * other files in this folder name no source, tool or town, and are the same in
 * every project that has them.
 */
import { Answers } from "../answers.ts";
import { type Gate, type Host, HOSTS } from "../data/gate.ts";
import { createServer } from "../server.ts";

/**
 * Requests at most, in a minute from one address, and in an hour from all of them.
 * public.json says them too. Computing doesn't set them: the dearest question takes
 * 0.2 ms when its sources are kept, so a minute's 200 hold up everybody for less than
 * a tenth of a second (measured on a computer in December 2026, not on Cloudflare).
 * The account's day does: this hour, 24 times, is a quarter of what Cloudflare gives
 * for free to all of its servers together.
 */
export const MOST = { inMinute: 200, fromAll: 1_000 };

/** Requests an hour for everybody together: Open-Meteo has another answer for each place. All day long that's 2,880, of 10,000 that are free (docs/sources.md) */
const FOR_ALL: Record<string, number> = { [HOSTS.model.id]: 60, [HOSTS.past.id]: 30, [HOSTS.ahead.id]: 30 };
/** All of their answers fit into an hour's requests, and the first who asks brings them for everybody. A share would only leave some of them unread */
const ALIKE: Host[] = [HOSTS.file, HOSTS.homepage, HOSTS.monitors, HOSTS.archive, HOSTS.sweden];

/** The services that have a limit, by their ids in the storage. Of one that isn't `alike`, each caller gets a share */
export const SOURCES: { id: string; name: string; most: number; alike?: boolean }[] = Object.values(HOSTS).map((host: Host) => ({ ...host, most: FOR_ALL[host.id] ?? host.most, alike: ALIKE.includes(host) }));

/** What the page says about what's kept, beside what's true of every public server */
export const KEPT = {
  en: "When you ask about a place, only the area of about 5 by 11 kilometres that it's in is looked up and kept. It's deleted two weeks after it was last looked up, or later if nobody asks for anything new.",
  fi: "Kun kysyt jostakin paikasta, tietoja haetaan ja säilytetään vain noin 5 × 11 kilometrin alueen tarkkuudella. Alue poistetaan kahden viikon kuluttua viimeisestä hausta tai myöhemmin, jos kukaan ei kysy mitään uutta.",
};

/** Makes a server for each request, with the same tools as a person's own */
export function serverOver(gate: Gate): () => ReturnType<typeof createServer> {
  gate.most = FOR_ALL;
  const answers = new Answers(gate);
  return () => createServer(answers);
}
