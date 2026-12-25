export type Counts = (number | undefined)[];
export type Row = { years: number; start?: string[]; top?: string[]; end?: string[] };
export const COLUMNS: Record<string, string>;
export function readYear(text: string, year: number): Record<string, Counts>;
export function seasonOf(counts: Counts, year: number): { start: number; top: number; end: number } | undefined;
export function percentile(days: number[], part: number): number;
export function usual(years: Record<string, Record<string, Counts>>): Record<string, Row>;
