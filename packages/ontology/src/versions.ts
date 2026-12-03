import { z } from "zod";
import { entityIdSchema } from "./grammar.ts";

/**
 * Versions and version ranges, for the conditions of a claim: "the default is 15 on Linux >=2.6.12".
 *
 * A version starts with dotted numbers ("6.6.87.2"). The order ignores the text after the numbers, so
 * "6.6.87.2-custom" has the order of 6.6.87.2. A range is a list of comparators with spaces between them
 * (">=6.6 <6.7"). Each comparator must hold. Alternatives have "||" between them.
 *
 * A version with no operator names its series: "6.6" is each 6.6.x. "=6.6.87.2" names that release and its patches.
 */

/** A version: its dotted numbers. */
export type Version = readonly number[];

/** One end of a span of versions. */
interface Bound {
  readonly at: Version;
  readonly inclusive: boolean;
}

/** A span of versions from `lo` to `hi`. An end with no bound is open. */
export interface VersionSpan {
  readonly lo?: Bound;
  readonly hi?: Bound;
}

/** The error of a text that is not a version or a range. */
export class VersionError extends Error {
  override readonly name = "VersionError";
}

/**
 * This function gives the dotted numbers at the start of a version.
 *
 * @throws VersionError when the text does not start with a number
 */
export const parseVersion = (text: string): Version => {
  const match = /^v?(\d+(?:\.\d+)*)/.exec(text.trim());
  if (match?.[1] === undefined) throw new VersionError(`not a version: ${text}`);
  return match[1].split(".").map(Number);
};

/** This function gives -1, 0 or 1. It adds zeros to a shorter version, so 6.6 is 6.6.0. */
export const compareVersions = (a: Version, b: Version): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

/** This function gives the release after a series: 6.7 after 6.6, and 7 after 6. */
const next = (series: Version): Version => [...series.slice(0, -1), (series[series.length - 1] ?? 0) + 1];

/** This function gives a series as a span: 6.6 is from 6.6 up to 6.7, and 6.7 is not in it. */
export const seriesSpan = (series: Version): VersionSpan => ({
  lo: { at: series, inclusive: true },
  hi: { at: next(series), inclusive: false },
});

const tighterLo = (a: Bound | undefined, b: Bound | undefined): Bound | undefined => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  const order = compareVersions(a.at, b.at);
  return order > 0 ? a : order < 0 ? b : { at: a.at, inclusive: a.inclusive && b.inclusive };
};

const tighterHi = (a: Bound | undefined, b: Bound | undefined): Bound | undefined => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  const order = compareVersions(a.at, b.at);
  return order < 0 ? a : order > 0 ? b : { at: a.at, inclusive: a.inclusive && b.inclusive };
};

const intersect = (a: VersionSpan, b: VersionSpan): VersionSpan => {
  const lo = tighterLo(a.lo, b.lo);
  const hi = tighterHi(a.hi, b.hi);
  return { ...(lo !== undefined ? { lo } : {}), ...(hi !== undefined ? { hi } : {}) };
};

const isEmpty = (span: VersionSpan): boolean => {
  if (span.lo === undefined || span.hi === undefined) return false;
  const order = compareVersions(span.lo.at, span.hi.at);
  return order > 0 || (order === 0 && !(span.lo.inclusive && span.hi.inclusive));
};

const comparator = (token: string, whole: string): VersionSpan => {
  const match = /^(>=|<=|>|<|=)?\s*(.+)$/.exec(token);
  const [, operator, rest = ""] = match ?? [];
  let at: Version;
  try {
    at = parseVersion(rest);
  } catch {
    throw new VersionError(`version range ${whole}: ${token} names no version`);
  }
  switch (operator) {
    case ">=":
      return { lo: { at, inclusive: true } };
    case ">":
      return { lo: { at, inclusive: false } };
    case "<=":
      return { hi: { at, inclusive: true } };
    case "<":
      return { hi: { at, inclusive: false } };
    // "=6.6.87.2" is that release: the series that it names
    case "=":
    default:
      return seriesSpan(at);
  }
};

/**
 * This function gives the spans of a range: one span for each alternative.
 *
 * @throws VersionError when the range has an empty alternative or a comparator with no version
 */
export const parseRange = (range: string): VersionSpan[] => {
  const alternatives = range.split("||").map((part) => part.trim());
  if (alternatives.some((part) => part === "")) {
    throw new VersionError(`version range ${range}: an empty alternative`);
  }
  return alternatives.map((alternative) =>
    alternative
      .replace(/(>=|<=|>|<|=)\s+/g, "$1")
      .split(/\s+/)
      .map((token) => comparator(token, range))
      .reduce<VersionSpan>((span, part) => intersect(span, part), {}),
  );
};

const contains = (outer: VersionSpan, inner: VersionSpan): boolean => {
  const lo = tighterLo(outer.lo, inner.lo);
  const hi = tighterHi(outer.hi, inner.hi);
  // The inner span is inside the outer span when the outer span does not make it tighter
  const same = (a: Bound | undefined, b: Bound | undefined): boolean =>
    (a === undefined && b === undefined) ||
    (a !== undefined && b !== undefined && compareVersions(a.at, b.at) === 0 && a.inclusive === b.inclusive);
  return same(lo, inner.lo) && same(hi, inner.hi);
};

/**
 * This function tells how a range meets the series of a version. The result is `all` when the full series is in the
 * range. It is `some` when a part of the series is in the range, and `none` when no part is in the range.
 *
 * @throws VersionError when the range or the version is not correct
 */
export const rangeMeets = (range: string, version: string): "all" | "some" | "none" => {
  const asked = seriesSpan(parseVersion(version));
  const spans = parseRange(range);
  if (spans.some((span) => contains(span, asked))) return "all";
  if (spans.some((span) => !isEmpty(intersect(span, asked)))) return "some";
  return "none";
};

/**
 * One condition of a claim: a system at a range of versions, the hardware or the provider, an architecture, or
 * the population of a study. A claim holds where each of its conditions holds.
 */
export type Condition =
  | { readonly of: string; readonly versions: string }
  | { readonly on: string }
  | { readonly architecture: string }
  | { readonly population: string };

/** The schema of a version range of a condition: ">=6.6 <6.7", "=6.6.87.2" or "6.6". */
export const versionRangeSchema: z.ZodType<string, string> = z.string().superRefine((range, ctx) => {
  try {
    if (parseRange(range).every(isEmpty)) {
      ctx.addIssue({ code: "custom", message: `version range ${range} allows no version at all` });
    }
  } catch (error) {
    ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : String(error) });
  }
});

/** The schema of one condition of a claim. A system or a model is the id of an entity. */
export const conditionSchema: z.ZodType<Condition, Condition> = z.union([
  // The system and its versions
  z.strictObject({ of: entityIdSchema, versions: versionRangeSchema }),
  // The hardware model or the provider
  z.strictObject({ on: entityIdSchema }),
  z.strictObject({ architecture: z.string().min(1) }),
  // The population of a study, in words
  z.strictObject({ population: z.string().min(1) }),
]);
