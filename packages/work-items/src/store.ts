/**
 * The store of the items: the one interface between the engine and a folder, a database or the memory.
 *
 * - A store gives the names of its trackers, and the documents of one tracker.
 * - `readRecords` reads the trackers of a store into the canonical records. `memoryStore` is a store over documents in the memory.
 */
import { isRecord } from "@mark1russell7/optional/read";
import { partsOf, readItem, type RawDoc, type TrackerItem } from "./item.ts";
import type { WorkSource } from "./rules.ts";
import { STATUS_WORDS, type StatusWords } from "./status.ts";
import { text } from "./text.ts";
import type { TreeGoal, WorkGoal } from "./tree.ts";

/** A document that the store has and cannot read. The message has no path of the computer, because a host can send it to another computer. */
export interface UnreadableDoc {
  /** The collection and the id, for example `items/A`. A name with no id is the full collection, and an empty text is the full tracker. */
  readonly doc: string;
  readonly message: string;
}

/** The documents of one tracker. */
export interface TrackerDocs {
  readonly items: readonly RawDoc[];
  /** The goals of the tracker, for the tree. */
  readonly goals?: readonly RawDoc[];
  /** The ids of the product ideas of the tracker. A link `replacedBy` can name one. */
  readonly ideas?: readonly string[];
  /** The documents that the store cannot read, for example a file that is not JSON. */
  readonly unreadable?: readonly UnreadableDoc[];
}

/** A store of items. Each function can give its answer at once or as a promise. */
export interface ItemStore {
  /** The resources that a read uses, for example `fs` or `network`, for the effects of the procedures. Absent: not known. */
  readonly reads?: readonly string[];
  /** This function gives the names of the trackers that the caller can read. */
  trackers(): readonly string[] | Promise<readonly string[]>;
  /** This function gives the documents of a tracker, or null for a tracker that the caller cannot read. */
  read(tracker: string): TrackerDocs | null | Promise<TrackerDocs | null>;
}

/** The codes of a `WorkItemsError`. */
export type WorkItemsErrorCode = "TRACKER_UNKNOWN" | "ITEM_UNKNOWN" | "LINK_UNKNOWN" | "GOAL_UNKNOWN" | "STORE_UNREADABLE";

/** The error of a question to a store. The store does not have the name or the link, or it cannot read a document. */
export class WorkItemsError extends Error {
  override readonly name: string = "WorkItemsError";
  readonly code: WorkItemsErrorCode;
  constructor(code: WorkItemsErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** The records of some trackers of a store. */
export interface StoreRecords {
  readonly sources: readonly WorkSource[];
  readonly goals: readonly WorkGoal[];
  /** The documents of each tracker, as the store has them. */
  readonly docs: ReadonlyMap<string, readonly RawDoc[]>;
  /** The documents that the store cannot read, with their trackers. */
  readonly unreadable: readonly (UnreadableDoc & { readonly tracker: string })[];
}

/**
 * This function gives the records again when the store can read each document of the trackers. With no `trackers`, it looks at each tracker.
 * Else it gives the error `STORE_UNREADABLE`, so a caller cannot read a part of the items as all the items.
 * `collections` has the collections that the caller needs: `items`, `goals` or `ideas`. The default is each collection.
 */
export function requireReadable(records: StoreRecords, trackers?: readonly string[], collections?: readonly string[]): StoreRecords {
  const found = records.unreadable.filter(({ tracker, doc }) => (trackers?.includes(tracker) ?? true) && (doc === "" || (collections?.includes(doc.split("/")[0]!) ?? true)));
  const first = found[0];
  if (first === undefined) return records;
  throw new WorkItemsError("STORE_UNREADABLE", found.length === 1 ? first.message : `${first.message} The store cannot read ${found.length} documents.`);
}

/** This function gives a store over documents in the memory. */
export function memoryStore(trackers: Readonly<Record<string, TrackerDocs>>): ItemStore {
  const own = new Map(Object.entries(trackers));
  return { reads: [], trackers: () => [...own.keys()], read: (tracker) => own.get(tracker) ?? null };
}

/** This function reads the goal of a document for the tree: its title, its product, its order and its parts. */
export function goalOf(doc: RawDoc, words: StatusWords = STATUS_WORDS): TreeGoal {
  const data = isRecord(doc.data) ? doc.data : {};
  const id = text(data["id"]) || doc.id;
  const order = data["order"];
  return { id, title: text(data["title"]) || id, product: text(data["product"]), order: typeof order === "number" && Number.isFinite(order) ? order : null, parts: partsOf(data["parts"], words) };
}

/**
 * This function reads the trackers of a store. With no `trackers`, it reads each tracker of the store.
 * A name that the store does not list gives the error `TRACKER_UNKNOWN`, so a caller cannot read an empty answer as an empty tracker.
 * A document that the store cannot read gives the error `STORE_UNREADABLE`. With `broken` as `"give"`, the answer has it in `unreadable`.
 */
export async function readRecords(store: ItemStore, trackers?: readonly string[], words: StatusWords = STATUS_WORDS, broken: "throw" | "give" = "throw"): Promise<StoreRecords> {
  const listed = await store.trackers();
  const unknown = (name: string): WorkItemsError => new WorkItemsError("TRACKER_UNKNOWN", `The store has no tracker ${JSON.stringify(name)}.`);
  const missing = trackers?.find((name) => !listed.includes(name));
  if (missing !== undefined) throw unknown(missing);
  const sources: WorkSource[] = [];
  const goals: WorkGoal[] = [];
  const docs = new Map<string, readonly RawDoc[]>();
  const unreadable: (UnreadableDoc & { readonly tracker: string })[] = [];
  for (const tracker of new Set(trackers ?? listed)) {
    const found = await store.read(tracker);
    // The store lists a tracker that this caller cannot read. It stops only an answer that needs it.
    if (found === null && trackers === undefined) {
      unreadable.push({ tracker, doc: "", message: `The store does not give the tracker ${JSON.stringify(tracker)} to this caller.` });
      sources.push({ tracker, items: [], unreadable: [""], unreadableIdeas: [""] });
      continue;
    }
    if (found === null) throw unknown(tracker);
    docs.set(tracker, found.items);
    for (const doc of found.unreadable ?? []) unreadable.push({ ...doc, tracker });
    const lostOf = (collection: string): string[] => (found.unreadable ?? []).flatMap(({ doc }) => (doc === collection || doc.startsWith(`${collection}/`) ? [doc.slice(collection.length + 1)] : []));
    const lost = lostOf("items"), lostIdeas = lostOf("ideas");
    // Two documents can have one id. Each view reads the first one, and rule D5 of the check reports the other.
    const items = new Map<string, TrackerItem>();
    for (const doc of found.items) {
      const item = readItem(doc, { words });
      if (!items.has(item.id)) items.set(item.id, item);
    }
    sources.push({
      tracker, items: [...items.values()],
      ...(found.ideas === undefined ? {} : { ideas: found.ideas }), ...(lost.length === 0 ? {} : { unreadable: lost }), ...(lostIdeas.length === 0 ? {} : { unreadableIdeas: lostIdeas }),
    });
    for (const doc of found.goals ?? []) goals.push({ tracker, goal: goalOf(doc, words) });
  }
  const records: StoreRecords = { sources, goals, docs, unreadable };
  return broken === "throw" ? requireReadable(records) : records;
}
