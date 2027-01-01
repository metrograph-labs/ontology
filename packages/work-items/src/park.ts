/** The end of a park: a day, or a time with a zone. This module reads no file and no clock. */
import { dayOf, text } from "./text.ts";

/** The form of a time with a zone, for example `2026-11-20T18:00:00Z`. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * This function gives the end of a park from the value of a document. A time with a zone gives the same instant in UTC, with seconds.
 * A text that starts with a day gives the day. Each other value gives null.
 */
export function parkEnd(value: unknown): string | null {
  const raw = text(value);
  if (ISO_TIME.test(raw)) {
    const time = Date.parse(raw);
    if (!Number.isNaN(time)) return `${new Date(time).toISOString().slice(0, 19)}Z`;
  }
  return dayOf(raw);
}

/**
 * This function tells if a park holds at the time `now` (milliseconds from the epoch), on the local day `today`.
 * A park with no end always holds. A park until a day holds before that day. A park until a time holds before that time.
 */
export function parkHolds(until: string | null, now: number, today: string): boolean {
  if (until === null) return true;
  return until.length > 10 ? Date.parse(until) > now : until > today;
}
