/**
 * The state of each record of some trackers: its status, what it waits for, and if it is open.
 *
 * A link can name a record of another tracker. Thus one reader looks at all the trackers, and the backlog and the cycle search use it.
 * This module reads no file.
 */
import { isOpen, type TrackerItem } from "./item.ts";
import { levelOf, mergesOf, parentRefOf, parentStatus, unreadRefs, workRefOf, type Merges } from "./refs.ts";
import type { Status } from "./status.ts";

/** The items of one tracker, as `workStates` reads them. */
export interface StateSource {
  readonly tracker: string;
  readonly items: readonly Pick<TrackerItem, "id" | "status" | "deps" | "extra">[];
  /** The ids of the items that the store has and cannot read. An empty id stands for each item of the tracker. */
  readonly unreadable?: readonly string[];
}

/** The state of the records of some trackers. Each key is `<tracker>/<id>`. */
export interface WorkStates {
  /** The merges of the epics. */
  readonly merges: Merges;
  /** This function gives the status of a record. A merged epic is dropped, and a done parent with an open child is blocked. An unknown record gives null. */
  status(key: string): Status | null;
  /** This function tells if the record that stands for a key is open. An unknown record gives null. A document that the store cannot read is open, because nobody knows that it is done. */
  open(key: string): boolean | null;
  /** This function gives the dependencies of the epics above an item. They hold the item. An epic gives none. */
  held(key: string): readonly string[];
  /** This function gives the links of a record for the cycle search: its dependencies. An open record also has its open children and the open dependencies of the epics above it. */
  waits(key: string): readonly string[];
}

/** This function gives the state of each record of some trackers. Two records with one id count as the first one. */
export function workStates(sources: readonly StateSource[]): WorkStates {
  interface Rec { readonly epic: boolean; readonly deps: readonly string[]; readonly parent: string | null }
  const merges = mergesOf(sources);
  const unread = unreadRefs(sources);
  const records = new Map<string, Rec>();
  const status = new Map<string, Status>();
  for (const { tracker, items } of sources) {
    for (const item of items) {
      const key = `${tracker}/${item.id}`;
      if (records.has(key)) continue;
      const state = merges.closed(tracker, item).status;
      const joined = state !== item.status || merges.standing(key) !== key;
      // A merge can lead a record to itself, and then the link is gone. A record that names itself keeps its link, so the cycle search finds it.
      const standing = (ref: { readonly key: string } | null): string[] => {
        const end = ref === null ? null : merges.standing(ref.key);
        return end === null || (end === key && ref?.key !== key) ? [] : [end];
      };
      status.set(key, state);
      records.set(key, {
        epic: levelOf(item) === "epic",
        deps: joined ? [] : [...new Set(item.deps.flatMap((dep) => standing(workRefOf(dep, tracker))))],
        parent: standing(parentRefOf(item.extra, tracker))[0] ?? null,
      });
    }
  }

  const parents = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const [key, { epic, parent }] of records) {
    const above = parent === null || parent === key ? undefined : records.get(parent);
    if (parent === null || above === undefined || (epic && !above.epic)) continue;
    parents.set(key, parent);
    children.set(parent, [...(children.get(parent) ?? []), key]);
  }
  const openChildren = (key: string): string[] => (children.get(key) ?? []).filter((child) => isOpen(status.get(child) ?? "done"));
  for (let moved = true; moved; ) {
    moved = false;
    for (const key of children.keys()) {
      const was = status.get(key) ?? "later";
      const next = parentStatus(was, openChildren(key).length);
      if (next === was) continue;
      status.set(key, next);
      moved = true;
    }
  }

  const epicsAbove = (key: string): string[] => {
    const above: string[] = [];
    for (let at = parents.get(key); at !== undefined && at !== key && !above.includes(at); at = parents.get(at)) above.push(at);
    return above.filter((at) => records.get(at)?.epic === true);
  };
  // The records below an epic do not hold each other, so a dependency of the epic on a record below it holds no other item.
  const held = (key: string): string[] => {
    if (records.get(key)?.epic !== false) return [];
    const above = epicsAbove(key);
    return [...new Set(above.flatMap((epic) => (records.get(epic)?.deps ?? []).filter((dep) => dep !== key && !above.includes(dep) && !epicsAbove(dep).includes(epic))))];
  };
  const open = (key: string): boolean | null => {
    const end = merges.standing(key);
    const state = status.get(end);
    return state === undefined ? (unread(end) ? true : null) : isOpen(state);
  };
  return {
    merges,
    status: (key) => status.get(key) ?? null,
    open,
    held,
    waits: (key) => [...new Set([...(records.get(key)?.deps ?? []), ...(open(key) === true ? [...openChildren(key), ...held(key).filter((dep) => open(dep) !== false)] : [])])],
  };
}
