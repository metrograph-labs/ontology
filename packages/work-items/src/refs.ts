/**
 * The refs and the links of an item: the blockers, the parent, the related records and the replacements.
 *
 * - A ref is `<id>` for a record of the same tracker, or `<tracker>/<id>`.
 * - An epic is a record with `level: "epic"`. Its children carry its work, so an epic has no points and no weight of its own.
 *
 * This module reads no file.
 */
import { isRecord } from "@mark1russell7/optional/read";
import { DEFAULT_SIZE, pick, SIZE_WEIGHT, type Size, type TrackerItem } from "./item.ts";
import { STATUS_WORDS, statusOfWord, type Status, type StatusWords } from "./status.ts";
import { refList } from "./text.ts";

/**
 * One blocker of a blocked item: an item of a tracker, or a question to a person.
 * - `<tracker>/<id>` is an item of a tracker, `<id>` is an item of the same tracker, and `ask:<id>` is a question to a person.
 * - `ref` is the token as the file has it.
 */
export type BlockerRef =
  | { readonly kind: "item"; readonly ref: string; readonly tracker: string | null; readonly id: string }
  | { readonly kind: "ask"; readonly ref: string; readonly id: string };

/** The words of the three shapes of a blocker. The errors and the usage texts of the writers show them. */
export const BLOCKER_SHAPES = "<tracker>/<id> (an item of a tracker), <id> (an item of the same tracker) or ask:<id> (a question to a person)";

const BLOCKER_ITEM = /^(?:([A-Za-z0-9][\w.-]*)\/)?([A-Za-z0-9][\w.-]*)$/;

const BLOCKER_ASK = /^ask:([A-Za-z0-9][\w.-]*)$/;

/**
 * This function reads the field `blockedBy`: refs separated by commas. It gives the refs, and each token that has no ref shape.
 * An empty token (two commas) is left out. A value that is not a string gives no refs and no bad tokens.
 */
export function parseBlockedBy(value: unknown): { readonly refs: readonly BlockerRef[]; readonly bad: readonly string[] } {
  const refs: BlockerRef[] = [];
  const bad: string[] = [];
  if (typeof value !== "string") return { refs, bad };
  for (const raw of value.split(",")) {
    const token = raw.trim();
    if (!token) continue;
    const ask = BLOCKER_ASK.exec(token);
    const item = ask ? null : BLOCKER_ITEM.exec(token);
    const parts = item ? [item[1], item[2]] : [];
    if (ask?.[1] && !ask[1].endsWith(".")) refs.push({ kind: "ask", ref: token, id: ask[1] });
    else if (item?.[2] && !parts.some((part) => part === "." || part === "..")) refs.push({ kind: "item", ref: token, tracker: item[1] ?? null, id: item[2] });
    else bad.push(token);
  }
  return { refs, bad };
}

/** This function tells if a raw item document has the status blocked: each word of `blocked` in the status words of the store. */
export function isBlockedDoc(data: unknown, words: StatusWords = STATUS_WORDS): boolean {
  return isRecord(data) && statusOfWord(pick(data, "status").value, words) === "blocked";
}

/** The levels of a record. A document with no `level` is an item. */
export const WORK_LEVELS = ["epic", "item"] as const;

/** The level of a record: an epic, or an item. */
export type WorkLevel = (typeof WORK_LEVELS)[number];

/** The points of an item. An epic has no points of its own: its points are the sum of the points of its children. */
export const POINTS = [1, 2, 3, 5, 8, 13] as const;

/** One value of `POINTS`. */
export type Points = (typeof POINTS)[number];

/** The points that fit each size. Points outside the band of the size give a warning (B1). */
export const POINT_BANDS: Readonly<Record<Size, readonly Points[]>> = { XS: [1], S: [1, 2], M: [3, 5], L: [8], XL: [13] };

/** The layers of an item: the part of the stack that it changes. The layer `slice` goes through the stack to a user. */
export const LAYERS = ["design", "data", "procedures", "ui", "observability", "tests", "ops", "docs", "slice"] as const;

/** One value of `LAYERS`. */
export type Layer = (typeof LAYERS)[number];

/** The layers that reach a user. An open epic needs an open child with one of them, when its open children share one layer (V1). */
export const USER_LAYERS: readonly Layer[] = ["ui", "slice"];

/** The fields of an item that the readers of the work structure read. */
type WorkFields = Pick<TrackerItem, "extra">;

/** This function gives the level of an item: `epic` for `level: "epic"`, else `item`. */
export function levelOf(item: WorkFields): WorkLevel {
  return item.extra["level"] === "epic" ? "epic" : "item";
}

/** One ref of a record: its tracker, its id and its key `<tracker>/<id>`. `named` is true when the text names the tracker. */
export interface WorkRef {
  readonly tracker: string;
  readonly id: string;
  readonly key: string;
  readonly named: boolean;
}

/** This function reads a ref `<id>` or `<tracker>/<id>` that a record of the tracker `tracker` holds. A value with no ref shape gives null. */
export function workRefOf(value: unknown, tracker: string): WorkRef | null {
  if (typeof value !== "string") return null;
  const match = BLOCKER_ITEM.exec(value.trim());
  const id = match?.[2];
  if (!match || !id || [match[1], id].some((part) => part === "." || part === "..")) return null;
  const own = match[1] ?? tracker;
  return { tracker: own, id, key: `${own}/${id}`, named: match[1] !== undefined };
}

const IDEA_REF = /^idea:(?:([A-Za-z0-9][\w.-]*)\/)?([A-Za-z0-9][\w.-]*)$/;

/** This function reads a ref `idea:<tracker>/<id>` or `idea:<id>` of a product idea. Each other value gives null. */
export function ideaRefOf(value: unknown, tracker: string): WorkRef | null {
  if (typeof value !== "string") return null;
  const match = IDEA_REF.exec(value.trim());
  const id = match?.[2];
  if (!match || !id || [match[1], id].some((part) => part === "." || part === "..")) return null;
  const own = match[1] ?? tracker;
  return { tracker: own, id, key: `${own}/${id}`, named: match[1] !== undefined };
}

/** The parent of a record: an epic (the ref as the file has it), a part of a product goal (`<goal>#<part>`), or a goal. */
export type WorkParent =
  | { readonly kind: "epic"; readonly ref: string }
  | { readonly kind: "part"; readonly serves: string }
  | { readonly kind: "goal"; readonly goal: string };

/**
 * This function gives the parent of an item or an epic, or null for a record with no parent.
 * A record has the epic of its field `parent`. Else it has the first entry of `serves`, else its `goal`. An epic can be in an epic.
 */
export function parentOf(item: Pick<TrackerItem, "extra" | "serves" | "goal">): WorkParent | null {
  const parent = item.extra["parent"];
  if (typeof parent === "string" && parent.trim() !== "") return { kind: "epic", ref: parent.trim() };
  const first = item.serves[0];
  if (first !== undefined) return { kind: "part", serves: first };
  return item.goal ? { kind: "goal", goal: item.goal } : null;
}

/** The four kinds of a link between two records. */
export type WorkLinkKind = "blocks" | "partOf" | "relates" | "replacedBy";

/** One typed link of a record, on the side that stores it. */
export interface WorkLink {
  readonly kind: WorkLinkKind;
  /** The target as the file has it: a ref, `idea:<tracker>/<id>`, `<goal>#<part>` or a goal. */
  readonly target: string;
  /** The field that holds the link. */
  readonly field: "deps" | "blockedBy" | "parent" | "serves" | "goal" | "relates" | "replacedBy" | "parts";
  /** The id of the part that holds the link: a dropped part with `replacedBy`. */
  readonly part?: string;
}

/**
 * This function gives each typed link that a record stores: `blocks` (`deps`, and the item refs of `blockedBy` of a blocked record),
 * `partOf` (`parent`, `serves` and `goal`), `relates` and `replacedBy` (of the record and of its parts).
 */
export function workLinksOf(item: Pick<TrackerItem, "status" | "deps" | "blockedBy" | "serves" | "goal" | "parts" | "extra">): WorkLink[] {
  const links: WorkLink[] = [];
  for (const dep of item.deps) links.push({ kind: "blocks", target: dep, field: "deps" });
  if (item.status === "blocked") for (const ref of parseBlockedBy(item.blockedBy).refs) if (ref.kind === "item") links.push({ kind: "blocks", target: ref.ref, field: "blockedBy" });
  const parent = item.extra["parent"];
  if (typeof parent === "string" && parent.trim() !== "") links.push({ kind: "partOf", target: parent.trim(), field: "parent" });
  for (const entry of item.serves) links.push({ kind: "partOf", target: entry, field: "serves" });
  if (item.goal) links.push({ kind: "partOf", target: item.goal, field: "goal" });
  for (const ref of refList(item.extra["relates"])) links.push({ kind: "relates", target: ref, field: "relates" });
  for (const ref of refList(item.extra["replacedBy"])) links.push({ kind: "replacedBy", target: ref, field: "replacedBy" });
  for (const part of item.parts) for (const ref of part.replacedBy ?? []) links.push({ kind: "replacedBy", target: ref, field: "parts", part: part.id });
  return links;
}

/** The end of a `replaced by` chain. */
export interface RefEnds {
  /** The keys at the ends: `<tracker>/<id>` of a record with no `replacedBy`, or `idea:<tracker>/<id>`. */
  readonly ends: readonly string[];
  /** The keys of the chain that name no record, and the texts with no ref shape. */
  readonly missing: readonly string[];
  /** True when the chain comes back to a record of the chain. */
  readonly cycle: boolean;
}

/** The `replacedBy` list of a record by its key `<tracker>/<id>`: an empty list for a record that is not replaced, undefined for no record. */
export type ReplacedLookup = (key: string) => readonly string[] | undefined;

/**
 * This function follows the `replaced by` links from a ref to the ends of the chain. `tracker` is the tracker of the record that holds the ref.
 * A chain with a cycle ends: each record is read one time.
 */
export function resolveRef(ref: string, tracker: string, lookup: ReplacedLookup): RefEnds {
  const ends: string[] = [];
  const missing: string[] = [];
  const read = new Set<string>();
  let cycle = false;
  const walk = (value: string, from: string, path: ReadonlySet<string>): void => {
    const idea = ideaRefOf(value, from);
    if (idea !== null) {
      if (!ends.includes(`idea:${idea.key}`)) ends.push(`idea:${idea.key}`);
      return;
    }
    const at = workRefOf(value, from);
    if (at === null) {
      if (!missing.includes(value)) missing.push(value);
      return;
    }
    if (path.has(at.key)) {
      cycle = true;
      return;
    }
    if (read.has(at.key)) return;
    read.add(at.key);
    const next = lookup(at.key);
    if (next === undefined) missing.push(at.key);
    else if (next.length === 0) ends.push(at.key);
    else for (const target of next) walk(target, at.tracker, new Set([...path, at.key]));
  };
  walk(ref, tracker, new Set());
  return { ends, missing, cycle };
}

/** This function gives the points of an item, or null when it has none or a value that is not in `POINTS`. */
export function pointsOf(item: WorkFields): Points | null {
  const value = item.extra["points"];
  return (POINTS as readonly unknown[]).includes(value) ? (value as Points) : null;
}

/** This function gives the layer of an item, or null when it has none or a value that is not in `LAYERS`. */
export function layerOf(item: WorkFields): Layer | null {
  const value = item.extra["layer"];
  return (LAYERS as readonly unknown[]).includes(value) ? (value as Layer) : null;
}

/** The scope of an item or an epic: what it holds, and what it does not hold. */
export interface WorkScope {
  readonly in: readonly string[];
  readonly out: readonly string[];
}

/** This function gives the problem of the field `scope`, or null for an object `{in?: string[], out?: string[]}`. */
export function scopeProblem(value: unknown): string | null {
  if (!isRecord(value)) return "The scope is not an object {in, out} with lists of texts.";
  const other = Object.keys(value).find((key) => key !== "in" && key !== "out");
  if (other !== undefined) return `The scope has the field "${other}". A scope has only the lists in and out.`;
  for (const key of ["in", "out"]) {
    const list = value[key];
    if (list !== undefined && (!Array.isArray(list) || list.some((entry) => typeof entry !== "string" || entry.trim() === ""))) return `The field ${key} of the scope is not a list of texts.`;
  }
  return null;
}

/** This function gives the scope of an item or an epic, or null when it has none or a scope of a different shape. */
export function scopeOf(item: WorkFields): WorkScope | null {
  const value = item.extra["scope"];
  if (!isRecord(value) || scopeProblem(value) !== null) return null;
  return { in: refList(value["in"]), out: refList(value["out"]) };
}

/** This function tells if an item or an epic has an acceptance: a text or a list that is not empty. */
export function hasAcceptance(item: WorkFields): boolean {
  const value = item.extra["acceptance"];
  return (typeof value === "string" && value.trim() !== "") || (Array.isArray(value) && value.length > 0);
}

/**
 * This function gives the weight of a record in a sum of size weights: `SIZE_WEIGHT` of its size, or 0 for an epic.
 * The children of an epic carry its work, so the epic does not count two times.
 */
export function workWeight(item: Pick<TrackerItem, "size" | "extra">): number {
  return levelOf(item) === "epic" ? 0 : SIZE_WEIGHT[item.size ?? DEFAULT_SIZE];
}

/**
 * This function gives the record that the field `parent` of a raw item document names, or null with no good ref.
 * A plain id is a record of `tracker`, the folder of the item. An epic can be in an epic.
 */
export function parentRefOf(data: unknown, tracker: string): WorkRef | null {
  return isRecord(data) ? workRefOf(data["parent"], tracker) : null;
}

/** This function gives the key `<tracker>/<id>` of the epic that an epic joined (its field `mergedInto`), or null. Only an epic joins. */
export function mergedIntoOf(data: unknown, tracker: string): string | null {
  return isRecord(data) && data["level"] === "epic" ? (workRefOf(data["mergedInto"], tracker)?.key ?? null) : null;
}

/**
 * This function gives the key of the epic that stands for `key`: the end of the chain of merges. `into` gives undefined for a record that did not join.
 * A loop of a broken store ends at its smallest key. Thus each record of the loop has one answer.
 */
export function standingKeyOf(key: string, into: (key: string) => string | undefined): string {
  const path = [key];
  for (let at = key; ; ) {
    const next = into(at);
    if (next === undefined) return at;
    const from = path.indexOf(next);
    if (from >= 0) return path.slice(from).reduce((a, b) => (b < a ? b : a));
    path.push(next);
    at = next;
  }
}

/** This function gives the test of a key `<tracker>/<id>`: true for an item that the store has and cannot read. An empty id in `unreadable` stands for each item of the tracker. */
export function unreadRefs(sources: readonly { readonly tracker: string; readonly unreadable?: readonly string[] }[]): (key: string) => boolean {
  const keys = new Set(sources.flatMap(({ tracker, unreadable = [] }) => unreadable.map((id) => `${tracker}/${id}`)));
  return (key) => keys.has(key) || keys.has(key.slice(0, key.indexOf("/") + 1));
}

/** The merges of the epics of some trackers. */
export interface Merges {
  /** This function gives the key of the epic that stands for a key `<tracker>/<id>`. A key with no merge gives itself. */
  standing(key: string): string;
  /** This function gives the item, closed when it is an epic that joined another epic. */
  closed<T extends Pick<TrackerItem, "id" | "status">>(tracker: string, item: T): T;
}

/**
 * This function reads the merges of some trackers. Each view uses it, so an epic that joined another epic is closed in each view.
 *
 * - A merge into a record of these trackers that is not an epic has no effect, and rule W14 reports it.
 * - A merge into a tracker or a document that the caller did not read closes the epic. Its children stay with it.
 */
export function mergesOf(sources: readonly { readonly tracker: string; readonly items: readonly Pick<TrackerItem, "id" | "extra">[]; readonly unreadable?: readonly string[] }[]): Merges {
  const into = new Map<string, string>();
  const epics = new Set<string>();
  const unread = unreadRefs(sources);
  const trackers = new Set(sources.map((source) => source.tracker));
  for (const { tracker, items } of sources) {
    for (const { id, extra } of items) {
      if (extra["level"] !== "epic") continue;
      const key = `${tracker}/${id}`;
      epics.add(key);
      const target = mergedIntoOf(extra, tracker);
      if (target !== null) into.set(key, target);
    }
  }
  const endOf = (key: string): string => standingKeyOf(key, (at) => into.get(at));
  const known = (key: string): boolean => epics.has(key) || unread(key) || !trackers.has(key.slice(0, key.indexOf("/")));
  return {
    standing: (key) => {
      const end = endOf(key);
      return epics.has(end) ? end : key;
    },
    closed: (tracker, item) => {
      const key = `${tracker}/${item.id}`;
      if (!into.has(key) || item.status === "done" || item.status === "dropped") return item;
      const end = endOf(key);
      return end !== key && known(end) ? { ...item, status: "dropped" } : item;
    },
  };
}

/**
 * This function gives the status of a parent from its status in the file and the count of its open children.
 * A parent with an open child is not done: it waits on its children, so it is blocked. Each other status stays.
 */
export function parentStatus(status: Status, openChildren: number): Status {
  return status === "done" && openChildren > 0 ? "blocked" : status;
}
