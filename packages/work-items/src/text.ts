/** The small readers of a value of a document. This module is internal, and it reads no file. */

/** The data of a document, or a part of it. */
export type Data = Readonly<Record<string, unknown>>;

/** The form of a day, `YYYY-MM-DD`. */
export const DAY: RegExp = /^\d{4}-\d{2}-\d{2}$/;

/** This function gives the text of a value with no space at the ends. A value that is not a text gives an empty text. */
export function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** This function gives the day of a value: a day, or the day at the start of a time. Each other value gives null. */
export function dayOf(value: unknown): string | null {
  const day = text(value).slice(0, 10);
  return DAY.test(day) ? day : null;
}

const DAY_MS = 86_400_000;

/** This function gives the count of days from the epoch to a day. */
export const dayNumber = (day: string): number => Math.floor(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / DAY_MS);

/** This function gives the day text of a count of days from the epoch. */
export const dayOfNumber = (number: number): string => new Date(number * DAY_MS).toISOString().slice(0, 10);

/** This function gives the day of a date, or null for a value that is not a date of the calendar. An engine can read `2026-02-30` as a day of March, so the day must read back as itself. */
export const realDay = (value: unknown): string | null => {
  const day = dayOf(value);
  if (day === null) return null;
  const number = dayNumber(day);
  return Number.isFinite(number) && dayOfNumber(number) === day ? day : null;
};

/** This function gives the texts of a list that are not empty, with no space at the ends. A value that is not a list gives none. */
export function refList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((ref): ref is string => typeof ref === "string" && ref.trim() !== "").map((ref) => ref.trim()) : [];
}
