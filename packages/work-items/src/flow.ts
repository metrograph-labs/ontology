/**
 * The flow of the work: the done, made and open work of each day, and the forecast. It has the points done, made and open for each day and the velocity.
 * It also has the open points by area and by layer, and the forecast of the end of the open work.
 *
 * - The unit is the item with its points (`pointsOf`). An epic has no points of its own, so it is not in the flow. An item with no points counts 0 points and 1 item.
 * - The done day of an item is its field `shipped`, or else the last `done` entry of its history, or else its `updated` day.
 *   The made day is `created`, or else the first day of its history. An item with no made day is not in the flow, and `undated` counts it.
 * - A day with no work counts 0. The sum of the days is the sum of the items with that day (the tests check it).
 * - The forecast is a flat count. It divides the open work by the mean net pace (done minus made) of the days of the read.
 *   Its band is the 80% interval of that mean, from the moving-block bootstrap of rigor-statistics. It shows no end when the new work is as fast as the done work.
 *
 * `workFlow` reads no file: the caller gives it the records and the day of today.
 */
import { seedOf } from "@mark1russell7/rigor-generators";
import { bootstrapMovingBlock, mean } from "@mark1russell7/rigor-statistics";
import { z } from "zod";
import { isOpen, type TrackerItem } from "./item.ts";
import { layerOf, LAYERS, levelOf, pointsOf, type Layer } from "./refs.ts";
import type { WorkSource } from "./rules.ts";

/** The most days of one read. */
export const FLOW_MAX_DAYS = 366;

/** The days of a read when the caller gives no count. */
export const FLOW_DEFAULT_DAYS = 56;

/** The days of the mean of the velocity. */
export const VELOCITY_DAYS = 7;

/** The least days of a read with a forecast: one week, so each day of the week is in the pace. */
export const FORECAST_MIN_DAYS = 7;

/** The level of the interval of the net pace. */
export const FORECAST_LEVEL = 0.8;

/** The draws of the interval. 2000 draws keep the read short, because each read makes two forecasts. */
const FORECAST_RUNS = 2000;

/** The default seed of the draws. It is constant, so the same days give the same band. */
export const FORECAST_SEED: number = seedOf("work-items forecast");

/** The filters of the flow. They are the filters of the view that the charts follow. */
export interface WorkFlowFilters {
  readonly trackers?: readonly string[] | undefined;
  readonly areas?: readonly string[] | undefined;
  readonly layers?: readonly Layer[] | undefined;
  /** The count of days of the chart, ending today. */
  readonly days?: number | undefined;
}

const names = (max: number): z.ZodOptional<z.ZodArray<z.ZodString>> => z.array(z.string().min(1).max(200)).min(1).max(max).optional();

/** The check of the filters. An empty list is refused, because it can keep no record. */
export const WORK_FLOW_FILTERS: z.ZodType<WorkFlowFilters> = z.object({
  trackers: names(200).describe("The trackers of the items"),
  areas: names(200).describe("The areas of the items"),
  layers: z.array(z.enum(LAYERS)).min(1).optional().describe("The layers of the items"),
  days: z.number().int().min(1).max(FLOW_MAX_DAYS).optional().describe("The count of days of the chart, ending today. The default is 56"),
}).strict();

/** A count of items with their points. */
export interface FlowCount {
  readonly items: number;
  readonly points: number;
}

/** One day of the flow. */
export interface FlowDay {
  /** The day, `YYYY-MM-DD`. */
  readonly day: string;
  /** The items that were done on this day. */
  readonly done: FlowCount;
  /** The items that were made on this day. */
  readonly made: FlowCount;
  /** The items that were open at the end of this day. */
  readonly open: FlowCount;
  /** The mean of the points done in the 7 days that end on this day. */
  readonly velocity: number;
}

/** The open items of one area or one layer. */
export interface FlowGroup extends FlowCount {
  readonly name: string;
}

/**
 * The forecast of the end of the open work, in one unit. The net pace is the mean of done minus made over the days of the read:
 * - `band`: the 80% interval of the net pace is above 0, so the work ends between `low` and `high` days from today.
 * - `late`: the net pace is above 0, but its interval holds 0. The work ends after `low` days, and there is no `high`.
 * - `none`: the new work is as fast as the done work, so the work has no end at the pace of today.
 * - `short`: the read has fewer than 7 days, so it gives no interval.
 * - `empty`: no item is open.
 */
export interface FlowForecast {
  readonly kind: "band" | "late" | "none" | "short" | "empty";
  /** The open amount today. */
  readonly open: number;
  /** The mean done and made for each day over the whole read. */
  readonly done: number;
  readonly made: number;
  /** The days to the end, from the upper end and from the lower end of the interval of the net pace. */
  readonly low: number | null;
  readonly high: number | null;
  /** The days of the forecast, `YYYY-MM-DD`, or null. */
  readonly lowDay: string | null;
  readonly highDay: string | null;
}

/** The flow of the work over some days. */
export interface WorkFlow {
  readonly from: string;
  readonly to: string;
  readonly days: readonly FlowDay[];
  /** The open items today, by area and by layer (an item with no layer is in `none`). The biggest group is the first. */
  readonly openBy: { readonly area: readonly FlowGroup[]; readonly layer: readonly FlowGroup[] };
  /** The sums over the days. `open` is the open count at the last day. */
  readonly totals: { readonly done: FlowCount; readonly made: FlowCount; readonly open: FlowCount };
  /** The forecast of the end of the open work, in items and in points. */
  readonly forecast: { readonly items: FlowForecast; readonly points: FlowForecast };
  /** The items with points, and the items with no points (they count 0 points). */
  readonly pointed: number;
  readonly unpointed: number;
  /** The items with no made day: they are not in the flow. */
  readonly undated: number;
}

/** The input of the read: the records of the view of the caller and the day of today. */
export interface WorkFlowInput {
  readonly sources: readonly WorkSource[];
  /** The day of today, `YYYY-MM-DD`. */
  readonly today: string;
  readonly filters?: WorkFlowFilters;
  /** The seed of the draws of the forecast. The default is `FORECAST_SEED`. */
  readonly seed?: number;
}

const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}/;

/** This function gives the count of days from the epoch to a day. */
const dayNumber = (day: string): number => Math.floor(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / DAY_MS);

/** This function gives the day text of a count of days from the epoch. */
const dayOfNumber = (number: number): string => new Date(number * DAY_MS).toISOString().slice(0, 10);

/** The last day with a text of 10 characters. A very slow pace gives a later day, and the forecast shows this day. */
const LAST_DAY = dayNumber("9999-12-31");

const dayOf = (value: string | null | undefined): string | null => (typeof value === "string" && DAY.test(value) && Number.isFinite(Date.parse(value.slice(0, 10))) ? value.slice(0, 10) : null);

/** This function gives the day on which an item was made, or null. */
export function madeDay(item: TrackerItem): string | null {
  return dayOf(item.created) ?? dayOf(item.history[0]?.at) ?? dayOf(item.shipped);
}

/** This function gives the day on which an item closed (done or dropped), or null for an open item. A closed item with no day of its end closed on the day on which it was made. */
export function closedDay(item: TrackerItem): string | null {
  if (isOpen(item.status)) return null;
  const last = [...item.history].reverse().find((entry) => entry.status === item.status);
  return (item.status === "done" ? dayOf(item.shipped) : null) ?? dayOf(last?.at) ?? dayOf(item.updated) ?? madeDay(item);
}

interface Flowing {
  readonly made: number;
  /** The closed day number, or null while the item is open. */
  readonly closed: number | null;
  readonly done: boolean;
  readonly points: number;
  readonly area: string;
  readonly layer: string;
}

/**
 * This function gives the forecast of one unit from the net pace. The net pace is the mean of done minus made over the days of the read.
 * The days depend on each other, so the 80% interval of the mean comes from the moving-block bootstrap. The blocks wrap, so each day has the same weight.
 * The upper end of the interval gives `low`, and the lower end gives `high`.
 */
export function forecastOf(open: number, done: readonly number[], made: readonly number[], today: string, seed: number = FORECAST_SEED): FlowForecast {
  const base = { open, done: mean(done), made: mean(made) };
  const none = { low: null, high: null, lowDay: null, highDay: null };
  if (open <= 0) return { kind: "empty", ...base, ...none };
  if (done.length < FORECAST_MIN_DAYS) return { kind: "short", ...base, ...none };
  const net = done.map((value, day) => value - made[day]!);
  // With no net pace, no draw changes the answer, so there is no draw.
  if (mean(net) <= 0) return { kind: "none", ...base, ...none };
  const pace = bootstrapMovingBlock(net, mean, { level: FORECAST_LEVEL, runs: FORECAST_RUNS, seed, circular: true });
  if (pace.high <= 0) return { kind: "none", ...base, ...none };
  const at = (days: number): string => dayOfNumber(Math.min(dayNumber(today) + Math.ceil(days), LAST_DAY));
  const low = open / pace.high;
  if (pace.low <= 0) return { kind: "late", ...base, low, high: null, lowDay: at(low), highDay: null };
  const high = open / pace.low;
  return { kind: "band", ...base, low, high, lowDay: at(low), highDay: at(high) };
}

/** This function gives the flow of the work of the records: the points done, made and open for each day, and the forecast. It reads no file. */
export function workFlow(input: WorkFlowInput): WorkFlow {
  const filters = input.filters ?? {};
  const count = filters.days ?? FLOW_DEFAULT_DAYS;
  const last = dayNumber(input.today);
  const first = last - count + 1;
  const wanted = (list: readonly string[] | undefined): ((value: string) => boolean) => {
    if (list === undefined) return () => true;
    const set = new Set(list);
    return (value) => set.has(value);
  };
  const inTrackers = wanted(filters.trackers);
  const inAreas = wanted(filters.areas);
  const inLayers = wanted(filters.layers);

  const flowing: Flowing[] = [];
  let pointed = 0;
  let undated = 0;
  const seen = new Set<string>();
  for (const source of input.sources) {
    if (!inTrackers(source.tracker)) continue;
    for (const item of source.items) {
      const key = `${source.tracker}/${item.id}`;
      if (seen.has(key) || levelOf(item) === "epic") continue;
      seen.add(key);
      const layer = layerOf(item);
      if (!inAreas(item.area) || !inLayers(layer ?? "none")) continue;
      const made = madeDay(item);
      if (made === null) {
        undated += 1;
        continue;
      }
      const points = pointsOf(item);
      if (points !== null) pointed += 1;
      const closed = closedDay(item);
      flowing.push({ made: dayNumber(made), closed: closed === null ? null : dayNumber(closed), done: item.status === "done", points: points ?? 0, area: item.area, layer: layer ?? "none" });
    }
  }

  // The days start 6 days before the read, so the first day has a full mean of 7 days.
  const start = first - (VELOCITY_DAYS - 1);
  const length = last - start + 1;
  const zero = (): number[] => new Array<number>(length).fill(0);
  const doneItems = zero(), donePoints = zero(), madeItems = zero(), madePoints = zero(), openItems = zero(), openPoints = zero();
  for (const one of flowing) {
    const at = (day: number): number => day - start;
    if (one.made >= start && one.made <= last) {
      madeItems[at(one.made)]! += 1;
      madePoints[at(one.made)]! += one.points;
    }
    if (one.done && one.closed !== null && one.closed >= start && one.closed <= last) {
      doneItems[at(one.closed)]! += 1;
      donePoints[at(one.closed)]! += one.points;
    }
    // Open from the made day to the day before the closed day. A closed day before the made day leaves the item never open.
    const from = Math.max(one.made, start);
    const to = Math.min(one.closed === null ? last : one.closed - 1, last);
    for (let day = from; day <= to; day += 1) {
      openItems[at(day)]! += 1;
      openPoints[at(day)]! += one.points;
    }
  }

  const days: FlowDay[] = [];
  for (let day = first; day <= last; day += 1) {
    const at = day - start;
    const window = donePoints.slice(at - VELOCITY_DAYS + 1, at + 1);
    days.push({
      day: dayOfNumber(day),
      done: { items: doneItems[at]!, points: donePoints[at]! },
      made: { items: madeItems[at]!, points: madePoints[at]! },
      open: { items: openItems[at]!, points: openPoints[at]! },
      velocity: Math.round(mean(window) * 100) / 100,
    });
  }

  const group = (by: (one: Flowing) => string): FlowGroup[] => {
    const groups = new Map<string, { items: number; points: number }>();
    for (const one of flowing) {
      if (one.closed !== null || one.made > last) continue;
      const entry = groups.get(by(one)) ?? { items: 0, points: 0 };
      entry.items += 1;
      entry.points += one.points;
      groups.set(by(one), entry);
    }
    return [...groups].map(([name, value]) => ({ name, ...value })).sort((a, b) => b.points - a.points || b.items - a.items || a.name.localeCompare(b.name));
  };

  const sum = (pick: (day: FlowDay) => FlowCount): FlowCount => ({ items: days.reduce((total, day) => total + pick(day).items, 0), points: days.reduce((total, day) => total + pick(day).points, 0) });
  const end = days[days.length - 1]!.open;
  return {
    from: days[0]!.day,
    to: days[days.length - 1]!.day,
    days,
    openBy: { area: group((one) => one.area), layer: group((one) => one.layer) },
    totals: { done: sum((day) => day.done), made: sum((day) => day.made), open: end },
    forecast: {
      items: forecastOf(end.items, days.map((day) => day.done.items), days.map((day) => day.made.items), input.today, input.seed),
      points: forecastOf(end.points, days.map((day) => day.done.points), days.map((day) => day.made.points), input.today, input.seed),
    },
    pointed,
    unpointed: flowing.length - pointed,
    undated,
  };
}
