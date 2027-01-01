/**
 * The tree of the work structure: the goals, the epics, the items and the subtasks, with their roll-ups.
 *
 * - The tree has the goals by product, the parts of each goal, and the epics and the items under each part.
 *   It also has the children of each epic, and the subtasks (the entries of `parts`) of each item. The records of a goal with no part (the field `goal`) are under the goal.
 * - The group "No parent" (key `no-parent`) has each open record that has no place in the tree. A closed record with no place is only counted.
 *   Two cases show such a closed record: the input `closed`, and a closed epic with an open child. So the tree loses no open record.
 * - Each node has its calculated values. The gauge does not count a dropped child or subtask. The points of an epic are
 *   the sum over its children that are not dropped, with the points done. A node also has its links in the two directions and the ends of a chain of `replacedBy`.
 *
 * `workTree` reads no file: the caller gives it the records of its trackers.
 */
import { DEFAULT_SIZE, isOpen, SIZE_WEIGHT, type ItemPart, type PartState, type Size, type TrackerItem } from "./item.ts";
import { ideaRefOf, layerOf, levelOf, parentOf, pointsOf, resolveRef, workLinksOf, workRefOf, type Layer, type RefEnds, type WorkLinkKind } from "./refs.ts";
import type { WorkSource } from "./rules.ts";
import { workStates } from "./states.ts";
import type { Status } from "./status.ts";
import { refList } from "./text.ts";

/** The default tracker of the product goals. A record names a part of a goal of this tracker in `serves`. */
export const PRODUCT_GOALS = "products";

/** The facts of a goal that the tree reads. */
export interface TreeGoal {
  readonly id: string;
  readonly title: string;
  /** The product of the goal, or an empty text. Then the tracker of the goal is the product. */
  readonly product: string;
  readonly order: number | null;
  readonly parts: readonly Pick<ItemPart, "id" | "title" | "state">[];
}

/** The levels of a node of the tree. `product` groups the goals, `part` is a part of a goal, and `none` is the group of the records with no parent. */
export type WorkNodeLevel = "product" | "goal" | "part" | "epic" | "item" | "subtask" | "none";

/** A gauge: the done amount and the whole amount. A dropped child or subtask is in neither. */
export interface WorkGauge {
  readonly done: number;
  readonly total: number;
  /** The unit of the two amounts: a count of subtasks, or a count of items. */
  readonly unit: "subtasks" | "items";
  /** The share that is done, from 0 to 1. Over items, the size weight of each item (`SIZE_WEIGHT`) is its weight. */
  readonly share: number;
}

/** The points of an epic, a part or a goal: the sum of the points of the items below it that are not dropped. */
export interface WorkPoints {
  readonly total: number;
  readonly done: number;
  /** The share of the points that is done, from 0 to 1, or 0 with no points. */
  readonly share: number;
  /** The open items below with no points. Their work is not in `total`. */
  readonly unpointed: number;
}

/** The refs of the links of one kind. */
export type WorkLinkSet = Readonly<Record<WorkLinkKind, readonly string[]>>;

/** The links of a record: `out` from the record that stores the link, `back` from the other side. A link `relates` is in `out` on each side. */
export interface WorkNodeLinks {
  readonly out: WorkLinkSet;
  readonly back: WorkLinkSet;
}

/** One node of the tree. */
export interface WorkNode {
  /** The address of the node: `<tracker>/<id>` for a record, `<goal>` and `<goal>#<part>` for a product goal and its part, `<tracker>/<id>#<part>` for a subtask. */
  readonly key: string;
  readonly level: WorkNodeLevel;
  /** The tracker of a goal, a part or a record, or null for a product and the group. */
  readonly tracker: string | null;
  readonly id: string;
  readonly title: string;
  /** The status of a record, the state of a part or a subtask, or null for a product, a goal and the group. */
  readonly status: Status | PartState | null;
  readonly gauge: WorkGauge | null;
  /** The points of an item, or null. */
  readonly points: number | null;
  /** The points below an epic, a part, a goal or a product, or null for an item and a subtask. */
  readonly sum: WorkPoints | null;
  /** The layer of an item, or null. */
  readonly layer: Layer | null;
  /** The size of an item, or null. An epic has no size of its own. */
  readonly size: Size | null;
  /** The links of a record. Other nodes have none. */
  readonly links?: WorkNodeLinks;
  /** The ends of the chain of `replacedBy` of a dropped record or subtask. */
  readonly replacedBy?: RefEnds;
  readonly children: readonly WorkNode[];
}

/** One goal of a tracker, with the tracker that holds it. */
export interface WorkGoal {
  readonly tracker: string;
  readonly goal: TreeGoal;
}

/** The input of the tree: the records of each tracker, and the goals. */
export interface WorkTreeInput {
  readonly sources: readonly WorkSource[];
  readonly goals: readonly WorkGoal[];
  /** The tracker of the product goals. The default is `PRODUCT_GOALS`. */
  readonly goalTracker?: string;
  /** Only the records of these trackers. The tree keeps a goal or a part only when a record of them is below it. */
  readonly trackers?: readonly string[];
  /** Only this goal: an id of a product goal, or `<tracker>/<id>`. The tree has no group "No parent". */
  readonly goal?: string;
  /** True: the group "No parent" also has the closed records with no place in the tree. The counts stay the same. */
  readonly closed?: boolean;
}

/** The counts of the tree. */
export interface WorkTreeCounts {
  readonly goals: number;
  readonly epics: number;
  readonly items: number;
  /** The open records of the group "No parent". */
  readonly noParent: number;
  /** The closed records with no place in the tree. The tree shows one only with the input `closed`, or when it is an epic with an open child. */
  readonly closedNoParent: number;
}

/** The tree of the work. */
export interface WorkTree {
  readonly roots: readonly WorkNode[];
  readonly counts: WorkTreeCounts;
}

const KINDS: readonly WorkLinkKind[] = ["blocks", "partOf", "relates", "replacedBy"];
const emptySet = (): Record<WorkLinkKind, string[]> => ({ blocks: [], partOf: [], relates: [], replacedBy: [] });
const weightOf = (item: TrackerItem): number => SIZE_WEIGHT[item.size ?? DEFAULT_SIZE];
/** The order of the keys. One collator for each compare makes the tree faster than `localeCompare` with options. */
const byKey = new Intl.Collator("en", { numeric: true }).compare;

/** This function gives the gauge of a list of items: the count, and the done share by the size weight of each item. A dropped item is in neither. */
export function itemsGauge(items: readonly TrackerItem[]): WorkGauge | null {
  const counted = items.filter((item) => item.status !== "dropped");
  if (counted.length === 0) return null;
  const whole = counted.reduce((sum, item) => sum + weightOf(item), 0);
  const done = counted.filter((item) => item.status === "done");
  return { done: done.length, total: counted.length, unit: "items", share: whole === 0 ? 0 : done.reduce((sum, item) => sum + weightOf(item), 0) / whole };
}

/** This function gives the gauge of an item from its subtasks, or null for an item with no subtask that counts. */
export function subtaskGauge(item: Pick<TrackerItem, "parts">): WorkGauge | null {
  const parts = item.parts.filter((part) => part.state !== "dropped");
  if (parts.length === 0) return null;
  const done = parts.filter((part) => part.state === "done").length;
  return { done, total: parts.length, unit: "subtasks", share: done / parts.length };
}

/** This function gives the points of a list of items. The total is the sum over the items that are not dropped. The done points are the sum over the done items. */
export function pointsSum(items: readonly TrackerItem[]): WorkPoints | null {
  if (items.length === 0) return null;
  let total = 0;
  let done = 0;
  let unpointed = 0;
  for (const item of items) {
    if (item.status === "dropped") continue;
    const points = pointsOf(item);
    if (points === null) {
      if (isOpen(item.status)) unpointed += 1;
      continue;
    }
    total += points;
    if (item.status === "done") done += points;
  }
  return { total, done, share: total === 0 ? 0 : done / total, unpointed };
}

/** This function gives the tree of the work structure. It reads no file. */
export function workTree(input: WorkTreeInput): WorkTree {
  interface Rec { readonly tracker: string; readonly key: string; readonly item: TrackerItem }
  const records = new Map<string, Rec>();
  const states = workStates(input.sources);
  const { merges } = states;
  for (const source of input.sources) {
    for (const raw of source.items) {
      const key = `${source.tracker}/${raw.id}`;
      if (records.has(key)) continue;
      // A done parent with an open child is open here too, so the tree and the backlog give one status.
      const item = merges.closed(source.tracker, raw);
      const status = states.status(key) ?? item.status;
      records.set(key, { tracker: source.tracker, key, item: status === item.status ? item : { ...item, status, shipped: null } });
    }
  }
  const goalTracker = input.goalTracker ?? PRODUCT_GOALS;
  const wanted = input.trackers === undefined ? null : new Set(input.trackers);
  const shown = (rec: Rec): boolean => wanted === null || wanted.has(rec.tracker);

  // The links in the two directions, over each record that the caller can read.
  const out = new Map<string, Record<WorkLinkKind, string[]>>();
  const back = new Map<string, Record<WorkLinkKind, string[]>>();
  const setOf = (map: Map<string, Record<WorkLinkKind, string[]>>, key: string): Record<WorkLinkKind, string[]> => {
    const found = map.get(key);
    if (found !== undefined) return found;
    const made = emptySet();
    map.set(key, made);
    return made;
  };
  const targetKey = (value: string, tracker: string, field: string): string => {
    if (field === "serves") return value;
    if (field === "goal") return value.includes("/") ? value : `${tracker}/${value}`;
    const idea = ideaRefOf(value, tracker);
    if (idea !== null) return `idea:${idea.key}`;
    return workRefOf(value, tracker)?.key ?? value;
  };
  for (const rec of records.values()) {
    for (const link of workLinksOf(rec.item)) {
      const target = targetKey(link.target, rec.tracker, link.field);
      const from = link.part === undefined ? rec.key : `${rec.key}#${link.part}`;
      const list = setOf(out, from)[link.kind];
      if (!list.includes(target)) list.push(target);
      const other = setOf(back, target)[link.kind];
      if (!other.includes(from)) other.push(from);
    }
  }
  const linksOf = (key: string): WorkNodeLinks => {
    const own = out.get(key) ?? emptySet();
    const theirs = back.get(key) ?? emptySet();
    const outSet = emptySet();
    const backSet = emptySet();
    for (const kind of KINDS) {
      // A link `relates` reads the same from each side.
      outSet[kind] = kind === "relates" ? [...new Set([...own[kind], ...theirs[kind].toSorted(byKey)])] : [...own[kind]];
      backSet[kind] = kind === "relates" ? [] : [...theirs[kind]].sort(byKey);
    }
    return { out: outSet, back: backSet };
  };
  const lookup = (key: string): readonly string[] | undefined => {
    const rec = records.get(key);
    return rec === undefined ? undefined : refList(rec.item.extra["replacedBy"]);
  };

  // The epic of each record: a ref of `parent` that names an epic. An epic that joined another epic gives its children to that epic.
  const epicOf = new Map<string, string>();
  for (const rec of records.values()) {
    const parent = parentOf(rec.item);
    if (parent?.kind !== "epic") continue;
    const ref = workRefOf(parent.ref, rec.tracker);
    const epic = ref === null ? undefined : records.get(merges.standing(ref.key));
    if (epic === undefined || levelOf(epic.item) !== "epic" || epic.key === rec.key) continue;
    epicOf.set(rec.key, epic.key);
  }
  // A cycle of epics has no top, so each epic of it loses its link here. Thus the tree keeps each open item below the cycle, and rule W4 reports it.
  const inCycle = [...epicOf.keys()].filter((key) => {
    const seen = new Set<string>();
    let at = epicOf.get(key);
    while (at !== undefined && at !== key && !seen.has(at)) {
      seen.add(at);
      at = epicOf.get(at);
    }
    return at === key;
  });
  for (const key of inCycle) epicOf.delete(key);
  const children = new Map<string, Rec[]>();
  for (const [key, epic] of epicOf) children.set(epic, [...(children.get(epic) ?? []), records.get(key)!]);

  // A record is in the tree when it is shown, or when a record below it is shown. The links have no cycle, so the walk ends.
  const visible = (rec: Rec): boolean => shown(rec) || (children.get(rec.key) ?? []).some(visible);

  const placed = new Set<string>();
  const sorted = (list: readonly Rec[]): Rec[] => [...list].sort((a, b) => (a.item.order ?? Infinity) - (b.item.order ?? Infinity) || byKey(a.key, b.key));
  const subtaskNodes = (rec: Rec): WorkNode[] =>
    rec.item.parts.map((part) => {
      const key = `${rec.key}#${part.id}`;
      const ends = part.replacedBy !== undefined && part.replacedBy.length > 0 ? mergeEnds(part.replacedBy.map((ref) => resolveRef(ref, rec.tracker, lookup))) : undefined;
      return {
        key, level: "subtask", tracker: rec.tracker, id: part.id, title: part.title, status: part.state, gauge: null, points: null, sum: null, layer: null, size: null,
        ...(ends === undefined ? {} : { replacedBy: ends }), children: [],
      };
    });
  const recordNode = (rec: Rec): WorkNode => {
    placed.add(rec.key);
    const epic = levelOf(rec.item) === "epic";
    const nodes = epic ? sorted((children.get(rec.key) ?? []).filter(visible)).map(recordNode) : subtaskNodes(rec);
    // An epic can hold an epic, so its gauge and its points have each item below it.
    const below = epic ? itemsBelow(nodes) : [];
    const replaced = lookup(rec.key) ?? [];
    return {
      key: rec.key,
      level: epic ? "epic" : "item",
      tracker: rec.tracker,
      id: rec.item.id,
      title: rec.item.title,
      status: rec.item.status,
      gauge: epic ? itemsGauge(below) : subtaskGauge(rec.item),
      points: epic ? null : pointsOf(rec.item),
      sum: epic ? pointsSum(below) : null,
      layer: epic ? null : layerOf(rec.item),
      size: epic ? null : rec.item.size,
      links: linksOf(rec.key),
      ...(replaced.length > 0 ? { replacedBy: resolveRef(rec.key, rec.tracker, lookup) } : {}),
      children: nodes,
    };
  };
  // The items below a list of nodes: each item, and each child of each epic.
  const itemsBelow = (nodes: readonly WorkNode[]): TrackerItem[] =>
    nodes.flatMap((node) => {
      if (node.level === "item") return [records.get(node.key)?.item].filter((item): item is TrackerItem => item !== undefined);
      if (node.level === "subtask") return [];
      return itemsBelow(node.children);
    });
  const group = (key: string, level: WorkNodeLevel, tracker: string | null, id: string, title: string, status: PartState | null, nodes: WorkNode[]): WorkNode => {
    const below = itemsBelow(nodes);
    return { key, level, tracker, id, title, status, gauge: itemsGauge(below), points: null, sum: pointsSum(below), layer: null, size: null, children: nodes };
  };

  // The records of each part of a goal and of each goal: the epics and the items with no epic.
  const atPart = new Map<string, Rec[]>();
  const atGoal = new Map<string, Rec[]>();
  for (const rec of records.values()) {
    if (epicOf.has(rec.key)) continue;
    const parent = parentOf(rec.item);
    if (parent?.kind === "part") atPart.set(parent.serves, [...(atPart.get(parent.serves) ?? []), rec]);
    else if (parent?.kind === "goal") {
      const key = parent.goal.includes("/") ? parent.goal : `${rec.tracker}/${parent.goal}`;
      atGoal.set(key, [...(atGoal.get(key) ?? []), rec]);
    }
  }
  const goalKeyOf = (g: WorkGoal): string => (g.tracker === goalTracker ? g.goal.id : `${g.tracker}/${g.goal.id}`);
  const chosen = input.goal === undefined ? null : input.goal.trim();
  const goals = input.goals
    .filter((g) => chosen === null || goalKeyOf(g) === chosen || `${g.tracker}/${g.goal.id}` === chosen)
    // A goal of a tracker that is not the tracker of the product goals is in the tree when a record names it.
    .filter((g) => g.tracker === goalTracker || atGoal.has(`${g.tracker}/${g.goal.id}`))
    .sort((a, b) => (a.goal.order ?? Infinity) - (b.goal.order ?? Infinity) || goalKeyOf(a).localeCompare(goalKeyOf(b), "en", { numeric: true }));
  const goalNodes: { readonly product: string; readonly node: WorkNode }[] = [];
  for (const g of goals) {
    const key = goalKeyOf(g);
    const parts = g.goal.parts
      .map((part) => {
        const recs = g.tracker === goalTracker ? sorted((atPart.get(`${g.goal.id}#${part.id}`) ?? []).filter(visible)) : [];
        return group(`${key}#${part.id}`, "part", g.tracker, part.id, part.title, part.state, recs.map(recordNode));
      })
      .filter((node) => wanted === null || node.children.length > 0);
    const direct = sorted((atGoal.get(`${g.tracker}/${g.goal.id}`) ?? []).filter(visible)).map(recordNode);
    if (wanted !== null && parts.length === 0 && direct.length === 0) continue;
    goalNodes.push({ product: g.goal.product || g.tracker, node: group(key, "goal", g.tracker, g.goal.id, g.goal.title, null, [...parts, ...direct]) });
  }
  const products = [...new Set(goalNodes.map((entry) => entry.product))];
  const roots: WorkNode[] = products.map((product) =>
    group(`product:${product}`, "product", null, product, product, null, goalNodes.filter((entry) => entry.product === product).map((entry) => entry.node)),
  );

  let noParent = 0;
  let closedNoParent = 0;
  if (chosen === null) {
    const lost = sorted([...records.values()].filter((rec) => !epicOf.has(rec.key) && !placed.has(rec.key) && visible(rec)));
    const openChild = (rec: Rec): boolean => (children.get(rec.key) ?? []).some((child) => (shown(child) && isOpen(child.item.status)) || openChild(child));
    const inGroup = lost.filter((rec) => input.closed === true || isOpen(rec.item.status) || openChild(rec));
    noParent = lost.filter((rec) => isOpen(rec.item.status)).length;
    closedNoParent = lost.length - noParent;
    if (inGroup.length > 0) roots.push(group("no-parent", "none", null, "", "No parent", null, inGroup.map(recordNode)));
  }
  const shownRecords = [...records.values()].filter(shown);
  return {
    roots,
    counts: {
      goals: goalNodes.length,
      epics: shownRecords.filter((rec) => levelOf(rec.item) === "epic").length,
      items: shownRecords.filter((rec) => levelOf(rec.item) === "item").length,
      noParent,
      closedNoParent,
    },
  };
}

/** This function joins the ends of more than one chain of `replacedBy`. */
function mergeEnds(list: readonly RefEnds[]): RefEnds {
  return {
    ends: [...new Set(list.flatMap((entry) => entry.ends))],
    missing: [...new Set(list.flatMap((entry) => entry.missing))],
    cycle: list.some((entry) => entry.cycle),
  };
}
