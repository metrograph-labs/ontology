/**
 * The store of the items: the one interface between the engine and a folder, a database or the memory.
 *
 * - A store gives the names of its trackers, and the documents of one tracker.
 * - `readRecords` reads the trackers of a store into the canonical records. `memoryStore` is a store over documents in the memory.
 */
import { isRecord } from "@mark1russell7/optional/read";
import { partsOf, readItem, type RawDoc } from "./item.ts";
import type { WorkSource } from "./rules.ts";
import { STATUS_WORDS, type StatusWords } from "./status.ts";
import { text } from "./text.ts";
import type { TreeGoal, WorkGoal } from "./tree.ts";

/** The documents of one tracker. */
export interface TrackerDocs {
  readonly items: readonly RawDoc[];
  /** The goals of the tracker, for the tree. */
  readonly goals?: readonly RawDoc[];
  /** The ids of the product ideas of the tracker. A link `replacedBy` can name one. */
  readonly ideas?: readonly string[];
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
export type WorkItemsErrorCode = "TRACKER_UNKNOWN" | "ITEM_UNKNOWN" | "STORE_UNREADABLE";

/** The error of a read of a store: a name that the store does not have, or a document that is not JSON. */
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
 */
export async function readRecords(store: ItemStore, trackers?: readonly string[], words: StatusWords = STATUS_WORDS): Promise<StoreRecords> {
  const listed = await store.trackers();
  const unknown = (name: string): WorkItemsError => new WorkItemsError("TRACKER_UNKNOWN", `The store has no tracker ${JSON.stringify(name)}.`);
  const missing = trackers?.find((name) => !listed.includes(name));
  if (missing !== undefined) throw unknown(missing);
  const sources: WorkSource[] = [];
  const goals: WorkGoal[] = [];
  const docs = new Map<string, readonly RawDoc[]>();
  for (const tracker of new Set(trackers ?? listed)) {
    const found = await store.read(tracker);
    if (found === null) throw unknown(tracker);
    docs.set(tracker, found.items);
    sources.push({ tracker, items: found.items.map((doc) => readItem(doc, { words })), ...(found.ideas === undefined ? {} : { ideas: found.ideas }) });
    for (const doc of found.goals ?? []) goals.push({ tracker, goal: goalOf(doc, words) });
  }
  return { sources, goals, docs };
}
