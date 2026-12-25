/** Texts that others wrote, made safe to pass on. */

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", auml: "ä", ouml: "ö", aring: "å", Auml: "Ä", Ouml: "Ö", Aring: "Å", eacute: "é", bull: "•", shy: "" };

export const decode = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (all, ten?: string, sixteen?: string, name?: string) => {
    if (name) return NAMED[name] ?? all;
    const code = ten ? Number(ten) : Number.parseInt(sixteen!, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** So many characters an answer has at most: assistants cut longer ones where they like */
export const MOST_CHARACTERS = 6_000;

/** One line, without characters that can't be seen. An "ä" can also be written as two */
export const tidy = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").replace(/[\p{Cf}\p{Co}\p{Cs}]/gu, "").trim().normalize("NFC");

export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  // Not in the middle of a letter that takes two places
  return `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`;
}
/** In quotes: somebody else's words. A quote inside can't end them. */
export const own = (text: string, most = MOST_CHARACTERS): string => `“${cut(text.replace(/[“”]/g, "'"), most)}”`;

/** "a, b and c" */
export const and = (all: string[]): string => (all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);
