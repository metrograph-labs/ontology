/**
 * The rules of the work structure: the problems of one document, and the problems that read more than one document.
 *
 * - Each problem names its rule, for example `W2`. An error breaks a view, and a warning asks for a better record.
 * - The functions read no file. The caller gives the documents of its store.
 */
import { directedCycles } from "@mark1russell7/collections/graph";
import { isRecord } from "@mark1russell7/optional/read";
import { isOpen, partsOf, partStateOf, pick, statusOfDoc, type Issue, type TrackerItem } from "./item.ts";
import {
  BLOCKER_SHAPES, hasAcceptance, ideaRefOf, isBlockedDoc, LAYERS, layerOf, levelOf, mergedIntoOf, mergesOf, parentOf, parseBlockedBy, POINT_BANDS, POINTS, pointsOf, resolveRef, scopeProblem, USER_LAYERS, WORK_LEVELS, workLinksOf, unreadRefs, workRefOf,
  type ReplacedLookup, type WorkLink, type WorkRef,
} from "./refs.ts";
import { STATUS_WORDS, statusOfWord, type StatusWords } from "./status.ts";
import { workStates, type StateSource } from "./states.ts";
import { refList, text } from "./text.ts";

/** The old names of the link fields (W13). The check only counts them. */
export const OLD_LINK_FIELDS = ["relatedTo", "related", "unblocks", "dependencies"] as const;

/** The rules of the work structure whose warnings have no base: the check only counts them. */
export const COUNT_ONLY_RULES: ReadonlySet<string> = new Set(["N1", "W13"]);

/** One problem of the fields of the work structure of a document, with the id of its rule. */
export interface WorkProblem {
  readonly level: "error" | "warning";
  readonly field: string;
  readonly message: string;
  readonly rule: string;
}

const REF_SHAPES = "<id> or <tracker>/<id>";

/**
 * This function gives the problems of the fields of the work structure of one raw item document. It reads no other document.
 *
 * - W1: `level` is not `epic` or `item`.
 * - W2: `parent` is not a ref. An epic can be in an epic.
 * - W3: an epic has a part that is not done or dropped.
 * - W7: `replacedBy` is not a list of refs. Or it is on a record or a part that is not dropped.
 * - W8: `relates` is not a list of refs.
 * - P1: `points` is not one of `POINTS`. P2: an epic has `points`.
 * - W14: `mergedInto` is not a ref, is on a record that is not an epic, or has no `mergedAt`.
 * - L1: `layer` is not one of `LAYERS`. S1: `scope` is not `{in?: string[], out?: string[]}`.
 */
export function workFieldProblems(data: unknown, words: StatusWords = STATUS_WORDS): WorkProblem[] {
  if (!isRecord(data)) return [];
  const out: WorkProblem[] = [];
  const error = (rule: string, field: string, message: string): void => { out.push({ level: "error", field, message, rule }); };
  const isRefs = (value: unknown, ideas: boolean): boolean =>
    Array.isArray(value) && value.length > 0 && value.every((ref) => workRefOf(ref, "") !== null || (ideas && ideaRefOf(ref, "") !== null));
  const level = data["level"];
  if (level !== undefined && !(WORK_LEVELS as readonly unknown[]).includes(level)) error("W1", "level", `The level ${JSON.stringify(level)} is not epic or item. A document with no level is an item.`);
  const epic = level === "epic";
  const parent = data["parent"];
  if (parent !== undefined && workRefOf(parent, "") === null) error("W2", "parent", `The parent ${JSON.stringify(parent)} is not a ref ${REF_SHAPES} of an epic.`);
  if (epic) {
    for (const part of partsOf(data["parts"], words)) {
      if (part.state === "done" || part.state === "dropped") continue;
      error("W3", "parts", `The part ${part.id} of the epic has the state ${part.state}. Each part of an epic is done or dropped: make its work a child item, and drop the part with \`replacedBy\` of that item.`);
    }
  }
  const merged = data["mergedInto"];
  if (merged !== undefined) {
    if (!epic) error("W14", "mergedInto", "Only an epic joins another epic. An item that a different item replaces is dropped with `replacedBy`.");
    else if (workRefOf(merged, "") === null) error("W14", "mergedInto", `The field mergedInto ${JSON.stringify(merged)} is not a ref ${REF_SHAPES} of an epic.`);
    if (typeof data["mergedAt"] !== "string" || Number.isNaN(Date.parse(data["mergedAt"]))) error("W14", "mergedAt", "A record with `mergedInto` has the time of the merge in `mergedAt`.");
  }
  const points = data["points"];
  if (epic && points !== undefined) error("P2", "points", "An epic has no points of its own. Its points are the sum of the points of its children.");
  else if (points !== undefined && !(POINTS as readonly unknown[]).includes(points)) error("P1", "points", `The points ${JSON.stringify(points)} are not one of ${POINTS.join(", ")}.`);
  const layer = data["layer"];
  if (layer !== undefined && !(LAYERS as readonly unknown[]).includes(layer)) error("L1", "layer", `The layer ${JSON.stringify(layer)} is not one of ${LAYERS.join(", ")}.`);
  if (data["scope"] !== undefined) {
    const problem = scopeProblem(data["scope"]);
    if (problem !== null) error("S1", "scope", problem);
  }
  if (data["relates"] !== undefined && !isRefs(data["relates"], false)) error("W8", "relates", `The field relates is not a list of refs ${REF_SHAPES}.`);
  if (data["replacedBy"] !== undefined) {
    if (!isRefs(data["replacedBy"], true)) error("W7", "replacedBy", `The field replacedBy is not a list of refs ${REF_SHAPES} or idea:<tracker>/<id>.`);
    if (statusOfWord(pick(data, "status").value, words) !== "dropped") error("W7", "replacedBy", "Only a dropped record has `replacedBy`. Set the status to dropped, or remove the field.");
  }
  if (Array.isArray(data["parts"])) {
    for (const part of data["parts"]) {
      if (!isRecord(part) || part["replacedBy"] === undefined) continue;
      const id = text(part["id"]) || text(part["title"]);
      if (!isRefs(part["replacedBy"], true)) error("W7", "parts", `The field replacedBy of the part ${id} is not a list of refs ${REF_SHAPES} or idea:<tracker>/<id>.`);
      if (partStateOf(part["state"] ?? part["status"], words) !== "dropped") error("W7", "parts", `The part ${id} has \`replacedBy\`, but its state is not dropped.`);
    }
  }
  return out;
}

/**
 * This function gives the problems of the necessary fields of one raw item document. A reader shows such a document as an open item, so the check reports it.
 *
 * - D1: the document is not a JSON object.
 * - D2: the document has no `title`.
 * - D4: `deps` is not a list of refs.
 * - D3: the document has no `status` and no sign `done: true`, or its status is a word that the store does not have.
 */
export function documentProblems(data: unknown, words: StatusWords = STATUS_WORDS): WorkProblem[] {
  const error = (rule: string, field: string, message: string): WorkProblem => ({ level: "error", field, message, rule });
  if (!isRecord(data)) return [error("D1", "", "The document is not a JSON object.")];
  const out: WorkProblem[] = [];
  if (text(pick(data, "title").value) === "") out.push(error("D2", "title", "The item has no title."));
  const status = pick(data, "status").value;
  if (statusOfDoc(data, words) === null) out.push(error("D3", "status", `${text(status) === "" ? "The item has no status" : `The status ${JSON.stringify(status)} is not a word of the store`}, so each view shows it as later.`));
  const deps = data["deps"];
  const bad = deps === undefined || deps === null ? [] : Array.isArray(deps) ? deps.filter((dep) => workRefOf(dep, "") === null) : [deps];
  if (bad.length > 0) out.push(error("D4", "deps", `The dependencies have ${bad.map((dep) => JSON.stringify(dep)).join(", ")}. The field deps is a list of refs ${REF_SHAPES}, so this value does not hold the item.`));
  return out;
}

/** The records of one tracker for the checks of the work structure that read more than one document. */
export interface WorkSource {
  readonly tracker: string;
  readonly items: readonly TrackerItem[];
  /** The ids of the product ideas of the tracker: a target `idea:<tracker>/<id>` of `replacedBy` names one. */
  readonly ideas?: readonly string[];
  /** The ids of the items that the store has and cannot read. No rule reports a ref to one as lost. An empty id stands for each item of the tracker. */
  readonly unreadable?: readonly string[];
  /** The ids of the product ideas that the store has and cannot read, in the same form. */
  readonly unreadableIdeas?: readonly string[];
}

/** One issue of the work structure, with its tracker and the id of its rule. */
export interface WorkIssue extends Issue {
  readonly tracker: string;
  readonly rule: string;
}

/**
 * This function gives the problems of the work structure that read more than one document.
 *
 * - With `whole`, the sources are all the trackers, and a ref `<tracker>/<id>` resolves. Without it, the sources are one tracker:
 *   the function skips each ref that names a tracker. A check at each write uses this mode, because it reads one tracker only.
 * - A ref in a message is `<id>` for a record of the tracker of the issue, else `<tracker>/<id>`. Thus a problem has one text in the
 *   two modes. Thus a caller can subtract the issues of each tracker from the issues of the whole.
 * - Errors: W2 (a parent that names nothing or a record that is not an epic), W4, W5, W6, W7 (a target that names nothing, a cycle), W8, W14.
 * - Warnings: W9 to W13, W15 (a dependency or a blocker of an open record that names no record), A1, A2, V1, B1 and N1. N1 and W13 have no base (`COUNT_ONLY_RULES`).
 */
export function workIssues(sources: readonly WorkSource[], whole: boolean): { readonly errors: WorkIssue[]; readonly warnings: WorkIssue[] } {
  interface Rec { readonly tracker: string; readonly key: string; readonly item: TrackerItem; readonly links: readonly WorkLink[] }
  const records = new Map<string, Rec>();
  const merges = mergesOf(sources);
  const unread = unreadRefs(sources);
  const ideas = new Set<string>();
  const unreadIdea = unreadRefs(sources.map(({ tracker, unreadableIdeas = [] }) => ({ tracker, unreadable: unreadableIdeas })));
  for (const source of sources) {
    for (const raw of source.items) {
      const item = merges.closed(source.tracker, raw);
      const key = `${source.tracker}/${item.id}`;
      if (!records.has(key)) records.set(key, { tracker: source.tracker, key, item, links: workLinksOf(item) });
    }
    for (const id of source.ideas ?? []) ideas.add(`${source.tracker}/${id}`);
  }
  const errors: WorkIssue[] = [];
  const warnings: WorkIssue[] = [];
  const shown = (key: string, tracker: string): string => (key.startsWith(`${tracker}/`) ? key.slice(tracker.length + 1) : key);
  const add = (list: WorkIssue[], rec: Rec, field: string, rule: string, message: string): void => {
    list.push({ level: list === errors ? "error" : "warning", tracker: rec.tracker, doc: `items/${rec.item.id}`, field, message, rule });
  };
  const err = (rec: Rec, field: string, rule: string, message: string): void => add(errors, rec, field, rule, message);
  const warn = (rec: Rec, field: string, rule: string, message: string): void => add(warnings, rec, field, rule, message);
  // A ref that the mode resolves. A ref to a document that the store cannot read is not lost, so no rule looks at it. A check of one tracker skips a ref that names a tracker: the check of the whole resolves it.
  const refIn = (value: string, rec: Rec): WorkRef | null => {
    const ref = workRefOf(value, rec.tracker);
    return ref === null || (!whole && ref.named) || unread(ref.key) ? null : ref;
  };
  const lookup: ReplacedLookup = (key) => {
    const rec = records.get(key);
    if (rec !== undefined) return refList(rec.item.extra["replacedBy"]);
    // A check of one tracker does not know the records of the other trackers: the chain ends there.
    return whole ? undefined : [];
  };
  const isReplaced = (rec: Rec): boolean => rec.item.status === "dropped" && refList(rec.item.extra["replacedBy"]).length > 0;
  const LINK_WORDS: Readonly<Record<WorkLink["field"], string>> = { deps: "dependency", blockedBy: "blocker", parent: "parent", serves: "part of a goal", goal: "goal", relates: "related record", replacedBy: "replacement", parts: "replacement" };

  // The parents: W2 and the map of each record to the record of its field `parent`.
  const up = new Map<string, string>();
  for (const rec of records.values()) {
    const value = rec.item.extra["parent"];
    if (typeof value !== "string" || value.trim() === "") continue;
    const ref = refIn(value, rec);
    if (ref === null) continue;
    const target = records.get(ref.key);
    if (target === undefined) {
      err(rec, "parent", "W2", `The parent ${value.trim()} names no record. Name an epic: <id> of this tracker, or <tracker>/<id>.`);
      continue;
    }
    // The children of an epic that joined another epic are children of the epic that stands.
    const end = merges.standing(target.key);
    if (end === target.key || end !== rec.key) up.set(rec.key, end);
    if (levelOf(target.item) !== "epic") {
      err(rec, "parent", "W2", `The parent ${shown(target.key, rec.tracker)} is not an epic. The parent of a record is an epic: give that record \`level: "epic"\`, or name a different parent.`);
      err(target, "level", "W2", `The record ${shown(rec.key, target.tracker)} names this record as its parent, but this record is not an epic. Give it \`level: "epic"\`, or change the parent of that record.`);
    }
  }
  // W4: a cycle of parent links. The text starts at the smallest key, so it is the same from each record of the cycle.
  const cycles = new Set<string>();
  for (const start of up.keys()) {
    const path: string[] = [];
    const seen = new Set<string>();
    let at: string | undefined = start;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      path.push(at);
      at = up.get(at);
    }
    if (at === undefined) continue;
    const loop = path.slice(path.indexOf(at));
    const first = loop.indexOf([...loop].sort()[0] ?? "");
    const ordered = [...loop.slice(first), ...loop.slice(0, first)];
    const id = ordered.join(" ");
    if (cycles.has(id)) continue;
    cycles.add(id);
    for (const key of ordered) {
      const rec = records.get(key);
      if (rec !== undefined) err(rec, "parent", "W4", `The parent links make a cycle: ${[...ordered, ordered[0] ?? ""].map((k) => shown(k, rec.tracker)).join(" -> ")}.`);
    }
  }
  const ancestors = (key: string): string[] => {
    const out: string[] = [];
    let at = up.get(key);
    while (at !== undefined && !out.includes(at) && at !== key) {
      out.push(at);
      at = up.get(at);
    }
    return out;
  };
  // W14: a merge names an epic, and the merges make no cycle. The readers follow the chain to its end.
  const joined = (rec: Rec): Rec | undefined => {
    const key = mergedIntoOf({ level: levelOf(rec.item), mergedInto: rec.item.extra["mergedInto"] }, rec.tracker);
    return key === null ? undefined : records.get(key);
  };
  for (const rec of records.values()) {
    const value = rec.item.extra["mergedInto"];
    if (typeof value !== "string" || levelOf(rec.item) !== "epic" || refIn(value, rec) === null) continue;
    const target = joined(rec);
    if (target === undefined || levelOf(target.item) !== "epic") {
      err(rec, "mergedInto", "W14", `The field mergedInto ${value.trim()} names no epic.`);
      continue;
    }
    const seen = new Set<Rec>();
    for (let at: Rec | undefined = rec; at !== undefined && !seen.has(at); ) {
      seen.add(at);
      at = joined(at);
      if (at === rec) err(rec, "mergedInto", "W14", `The merge of ${rec.item.id} comes back to it. Remove one field \`mergedInto\` of the cycle.`);
    }
  }
  // The children of each epic: the records whose parent is the epic.
  const children = new Map<string, Rec[]>();
  for (const [child, parent] of up) {
    const rec = records.get(child);
    const epic = records.get(parent);
    if (rec === undefined || epic === undefined || levelOf(epic.item) !== "epic") continue;
    children.set(parent, [...(children.get(parent) ?? []), rec]);
  }

  for (const rec of records.values()) {
    const open = isOpen(rec.item.status);
    const epic = levelOf(rec.item) === "epic";
    const above = ancestors(rec.key);
    const relates = new Set<string>();
    for (const link of rec.links) {
      // W5: a blocks link between a record and its ancestor or its child.
      if (link.kind === "blocks") {
        const ref = refIn(link.target, rec);
        const target = ref === null ? undefined : records.get(ref.key);
        // W15: an open record waits for a record that is not in the store. The views cannot hold the record for it.
        if (ref !== null && target === undefined && open) warn(rec, link.field, "W15", `The ${LINK_WORDS[link.field]} ${link.target} names no record, so it does not hold this record. Name a record of the store, or remove the link.`);
        if (target !== undefined && above.includes(target.key)) err(rec, link.field, "W5", `The ${LINK_WORDS[link.field]} ${shown(target.key, rec.tracker)} is the epic of this item. A child does not wait for its own epic: remove the link.`);
        else if (target !== undefined && ancestors(target.key).includes(rec.key)) err(rec, link.field, "W5", `The ${LINK_WORDS[link.field]} ${shown(target.key, rec.tracker)} is a child of this epic. An epic does not wait for its own child: remove the link.`);
      }
      // W7: each target of replacedBy exists, and the chain has no cycle.
      if (link.kind === "replacedBy") {
        const where = link.part === undefined ? "" : `The part ${link.part}: `;
        const idea = ideaRefOf(link.target, rec.tracker);
        if (idea !== null) {
          if ((whole || !idea.named) && !ideas.has(idea.key) && !unreadIdea(idea.key)) err(rec, link.field, "W7", `${where}The replacement ${link.target} names no product idea.`);
          continue;
        }
        const ref = refIn(link.target, rec);
        if (ref === null) continue;
        if (!records.has(ref.key)) {
          err(rec, link.field, "W7", `${where}The replacement ${link.target} names no record.`);
          continue;
        }
        if (resolveRef(link.target, rec.tracker, lookup).cycle) err(rec, link.field, "W7", `${where}The chain of replacedBy from ${shown(ref.key, rec.tracker)} makes a cycle.`);
      }
      // W8: a related record exists, is not the record itself and is not a repeat.
      if (link.kind === "relates") {
        const ref = refIn(link.target, rec);
        if (ref === null) continue;
        if (ref.key === rec.key) err(rec, "relates", "W8", "The record relates to itself. Remove the entry.");
        else if (relates.has(ref.key)) err(rec, "relates", "W8", `The entry ${shown(ref.key, rec.tracker)} of relates is a repeat. Remove it.`);
        else if (!records.has(ref.key)) err(rec, "relates", "W8", `The entry ${link.target} of relates names no record.`);
        relates.add(ref.key);
      }
      // W11: an open record names a replaced record in a link of the kind blocks, part of (parent) or relates.
      if (open && (link.kind === "blocks" || link.kind === "relates" || link.field === "parent")) {
        const ref = refIn(link.target, rec);
        const target = ref === null ? undefined : records.get(ref.key);
        if (target !== undefined && target.key !== rec.key && isReplaced(target)) {
          const ends = resolveRef(target.key, rec.tracker, lookup).ends.map((key) => shown(key, rec.tracker));
          warn(rec, link.field, "W11", `The ${LINK_WORDS[link.field]} ${shown(target.key, rec.tracker)} is dropped and replaced by ${ends.join(", ") || "nothing that exists"}. Name the record at the end of the chain.`);
        }
      }
    }
    // W12: relates and a link of another kind between the same two records.
    for (const key of relates) {
      const other = records.get(key);
      if (other === undefined || key === rec.key) continue;
      const linked = (a: Rec, b: Rec): boolean => a.links.some((link) => link.kind !== "relates" && link.field !== "serves" && link.field !== "goal" && refIn(link.target, a)?.key === b.key);
      if (linked(rec, other) || linked(other, rec)) warn(rec, "relates", "W12", `The record has a link of another kind with ${shown(key, rec.tracker)}, so it needs no relates entry for it. Remove the entry.`);
    }
    // W6: a done or dropped epic has no open child. The children of a merged epic are at the epic that stands.
    if (epic && !open && rec.item.extra["mergedInto"] === undefined) {
      for (const child of children.get(rec.key) ?? []) {
        if (!isOpen(child.item.status)) continue;
        err(rec, "status", "W6", `The epic is ${rec.item.status}, but its child ${shown(child.key, rec.tracker)} is open. Close the child, or open the epic again.`);
        err(child, "parent", "W6", `The epic ${shown(rec.key, child.tracker)} of this item is ${rec.item.status}, but this item is open. Close the item, or open its epic again.`);
      }
    }
    // W13: an old name of a link field. The check only counts it.
    for (const field of OLD_LINK_FIELDS) if (rec.item.extra[field] !== undefined) warn(rec, field, "W13", `The old field \`${field}\` has no reader. Move it to deps or relates.`);
    const points = pointsOf(rec.item);
    // B1: points outside the band of the size.
    if (!epic && points !== null && rec.item.size !== null && !POINT_BANDS[rec.item.size].includes(points)) {
      warn(rec, "points", "B1", `The item has ${points} points and the size ${rec.item.size}. The points of the size ${rec.item.size} are ${POINT_BANDS[rec.item.size].join(" or ")}: change the points or the size.`);
    }
    if (!open) continue;
    if (epic) {
      // W9: an open epic serves a goal.
      if (rec.item.serves.length === 0 && !rec.item.goal && !up.has(rec.key)) warn(rec, "serves", "W9", "The open epic serves no goal. Name its part of a goal in `serves`, or its goal in `goal`.");
      const kids = (children.get(rec.key) ?? []).filter((child) => isOpen(child.item.status));
      // W10: an open epic has an open child.
      if (kids.length === 0) warn(rec, "level", "W10", "The open epic has no open child. Give it child items with `parent`, or close it.");
      // A2: an open epic has an acceptance.
      if (!hasAcceptance(rec.item)) warn(rec, "acceptance", "A2", "The open epic has no acceptance: the test that tells that it is done.");
      // V1: the open children of an epic do not all have one layer that does not reach a user.
      const layers = kids.map((child) => layerOf(child.item));
      const only = layers[0];
      if (only !== null && only !== undefined && layers.every((layer) => layer === only) && !USER_LAYERS.includes(only)) {
        warn(rec, "layer", "V1", `Each open child of the epic has the layer ${only}. An epic needs a child that reaches a user: the layer ui or slice.`);
      }
      continue;
    }
    // W9: an open item has a parent: an epic, a part of a goal or a goal.
    if (parentOf(rec.item) === null) warn(rec, "parent", "W9", "The open item has no parent. Name its epic in `parent`, or a part of a goal in `serves`.");
    // A1: an open item with points has an acceptance.
    if (points !== null && !hasAcceptance(rec.item)) warn(rec, "acceptance", "A1", "The open item has points and no acceptance: the test that tells that it is done.");
    // N1: an open item has points. The check only counts it.
    if (points === null) warn(rec, "points", "N1", "The open item has no points.");
  }
  return { errors, warnings };
}

/**
 * This function gives the problems of the field `blockedBy` of a raw item document.
 * A good item and an item that is not blocked get an empty list.
 * - A blocked item needs `blockedBy`: a text of refs separated by ", " (`BLOCKER_SHAPES`). The words of the cause go in `blockedReason`.
 * - Each token must have a ref shape. This function does not know if the ref resolves.
 * - `shapes` tells the forms of a ref in the words of the store, for example the name of its questions.
 */
export function blockedByProblems(data: unknown, words: StatusWords = STATUS_WORDS, shapes: string = BLOCKER_SHAPES): string[] {
  if (!isRecord(data) || !isBlockedDoc(data, words)) return [];
  const value = data["blockedBy"];
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return [`The blocked item names no blocker. Set blockedBy to the refs of what blocks it, separated by ", ": ${shapes}. The words of the cause go in blockedReason.`];
  }
  if (typeof value !== "string") return [`The field blockedBy is not a text. Write the refs separated by ", ": ${shapes}.`];
  const { refs, bad } = parseBlockedBy(value);
  const out = bad.map((token) => `The blocker "${token}" is not a ref. Use ${shapes}, and put words in blockedReason.`);
  if (refs.length === 0 && bad.length === 0) out.push(`The blocked item names no blocker. Set blockedBy to ${shapes}.`);
  return out;
}

/**
 * This function gives the cycles of the records that wait for each other, over some trackers. No record of a cycle can start.
 * A record waits for its dependencies. An open record also waits for its open children and for the open dependencies of the epics above it.
 * Each cycle is a list of keys `<tracker>/<id>`, with the first key at the end again. Items that all wait for each other give one shortest cycle.
 */
export function dependencyCycles(sources: readonly StateSource[]): string[][] {
  const states = workStates(sources);
  const keys = new Set(sources.flatMap(({ tracker, items }) => items.map((item) => `${tracker}/${item.id}`)));
  return directedCycles(keys, states.waits).map((cycle) => [...cycle.path]);
}
