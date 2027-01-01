/**
 * The item of a tracker: the types, the readers of its fields, and the readiness.
 *
 * - A tracker is a set of item documents. Each document is one JSON record with an id.
 * - `readItem` gives the canonical item of any document, and `FIELD_ALIASES` has the old field names that it can read.
 * - A field that the schema does not name stays in `extra`, so no reader loses a fact.
 *
 * This module reads no file and uses no API of Node or of a browser.
 */
import { isRecord } from "@mark1russell7/optional/read";
import { parkEnd } from "./park.ts";
import { STATUS_WORDS, statusOfWord, wordKey, type Status, type StatusWords } from "./status.ts";
import { dayOf, refList, text, type Data } from "./text.ts";

/** The priorities. P0 is immediate, P1 is this week, P2 is next, P3 is later. */
export type Priority = "P0" | "P1" | "P2" | "P3";

/** The priorities, from the most urgent. */
export const PRIORITIES: readonly Priority[] = ["P0", "P1", "P2", "P3"];

/** The sizes. XS is less than an hour, S is a few hours, M is approximately one day, L is some days. XL is too big: split it. */
export type Size = "XS" | "S" | "M" | "L" | "XL";

/** The sizes, from the smallest. */
export const SIZES: readonly Size[] = ["XS", "S", "M", "L", "XL"];

/** The weight of each priority in the score. */
export const PRIORITY_WEIGHT: Readonly<Record<Priority, number>> = { P0: 8, P1: 4, P2: 2, P3: 1 };

/** The weight of each size in the score. The weight doubles at each step. */
export const SIZE_WEIGHT: Readonly<Record<Size, number>> = { XS: 0.5, S: 1, M: 2, L: 4, XL: 8 };

/** The priority of an item that has no priority. */
export const DEFAULT_PRIORITY: Priority = "P2";

/** The size of an item that has no size. */
export const DEFAULT_SIZE: Size = "M";

/** This function gives the score of an item. The default item, P2 and M with no dependents, scores 1. */
export function score(priority: Priority | null, size: Size | null, unblocks: number): number {
  const value = (PRIORITY_WEIGHT[priority ?? DEFAULT_PRIORITY] * (1 + unblocks)) / SIZE_WEIGHT[size ?? DEFAULT_SIZE];
  return Math.round(value * 100) / 100;
}

/** The words of `later` that mark an item as ready to start. */
export const READY_WORDS: readonly string[] = ["next", "todo", "ready", "open", "planned"];

/**
 * One link of a document. The URL is an http or https URL, a path with no scheme, or an anchor.
 * Examples of the last two: `docs/ROADMAP.md` and `#s2`.
 */
export interface Link {
  readonly label: string;
  readonly url: string;
}

/** This function tells if a URL is a good link: an http or https URL, a path with no scheme, or an anchor. */
export function isLinkUrl(url: string): boolean {
  if (/^https?:\/\/\S+$/.test(url)) return true;
  return url !== "" && !/^[a-z][a-z0-9+.-]*:/i.test(url) && !/\s/.test(url) && !url.startsWith("//");
}

/** One change of the status of an item. */
export interface HistoryEntry {
  /** The local day of the change, `YYYY-MM-DD`. */
  readonly at: string;
  readonly status: Status;
  /** The status word of the file before the migration, when it was not the canonical word. */
  readonly word?: string;
  readonly note?: string;
}

/** One gate number of an item: a measure, its limit and the direction that is better. */
export interface GateNumber {
  readonly name: string;
  readonly value: number;
  readonly limit?: number;
  readonly unit?: string;
  /** `lower` when a smaller value is better, for example a time. */
  readonly better: "lower" | "higher";
  readonly at?: string;
  readonly url?: string;
}

/** The state of one part of an item. A dropped part is not in the gauge. Its work went to the records of its `replacedBy`, or nowhere. */
export type PartState = "done" | "active" | "left" | "dropped";

/**
 * One part of an item, for example one slice of a code review or one step of a migration.
 * The weight is the share of the work in the unit of the item (`partsUnit`), for example the bytes of code of a slice.
 */
export interface ItemPart {
  readonly id: string;
  readonly title: string;
  readonly state: PartState;
  /** The size of the part. It is null when the file gives none: then the gauge counts the parts. */
  readonly weight: number | null;
  readonly note?: string;
  /**
   * The group of the part, for example `Code` or `Test files` of a review. The gauge of an item whose parts name groups
   * shows one bar for each group, with its own percent. A part with no group is in the group `Other` when another part names one.
   */
  readonly group?: string;
  /** The records that took the work of a dropped part: refs `<id>`, `<tracker>/<id>` or `idea:<tracker>/<id>`. */
  readonly replacedBy?: readonly string[];
}

/**
 * The park of an item: the day on which it comes back, and why.
 * `on` names the party that the item waits on, for example a vendor or an upstream project.
 */
export interface Park {
  readonly until: string | null;
  readonly reason?: string;
  readonly on?: string;
}

/** One item of a tracker, in the canonical shape. The fields that the schema does not name stay in `extra`. */
export interface TrackerItem {
  readonly id: string;
  readonly title: string;
  readonly status: Status;
  /** The status word of the file. */
  readonly word: string;
  readonly area: string;
  readonly priority: Priority | null;
  readonly size: Size | null;
  /** The items that this item waits for: an id of the same tracker, or `<tracker>/<id>`. */
  readonly deps: readonly string[];
  readonly summary: string;
  /** The text of the question, when the item waits on a person. */
  readonly ask: string;
  /**
   * The refs of the blockers, when the item is blocked: separated by ", ", each `<tracker>/<id>`, `<id>` or `ask:<id>` (`parseBlockedBy`).
   * An older item that is not blocked can still have words here.
   */
  readonly blockedBy: string;
  /** The words of the cause of a block, in plain text. It is empty when the file has none. */
  readonly blockedReason: string;
  readonly owner: string;
  readonly order: number | null;
  readonly created: string | null;
  readonly started: string | null;
  /** The day on which the item was done. The field is `shipped`. */
  readonly shipped: string | null;
  readonly due: string | null;
  readonly updated: string | null;
  readonly links: readonly Link[];
  readonly history: readonly HistoryEntry[];
  readonly gates: readonly GateNumber[];
  /** The parts of the item, for a gauge of how far it is. It is empty when the item has none. */
  readonly parts: readonly ItemPart[];
  /** The unit of the weights of the parts, for example `bytes of code`. It is empty when the file gives none. */
  readonly partsUnit: string;
  readonly parked: Park | null;
  /** The goal that the item serves: the id of a goal of the same tracker, or `<tracker>/<goal id>`. It is empty when the file has none. */
  readonly goal: string;
  /** The parts of the product goals that the item serves: each entry `<goal>#<part>` of the field `serves`, with no repeat. */
  readonly serves: readonly string[];
  /**
   * The language model that the item needs, for example `fable`: an alias or an id. It is empty when the document has none.
   */
  readonly model: string;
  readonly extra: Readonly<Record<string, unknown>>;
}

/** One document as the file has it: its id is the file name without `.json`. */
export interface RawDoc {
  readonly id: string;
  readonly data: unknown;
}

/** One problem of a document. */
export interface Issue {
  readonly level: "error" | "warning";
  /** The document: `items/<id>`, `releases/<id>` or `meta/tracker`. */
  readonly doc: string;
  readonly field: string;
  readonly message: string;
  /** True for a warning on an old name: an old field, or a status word that is not canonical. */
  readonly oldName?: true;
  /** The id of the rule of the work structure, for example `W2` or `P1`. Other issues have none. */
  readonly rule?: string;
}

/** This function tells if a status word marks an item as ready to start. */
export function isReadyWord(word: unknown): boolean {
  return READY_WORDS.includes(wordKey(word));
}

/** This function tells if an item with this status is open: not done and not dropped. */
export function isOpen(status: Status): boolean {
  return status !== "done" && status !== "dropped";
}

/** This function gives the last day of a change of an item file: the latest day of its date fields and of its history. */
export function changedOf(data: unknown): string | null {
  if (!isRecord(data)) return null;
  let last: string | null = null;
  // One pass with no list: a reader asks this for each history entry of each item.
  const take = (value: unknown): void => {
    const day = dayOf(value);
    if (day !== null && (last === null || day > last)) last = day;
  };
  for (const field of ["updated", "updatedAt", "created", "started", "done", "shipped"]) take(data[field]);
  if (Array.isArray(data["history"])) for (const entry of data["history"] as readonly unknown[]) if (isRecord(entry)) take(entry["at"]);
  return last;
}

/** The days with no change after which an item that did not start is stale. A stale item needs triage, and no worker takes it. */
export const STALE_ITEM_DAYS = 30;

/**
 * The readiness of an item: the one answer to the question "can a session take this item now?".
 *
 * - `ready`: the item did not start, and it can start at this time.
 * - `active`: the item is in progress. Its session can continue it.
 * - `stale`: the item did not start and has no change for `STALE_ITEM_DAYS` days, or no day at all. It needs triage first.
 * - `parked`: a park holds the item until a day.
 * - `blocked`: the status is blocked, or a dependency is open.
 * - `waiting`: the item waits on a person.
 * - `closed`: the item is done or dropped.
 * - `epic`: the record is an open epic. No queue starts an epic: its children are the work.
 */
export type Readiness = "ready" | "active" | "stale" | "parked" | "blocked" | "waiting" | "closed" | "epic";

/** The facts that decide the readiness of an item. */
export interface ReadinessFacts {
  readonly status: Status;
  /** The count of the open dependencies of the item. A done or dropped dependency does not count. */
  readonly openDeps: number;
  readonly parked: boolean;
  /** The last day of a change of the item (`changedOf`), or null. */
  readonly changed: string | null;
  /** True for an epic (`level: "epic"`). An open epic is not ready at any time. */
  readonly epic?: boolean;
}

/** This function gives the readiness of an item on a day (`YYYY-MM-DD`). */
export function readiness(facts: ReadinessFacts, today: string): Readiness {
  if (!isOpen(facts.status)) return "closed";
  if (facts.epic === true) return "epic";
  if (facts.status === "waiting") return "waiting";
  if (facts.status === "blocked" || facts.openDeps > 0) return "blocked";
  if (facts.parked) return "parked";
  if (facts.status === "active") return "active";
  if (facts.changed === null) return "stale";
  const days = Math.floor((Date.parse(today.slice(0, 10)) - Date.parse(facts.changed)) / 86_400_000);
  return days >= STALE_ITEM_DAYS ? "stale" : "ready";
}

const PRIORITY_WORDS: Readonly<Record<string, Priority>> = {
  now: "P0", urgent: "P0", critical: "P0", blocker: "P0",
  high: "P1", "this-week": "P1", week: "P1",
  normal: "P2", medium: "P2", next: "P2",
  low: "P3", later: "P3", someday: "P3",
};

/** This function gives the priority of a value: `P0` to `P3`, a number 0 to 3, or a word, for example `high`. Other values give null. */
export function parsePriority(value: unknown): Priority | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 3) return `P${value}` as Priority;
  const key = text(value).toLowerCase().replace(/\s+/g, "-");
  const match = /^p([0-3])$/.exec(key);
  if (match) return `P${match[1]}` as Priority;
  return PRIORITY_WORDS[key] ?? null;
}

const SIZE_WORDS: Readonly<Record<string, Size>> = { XXL: "XL", SMALL: "S", MEDIUM: "M", LARGE: "L" };

/** This function gives the size of a value: `XS` to `XL`. A range, for example `S–M`, gives the larger size. Other values give null. */
export function parseSize(value: unknown): Size | null {
  const words = text(value).toUpperCase().match(/\b(XXL|XL|XS|S|M|L|SMALL|MEDIUM|LARGE)\b/g);
  if (!words) return null;
  let best = -1;
  for (const word of words) best = Math.max(best, SIZES.indexOf((SIZE_WORDS[word] ?? word) as Size));
  return SIZES[best] ?? null;
}

/** This function gives the links of a value: a list of `{label, url}`, of `{title, href}` or of plain URLs. */
export function linksOf(...lists: unknown[]): Link[] {
  const links: Link[] = [];
  const add = (label: string, url: string): void => {
    if (isLinkUrl(url) && !links.some((link) => link.url === url)) links.push({ label: label || url, url });
  };
  for (const list of lists) {
    if (typeof list === "string") add("Link", list);
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (typeof entry === "string") add("", entry);
      else if (isRecord(entry)) add(text(entry["label"]) || text(entry["title"]) || text(entry["sha"]), text(entry["url"]) || text(entry["href"]));
    }
  }
  return links;
}

/**
 * The old field names for each field of the schema, in the order that the reader tries them.
 * `readItem` tries them only with the option `oldNames`.
 */
export const FIELD_ALIASES: Readonly<Record<string, readonly string[]>> = {
  title: ["name"],
  status: ["state"],
  area: ["section", "phase", "lane"],
  deps: ["dependsOn", "depends", "after"],
  summary: ["notes", "detail", "note"],
  shipped: ["done", "doneAt", "finished"],
  started: ["startedAt"],
  updated: ["updatedAt"],
  size: ["tshirt", "estimate"],
};

/** This function gives the value of a field, with the name that held it. With `oldNames`, it also tries the old names of the field. */
export function pick(data: Data, field: string, oldNames = false): { value: unknown; from: string | null } {
  for (const key of oldNames ? [field, ...(FIELD_ALIASES[field] ?? [])] : [field]) {
    const value = data[key];
    if (value !== undefined && value !== null && value !== "") return { value, from: key };
  }
  return { value: undefined, from: null };
}

/** The form of one entry of the item field `serves`: `<goal>#<part>`, a part of a goal of the product goals. */
export const SERVES_ENTRY: RegExp = /^([\w.-]+)#([\w.-]+)$/;

/** This function gives the entries of the field `serves`: a list, a single text, or nothing. */
export function servesList(value: unknown): unknown[] {
  if (value === undefined || value === null || value === "") return [];
  return Array.isArray(value) ? value : [value];
}

/** This function gives the entries of the field `serves` that have the form `<goal>#<part>`, with no space at the ends and no repeat. */
export function servesOf(value: unknown): string[] {
  const out: string[] = [];
  for (const entry of servesList(value)) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (SERVES_ENTRY.test(trimmed) && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

const KNOWN_FIELDS = new Set([
  "id", "title", "status", "area", "priority", "size", "deps", "summary", "ask", "blockedBy", "blockedReason", "owner", "role", "order",
  "created", "started", "shipped", "due", "updated", "links", "history", "gates", "parts", "partsUnit", "parked", "goal", "serves", "model", "commits", "evidence", "url",
  ...Object.values(FIELD_ALIASES).flat(),
]);

/** The old names of the fields. An old name that the reader does not use stays in `extra`. */
const ALIAS_NAMES: ReadonlySet<string> = new Set(Object.values(FIELD_ALIASES).flat());

/** The fields that the reader uses only in some cases. When the reader does not use one, it stays in `extra`. */
const LOOSE_FIELDS: ReadonlySet<string> = new Set(["ask", "blockedBy", "owner", "role", "title", "area", "size", "deps", "summary", "started", "shipped", "updated"]);

/** This function reads the field `history`. An entry with no day or with an unknown status word is left out. */
export function historyOf(value: unknown, words: StatusWords = STATUS_WORDS): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const out: HistoryEntry[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const at = dayOf(entry["at"]);
    const status = statusOfWord(entry["status"], words);
    if (at === null || status === null) continue;
    const word = text(entry["word"]);
    const note = text(entry["note"]);
    out.push({ at, status, ...(word ? { word } : {}), ...(note ? { note } : {}) });
  }
  return out;
}

/** This function gives the state of a part from its word: done, active (a word of work in progress), dropped (a word of dropped), or left (each other word). */
export function partStateOf(value: unknown, words: StatusWords = STATUS_WORDS): PartState {
  const status = statusOfWord(value, words);
  return status === "done" ? "done" : status === "active" ? "active" : status === "dropped" ? "dropped" : "left";
}

/** This function reads the parts of an item. A part with no id and no title is left out. A weight below 0, or a weight that is not a number, is null. */
export function partsOf(value: unknown, words: StatusWords = STATUS_WORDS): ItemPart[] {
  if (!Array.isArray(value)) return [];
  const out: ItemPart[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const id = text(entry["id"]) || text(entry["title"]);
    if (!id) continue;
    const weight = entry["weight"];
    const note = text(entry["note"]);
    const replacedBy = refList(entry["replacedBy"]);
    const group = text(entry["group"]);
    out.push({
      id,
      title: text(entry["title"]) || id,
      state: partStateOf(entry["state"] ?? entry["status"], words),
      weight: typeof weight === "number" && Number.isFinite(weight) && weight >= 0 ? weight : null,
      ...(note ? { note } : {}),
      ...(group ? { group } : {}),
      ...(replacedBy.length > 0 ? { replacedBy } : {}),
    });
  }
  return out;
}

/** This function reads the field `gates`. An entry with no name or with no number is left out. */
export function gatesOf(value: unknown): GateNumber[] {
  if (!Array.isArray(value)) return [];
  const out: GateNumber[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry["value"] !== "number" || !text(entry["name"])) continue;
    out.push({
      name: text(entry["name"]),
      value: entry["value"],
      ...(typeof entry["limit"] === "number" ? { limit: entry["limit"] } : {}),
      ...(text(entry["unit"]) ? { unit: text(entry["unit"]) } : {}),
      better: entry["better"] === "higher" ? "higher" : "lower",
      ...(dayOf(entry["at"]) ? { at: dayOf(entry["at"]) as string } : {}),
      ...(text(entry["url"]) ? { url: text(entry["url"]) } : {}),
    });
  }
  return out;
}

/** This function reads the field `parked` of an item: the day, the reason and the party. A value that is not a record gives null. */
export function parkOf(value: unknown): Park | null {
  if (!isRecord(value)) return null;
  const reason = text(value["reason"]);
  const on = text(value["on"]);
  return { until: parkEnd(value["until"]), ...(reason ? { reason } : {}), ...(on ? { on } : {}) };
}

/** This function gives the refs of the field `deps` of an item, with no space at the ends. A value that is not a list gives no refs. */
export function depsOf(value: unknown): string[] {
  return refList(value);
}

/**
 * This function gives the status of a raw item document, or null for a document with no status or with an unknown word.
 * A document with no status word can carry the sign `done: true`. A status word always wins.
 */
export function statusOfDoc(data: Readonly<Record<string, unknown>>, words: StatusWords = STATUS_WORDS, oldNames = false): Status | null {
  const word = text(pick(data, "status", oldNames).value);
  return word === "" ? (data["done"] === true ? "done" : null) : statusOfWord(word, words);
}

/** This function gives the day of a date, or null for a value that is not a date of the calendar. */
const realDay = (value: string | null | undefined): string | null => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(Date.parse(value.slice(0, 10))) ? value.slice(0, 10) : null);

/** This function gives the day on which an item was made, or null. */
export function madeDay(item: Pick<TrackerItem, "created" | "history" | "shipped">): string | null {
  return realDay(item.created) ?? realDay(item.history[0]?.at) ?? realDay(item.shipped);
}

/** This function gives the day on which an item closed (done or dropped), or null for an open item. A closed item with no day of its end closed on the day on which it was made. */
export function closedDay(item: Pick<TrackerItem, "status" | "created" | "history" | "shipped" | "updated">): string | null {
  if (isOpen(item.status)) return null;
  const last = [...item.history].reverse().find((entry) => entry.status === item.status);
  return (item.status === "done" ? realDay(item.shipped) : null) ?? realDay(last?.at) ?? realDay(item.updated) ?? madeDay(item);
}

/** The options of `readItem`. */
export interface ReadOptions {
  /** True: also read the old field names of `FIELD_ALIASES`. */
  readonly oldNames?: boolean;
  /** The status words of the store. The default is `STATUS_WORDS`. */
  readonly words?: StatusWords;
}

/**
 * This function reads one item document into the canonical shape. It reads only the canonical field names, unless `options.oldNames` is true.
 * A document with no status word and the field `done: true` is done.
 */
export function readItem(doc: RawDoc, options: ReadOptions = {}): TrackerItem {
  const data = isRecord(doc.data) ? doc.data : {};
  const old = options.oldNames === true;
  const words = options.words ?? STATUS_WORDS;
  const word = text(pick(data, "status", old).value);
  const status = statusOfDoc(data, words, old) ?? "later";
  // The reader uses one field of each group of names. Each other field stays in `extra`, so that a view can show it.
  const used = new Set<string>([pick(data, "status", old).from ?? "status"]);
  const take = (field: string): unknown => { const found = pick(data, field, old); if (found.from) used.add(found.from); return found.value; };
  const first = (...keys: string[]): string => { for (const key of keys) { const value = text(data[key]); if (value) { used.add(key); return value; } } return ""; };
  const order = data["order"];
  const title = text(take("title")) || doc.id;
  const area = text(take("area"));
  const size = parseSize(take("size"));
  const deps = depsOf(take("deps"));
  const summary = text(take("summary"));
  const ask = first("ask") || (status === "waiting" ? first("action") : "");
  const blockedBy = first("blockedBy", "blocker", "waitingOn");
  const owner = first("owner", "role");
  const started = dayOf(take("started"));
  const shipped = dayOf(take("shipped"));
  const updated = dayOf(take("updated"));
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (used.has(key) || (KNOWN_FIELDS.has(key) && !ALIAS_NAMES.has(key) && !LOOSE_FIELDS.has(key))) continue;
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    extra[key] = value;
  }
  return {
    id: text(data["id"]) || doc.id,
    title,
    status,
    word,
    area,
    priority: parsePriority(data["priority"]),
    size,
    deps,
    summary,
    ask,
    blockedBy,
    blockedReason: text(data["blockedReason"]),
    owner,
    order: typeof order === "number" && Number.isFinite(order) ? order : null,
    created: dayOf(data["created"]),
    started,
    shipped,
    due: dayOf(data["due"]),
    updated,
    links: linksOf(data["links"], data["commits"], data["evidence"], data["url"]),
    history: historyOf(data["history"], words),
    gates: gatesOf(data["gates"]),
    parts: partsOf(data["parts"], words),
    partsUnit: text(data["partsUnit"]),
    parked: parkOf(data["parked"]),
    goal: text(data["goal"]),
    serves: servesOf(data["serves"]),
    model: text(data["model"]),
    extra,
  };
}
