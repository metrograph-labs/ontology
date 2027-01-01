/**
 * The backlog of one tracker: the items with their open dependencies, their dependents, their score and their readiness.
 *
 * - `buildBacklog` reads the documents of a tracker and gives the items, the counts, the lists, the areas and the progress over time.
 * - A parent waits for its children. A parent that is done in its document, but has an open child, is blocked.
 * - An epic is not work of its own. It has no score, and a count of the items that wait passes through it.
 *
 * This module reads no file and no clock: the caller gives the documents and the day.
 */
import { changedOf, closedDay, isOpen, readiness, readItem, score, type RawDoc, type TrackerItem } from "./item.ts";
import { parkHolds } from "./park.ts";
import { levelOf, mergesOf, parentRefOf, parentStatus, workWeight } from "./refs.ts";
import { STATUSES, type Status, type StatusWords } from "./status.ts";
import { DAY } from "./text.ts";

/** One item of a backlog: the item of the document, with its calculated values. */
export interface BacklogItem extends TrackerItem {
  /** The dependencies in this tracker that are not done or dropped. */
  readonly openDeps: readonly string[];
  /** The dependencies on other trackers. The backlog of one tracker cannot read their status. */
  readonly outside: readonly string[];
  /** The record of the field `parent`, when it is an item of this tracker, or null. */
  readonly parent: string | null;
  /** The items of this tracker whose field `parent` names this item. */
  readonly children: readonly string[];
  /** The items that this item waits for: its dependencies, then its children. */
  readonly needs: readonly string[];
  /** The items of this tracker that name this item as a dependency, and its parent. */
  readonly dependents: readonly string[];
  /** The count of the open items that wait for this item, directly or through other items. */
  readonly unblocks: number;
  /** The priority weight x (1 + unblocks) / the size weight. An epic has the score 0. */
  readonly score: number;
  /** True when the readiness of the item is `ready`. */
  readonly ready: boolean;
  /** True when the item did not start and has no change for `STALE_ITEM_DAYS` days. */
  readonly stale: boolean;
  /** The label of the area, from the input, or the area key. */
  readonly areaLabel: string;
}

/** The counts of the items of one group, by status, with the ready items apart. */
export type StatusCounts = Readonly<Record<Status, number>> & { readonly ready: number; readonly total: number };

/** One area of a tracker. */
export interface AreaStat {
  readonly key: string;
  readonly label: string;
  readonly what: string;
  readonly counts: StatusCounts;
  /** The share of the items that are done, from 0 to 1, with no dropped item. */
  readonly doneShare: number;
  /** The sum of the size weights of the open items: the work that is left. The size M is 2. */
  readonly workLeft: number;
}

/** One point of the progress over time. */
export interface ProgressPoint {
  readonly day: string;
  /** The items that were done on or before the day. */
  readonly done: number;
  /** The items that were known on or before the day. The first day of an item is its first date. */
  readonly scope: number;
}

/** The label of an area, and what the area is. */
export interface AreaLabel {
  readonly label?: string;
  readonly what?: string;
}

/** The input of a backlog. */
export interface BacklogInput {
  /** The item documents of the tracker. */
  readonly docs: readonly RawDoc[];
  /** The local day of the reader, `YYYY-MM-DD`. */
  readonly today: string;
  /** The time of the reader in milliseconds from the epoch, for a park that ends at a time. The default is the start of `today` in UTC. */
  readonly now?: number;
  /** The name of the tracker. A `parent` with this name is in the backlog. */
  readonly tracker?: string;
  /** The other records that a dependency can name, for example decisions: true for a record that is settled. */
  readonly settled?: ReadonlyMap<string, boolean>;
  /** The labels of the areas. Their order is the order of the areas. */
  readonly areas?: Readonly<Record<string, AreaLabel>>;
  /** The status words of the store. The default is `STATUS_WORDS`. */
  readonly words?: StatusWords;
}

/** The backlog of one tracker. */
export interface Backlog {
  readonly today: string;
  /** The items by their field `order`, then by their id with its numbers as numbers. */
  readonly items: readonly BacklogItem[];
  readonly byId: ReadonlyMap<string, BacklogItem>;
  readonly counts: StatusCounts;
  /** The ready items, from the highest score. */
  readonly next: readonly BacklogItem[];
  readonly active: readonly BacklogItem[];
  /** The items that wait on a person, from the highest score. */
  readonly waiting: readonly BacklogItem[];
  readonly blocked: readonly BacklogItem[];
  readonly areas: readonly AreaStat[];
  readonly progress: readonly ProgressPoint[];
  /** The count of the items with no date. The progress has them in its scope from the first day. */
  readonly undated: number;
  /** The longest chain of open items, the first step first. Each step needs the step before it. */
  readonly longest: readonly BacklogItem[];
}

/** This function gives empty counts. */
function emptyCounts(): Record<Status | "ready" | "total", number> {
  const counts = { ready: 0, total: 0 } as Record<Status | "ready" | "total", number>;
  for (const status of STATUSES) counts[status] = 0;
  return counts;
}

/** This function gives the counts of a list of items. */
export function countItems(items: readonly Pick<BacklogItem, "status" | "ready">[]): StatusCounts {
  const counts = emptyCounts();
  for (const item of items) {
    counts[item.status] += 1;
    counts.total += 1;
    if (item.ready) counts.ready += 1;
  }
  return counts;
}

/** This function gives the first date of an item: its first history entry, or else the day in its field `created`, `started` or `shipped`. */
function firstDay(item: TrackerItem): string | null {
  const days = [item.history[0]?.at, item.created, item.started, item.shipped].filter((day): day is string => typeof day === "string" && DAY.test(day));
  return days.length > 0 ? days.sort()[0] ?? null : null;
}

/** The flags of a readiness on an item. */
const readyFlags = (state: ReturnType<typeof readiness>): { readonly ready: boolean; readonly stale: boolean } => ({ ready: state === "ready", stale: state === "stale" });

/** This function tells if a park keeps an item from its start at the time `now`, on the day `today`. */
function parkedOn(item: TrackerItem, today: string, now: number): boolean {
  return item.parked !== null && parkHolds(item.parked.until, now, today);
}

/** The order of the items in a list: the higher score first, then the field `order`, then the id. */
function byScore(a: BacklogItem, b: BacklogItem): number {
  return b.score - a.score || (a.order ?? Infinity) - (b.order ?? Infinity) || a.id.localeCompare(b.id);
}

/** This function gives the backlog of a tracker from its documents. */
export function buildBacklog(input: BacklogInput): Backlog {
  const { docs, today, tracker = "" } = input;
  const now = input.now ?? Date.parse(`${today}T00:00:00Z`);
  const labels = input.areas ?? {};
  const settled = input.settled ?? new Map<string, boolean>();
  const options = input.words === undefined ? {} : { words: input.words };
  // A dependency can name this tracker, so `<tracker>/<id>` and `<id>` are one dependency.
  const own = `${tracker}/`;
  const local = (item: TrackerItem): TrackerItem =>
    tracker !== "" && item.deps.some((dep) => dep.startsWith(own)) ? { ...item, deps: [...new Set(item.deps.map((dep) => (dep.startsWith(own) ? dep.slice(own.length) : dep)))] } : item;
  // Two documents can have one id. Each view reads the first one, and rule D5 reports the other.
  const first = new Map<string, { readonly item: TrackerItem; readonly changed: string | null }>();
  for (const doc of docs) {
    const item = local(readItem(doc, options));
    if (!first.has(item.id)) first.set(item.id, { item, changed: changedOf(doc.data) });
  }
  const entries = [...first.values()];
  // An epic that joined another epic is closed here, and each name of it leads to the epic that stands.
  // The function reads one tracker, so a merge into another tracker shows only as closed.
  const merges = mergesOf([{ tracker, items: entries.map((entry) => entry.item) }]);
  const stands = (id: string): string => merges.standing(own + id).slice(own.length);
  const read = entries.map(({ item: raw }) => {
    const item = merges.closed(tracker, raw);
    if (item !== raw || stands(item.id) !== item.id) return { ...item, deps: [] };
    return item.deps.some((dep) => stands(dep) !== dep) ? { ...item, deps: [...new Set(item.deps.map(stands))].filter((dep) => dep !== item.id) } : item;
  });
  const status = new Map(read.map((item) => [item.id, item.status]));

  // The parent of each child, and the children of each parent. A parent waits for its children, and with an open child it is not done.
  const parents = new Map<string, string>();
  const children = new Map<string, string[]>();
  const epicIds = new Set(read.filter((item) => levelOf(item) === "epic").map((item) => item.id));
  for (const item of read) {
    const parent = parentRefOf(item.extra, tracker);
    if (parent === null || parent.tracker !== tracker) continue;
    const id = stands(parent.id);
    if (id === item.id || !status.has(id) || (epicIds.has(item.id) && !epicIds.has(id))) continue;
    parents.set(item.id, id);
    children.set(id, [...(children.get(id) ?? []), item.id]);
  }
  for (let moved = true; moved; ) {
    moved = false;
    for (const [id, list] of children) {
      const was = status.get(id) ?? "later";
      const next = parentStatus(was, list.filter((child) => isOpen(status.get(child) ?? "done")).length);
      if (next === was) continue;
      status.set(id, next);
      moved = true;
    }
  }
  const needs = new Map(read.map((item) => [item.id, [...new Set([...item.deps, ...(children.get(item.id) ?? [])])]]));
  const dependents = new Map<string, string[]>();
  for (const item of read) for (const dep of needs.get(item.id) ?? []) if (status.has(dep)) dependents.set(dep, [...(dependents.get(dep) ?? []), item.id]);
  const epics = new Map(read.filter((item) => levelOf(item) === "epic").map((item) => [item.id, item]));

  // The dependencies of each epic above an item hold the item. The children do not hold each other, so only the `deps` of an epic count.
  const heldBy = (id: string): string[] => {
    const above: string[] = [];
    for (let at = parents.get(id); at !== undefined && at !== id && !above.includes(at); at = parents.get(at)) above.push(at);
    return above.flatMap((epic) => epics.get(epic)?.deps ?? []).filter((dep) => dep !== id && !above.includes(dep));
  };
  // What each item waits for: its own needs, and the dependencies of the epics above it.
  const waitsOf = new Map(read.map((item) => [item.id, [...new Set([...(needs.get(item.id) ?? []), ...(epics.has(item.id) ? [] : heldBy(item.id))])]]));
  const waiters = new Map<string, string[]>();
  for (const [id, waits] of waitsOf) for (const dep of waits) if (status.has(dep)) waiters.set(dep, [...(waiters.get(dep) ?? []), id]);

  // The open items that wait for each item, directly or through other items. The count passes through an epic.
  const unblocks = (id: string): number => {
    const seen = new Set<string>();
    const walk = (at: string): void => {
      for (const next of waiters.get(at) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        walk(next);
      }
    };
    walk(id);
    return [...seen].filter((other) => !epics.has(other) && isOpen(status.get(other) ?? "later")).length;
  };
  const areOpen = (refs: readonly string[]): string[] => refs.filter((dep) => (status.has(dep) ? isOpen(status.get(dep) ?? "later") : settled.get(dep) === false));

  const items: BacklogItem[] = read.map((raw, index) => {
    const state = status.get(raw.id) ?? raw.status;
    const item = state === raw.status ? raw : { ...raw, status: state, shipped: null };
    const waitsFor = needs.get(item.id) ?? item.deps;
    const epic = levelOf(item) === "epic";
    const openDeps = areOpen(waitsOf.get(item.id) ?? []);
    const count = unblocks(item.id);
    return {
      ...item,
      parent: parents.get(item.id) ?? null,
      children: children.get(item.id) ?? [],
      needs: waitsFor,
      openDeps,
      outside: item.deps.filter((dep) => !status.has(dep) && !settled.has(dep)),
      dependents: dependents.get(item.id) ?? [],
      unblocks: count,
      score: epic ? 0 : score(item.priority, item.size, count),
      ...readyFlags(readiness({ status: item.status, openDeps: openDeps.length, parked: parkedOn(item, today, now), changed: entries[index]?.changed ?? null, epic }, today)),
      areaLabel: labels[item.area]?.label ?? item.area,
    };
  });
  items.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.id.localeCompare(b.id, "en", { numeric: true }));
  const byId = new Map(items.map((item) => [item.id, item]));

  return {
    today,
    items,
    byId,
    counts: countItems(items),
    next: items.filter((item) => item.ready).sort(byScore),
    active: items.filter((item) => item.status === "active").sort(byScore),
    waiting: items.filter((item) => item.status === "waiting").sort(byScore),
    blocked: items.filter((item) => item.status === "blocked").sort(byScore),
    areas: areasOf(items, labels),
    ...progressOf(items, today),
    longest: longestChain(items, byId),
  };
}

/** This function gives the areas: first in the order of the labels, then by the smallest `order` of the items of each area. */
function areasOf(items: readonly BacklogItem[], labels: Readonly<Record<string, AreaLabel>>): AreaStat[] {
  const keys = [...new Set(items.map((item) => item.area))];
  const firstOrder = new Map(keys.map((key) => [key, Math.min(...items.filter((item) => item.area === key).map((item) => item.order ?? Infinity))]));
  const listed = Object.keys(labels);
  keys.sort((a, b) => {
    const ia = listed.indexOf(a), ib = listed.indexOf(b);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
    return (firstOrder.get(a) ?? Infinity) - (firstOrder.get(b) ?? Infinity) || a.localeCompare(b);
  });
  return keys.map((key) => {
    const group = items.filter((item) => item.area === key);
    const counts = countItems(group);
    const counted = counts.total - counts.dropped;
    return {
      key,
      label: labels[key]?.label ?? (key || "No area"),
      what: labels[key]?.what ?? "",
      counts,
      doneShare: counted > 0 ? counts.done / counted : 0,
      workLeft: group.filter((item) => isOpen(item.status)).reduce((sum, item) => sum + workWeight(item), 0),
    };
  });
}

/** The most days before today that the progress shows. An item from before these days counts from the first day. */
export const PROGRESS_PAST_DAYS = 3650;

/** The most days after today that the progress shows. A later date is a typing error or a placeholder. */
export const PROGRESS_FUTURE_DAYS = 366;

/** This function gives the progress over time: the done items and the known items of each day. The first day is the first date, and the last day is today or the last date. */
function progressOf(items: readonly BacklogItem[], today: string): Pick<Backlog, "progress" | "undated"> {
  const knownDays = items.map(firstDay).filter((day): day is string => day !== null).sort();
  const undated = items.length - knownDays.length;
  const first = knownDays[0];
  if (first === undefined) return { progress: [], undated };
  // The closed day is the day that the flow uses, so the two views agree. A done item with no date is done from the first day, as it is in the scope.
  const closed = items.filter((item) => item.status === "done").map(closedDay);
  const doneDays = closed.filter((day): day is string => day !== null).sort();
  const undatedDone = closed.length - doneDays.length;
  const earliest = addDays(today, -PROGRESS_PAST_DAYS), latest = addDays(today, PROGRESS_FUTURE_DAYS);
  const start = first < earliest ? earliest : first;
  const last = [today, doneDays.at(-1) ?? today, knownDays.at(-1) ?? today].sort().at(-1) ?? today;
  const end = last > latest ? latest : last;
  const progress: ProgressPoint[] = [];
  let done = 0, known = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    while (done < doneDays.length && (doneDays[done] ?? "") <= day) done += 1;
    while (known < knownDays.length && (knownDays[known] ?? "") <= day) known += 1;
    progress.push({ day, done: done + undatedDone, scope: known + undated });
  }
  return { progress, undated };
}

/** One row of a list of items: the item, and how many of its parents are above it in the list. */
export interface NestedItem {
  readonly item: BacklogItem;
  readonly depth: number;
}

/**
 * This function gives the items in their order, with each child directly under its parent.
 * A child whose parent is not in the list keeps its place, at the depth 0.
 */
export function underParents(items: readonly BacklogItem[]): NestedItem[] {
  const listed = new Set(items.map((item) => item.id));
  const rows: NestedItem[] = [];
  const placed = new Set<string>();
  const add = (item: BacklogItem, depth: number): void => {
    if (placed.has(item.id)) return;
    placed.add(item.id);
    rows.push({ item, depth });
    for (const child of items) if (child.parent === item.id) add(child, depth + 1);
  };
  for (const item of items) if (item.parent === null || !listed.has(item.parent)) add(item, 0);
  // Two items that name each other as parent have no top. They keep their order, so the list drops no item.
  for (const item of items) add(item, 0);
  return rows;
}

/**
 * This function gives the longest chain of open items: each step needs the step before it.
 * A tie goes to the chain with more work, by the size weights. A cycle does not stop it.
 * An epic is not a step, because its children carry its work. The chain passes through it.
 */
export function longestChain(items: readonly BacklogItem[], byId: ReadonlyMap<string, BacklogItem>): BacklogItem[] {
  const best = new Map<string, { steps: number; work: number; prev: string | null }>();
  const visit = (item: BacklogItem, trail: Set<string>): { steps: number; work: number; prev: string | null } => {
    const known = best.get(item.id);
    if (known) return known;
    trail.add(item.id);
    const step = levelOf(item) === "epic" ? 0 : 1;
    let result = { steps: step, work: workWeight(item), prev: null as string | null };
    for (const dep of item.openDeps) {
      const other = byId.get(dep);
      if (!other || !isOpen(other.status) || trail.has(dep)) continue;
      const before = visit(other, trail);
      const steps = before.steps + step, work = before.work + workWeight(item);
      if (steps > result.steps || (steps === result.steps && work > result.work)) result = { steps, work, prev: dep };
    }
    trail.delete(item.id);
    best.set(item.id, result);
    return result;
  };
  let end: BacklogItem | null = null;
  let top = { steps: 0, work: 0 };
  for (const item of items) {
    if (!isOpen(item.status)) continue;
    const result = visit(item, new Set());
    if (result.steps > top.steps || (result.steps === top.steps && result.work > top.work)) { top = result; end = item; }
  }
  const chain: BacklogItem[] = [];
  for (let id: string | null = end?.id ?? null; id !== null && chain.length <= items.length; id = best.get(id)?.prev ?? null) {
    const item = byId.get(id);
    if (!item) break;
    if (levelOf(item) !== "epic") chain.unshift(item);
  }
  return chain;
}

/**
 * This function gives the day `n` days after a day `YYYY-MM-DD`. A negative `n` gives a day before.
 * It takes the day of a document as it is: 2026-02-30 counts as 2026-03-02, so one bad date does not stop the read.
 * The `addDays` of `@mark1russell7/algebra/clock` refuses such a day. Use that one for a day that is already checked.
 */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + n * 86_400_000);
  return date.toISOString().slice(0, 10);
}
