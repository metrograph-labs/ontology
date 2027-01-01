/**
 * The graph of the impact of the open items, from the records of a store. This module reads no file.
 *
 * - An epic is a group, because its tasks carry its work. An area, a queue and a resource are groups too.
 * - Only a link of an open item is in the graph, with the reason from its document.
 *   A link to a record that the caller does not give, or to a closed record, is not in the graph.
 */
import { isRecord } from "@mark1russell7/optional/read";
import { IMPACT_RESOURCES, impactFieldsOf } from "./impact-fields.ts";
import type { ImpactEdge, ImpactGraph, ImpactGroup } from "./impact-model.ts";
import { DEFAULT_SIZE, isOpen, type Size } from "./item.ts";
import { levelOf, mergesOf, parentRefOf, type WorkLevel } from "./refs.ts";
import type { WorkSource } from "./rules.ts";
import type { Status } from "./status.ts";

/** One link of a record to other work: the target, the factor and the reason. */
export interface ImpactSpeed {
  readonly to: string;
  readonly factor: number;
  readonly why: string;
}

/** The facts of a record that the graph reads. */
export interface ImpactRecord {
  /** The ref `<tracker>/<id>`. */
  readonly ref: string;
  readonly tracker: string;
  readonly title: string;
  readonly status: Status;
  readonly level: WorkLevel;
  /** The ref of its epic, or null. */
  readonly parent: string | null;
  readonly area: string;
  readonly size: Size | null;
  /** The estimate of the hours, or null. */
  readonly estimateHours: number | null;
  readonly speeds: readonly ImpactSpeed[];
}

/**
 * The part of the hours of an item that each resource sets. All the work of an item is worker time that tokens make.
 * Shortcut: the other parts are first values with no measurement. A store with run records gives its own parts.
 */
export const RESOURCE_SHARES: Readonly<Record<string, number>> = { "worker-hours": 1, tokens: 1, "ci-minutes": 0.2, memory: 0.2, "person-minutes": 0.2 };

/** The hours of an item with no estimate, by its size. The values are the median hours of the closed items of one backlog. */
export const SIZE_HOURS: Readonly<Record<Size, number>> = { XS: 0.9, S: 0.9, M: 1.8, L: 4.3, XL: 8.6 };

/** The input of the graph. */
export interface ImpactGraphInput {
  readonly records: readonly ImpactRecord[];
  /** The id of the queue of a record, or null. With no function, the graph has no queue. */
  readonly queueOf?: (record: ImpactRecord) => string | null;
  /** The resources, with the part of the hours that each one sets. The default is `RESOURCE_SHARES`. */
  readonly resourceShares?: Readonly<Record<string, number>>;
  /** The hours of an item with no estimate, by its size. The default is `SIZE_HOURS`. */
  readonly sizeHours?: Readonly<Record<Size, number>>;
}

/** This function gives the reasons of the links of a record by their targets. Two links with one target give the first reason. A reason that is not a text gives no reason. */
function reasonsOf(extra: Readonly<Record<string, unknown>>, resources: readonly string[]): ReadonlyMap<string, string> {
  const speeds = Array.isArray(extra["speeds"]) ? extra["speeds"] : [];
  const reasons = new Map<string, string>();
  for (const edge of speeds) {
    if (!isRecord(edge) || typeof edge["why"] !== "string") continue;
    const to = impactFieldsOf({ speeds: [edge] }, resources).speeds[0]?.to;
    if (to !== undefined && !reasons.has(to)) reasons.set(to, edge["why"]);
  }
  return reasons;
}

/** This function gives the records of the graph from the items of each tracker. `resources` has the names of the resources of the store. A parent or a target that joined another epic is the epic that stands. */
export function impactRecords(sources: readonly WorkSource[], resources: readonly string[] = IMPACT_RESOURCES): ImpactRecord[] {
  const merges = mergesOf(sources);
  return sources.flatMap(({ tracker, items }) =>
    items.map((item): ImpactRecord => {
      const parent = parentRefOf(item.extra, tracker);
      const { estimateHours, speeds } = impactFieldsOf(item.extra, resources);
      const reasons = reasonsOf(item.extra, resources);
      // Two targets can lead to one epic. The link with the higher factor stays.
      const links = new Map<string, ImpactRecord["speeds"][number]>();
      for (const edge of speeds) {
        const to = merges.standing(edge.to);
        if ((links.get(to)?.factor ?? 0) < edge.factor) links.set(to, { ...edge, to, why: reasons.get(edge.to) ?? "" });
      }
      return {
        ref: `${tracker}/${item.id}`, tracker, title: item.title, status: item.status, level: levelOf(item),
        parent: parent === null ? null : merges.standing(parent.key), area: item.area, size: item.size, estimateHours,
        speeds: [...links.values()],
      };
    }),
  );
}

/** This function gives the reader of the epics above a record: its own epic first, then the epic of that epic. A cycle of parents ends at the first repeat. */
export function epicsAbove(records: readonly ImpactRecord[]): (ref: string) => string[] {
  const parents = new Map(records.map((record) => [record.ref, record.parent]));
  const epics = new Set(records.filter((record) => record.level === "epic").map((record) => record.ref));
  return (ref) => {
    const above: string[] = [];
    for (let at = parents.get(ref) ?? null; at !== null && epics.has(at) && at !== ref && !above.includes(at); at = parents.get(at) ?? null) above.push(at);
    return above;
  };
}

/** This function gives the graph of the impact of some records. */
export function buildImpactGraph(input: ImpactGraphInput): ImpactGraph {
  const shares = new Map(Object.entries(input.resourceShares ?? RESOURCE_SHARES));
  const sizeHours = input.sizeHours ?? SIZE_HOURS;
  const open = input.records.filter((record) => isOpen(record.status) && record.level !== "epic");
  const refs = new Set(open.map((record) => record.ref));
  const epics = new Map(input.records.filter((record) => record.level === "epic").map((record) => [record.ref, record.title]));
  const links = open.flatMap((record) => record.speeds.map((edge): ImpactEdge => ({ from: record.ref, ...edge })));
  const named = new Set(links.map((link) => link.to));

  const above = epicsAbove(input.records);
  const members = new Map<string, string[]>();
  for (const record of open) {
    const queue = input.queueOf?.(record) ?? null;
    for (const id of [...above(record.ref), record.area ? `area:${record.tracker}/${record.area}` : null, queue === null ? null : `queue:${queue}`]) {
      if (id !== null && named.has(id) && !shares.has(id)) members.set(id, [...(members.get(id) ?? []), record.ref]);
    }
  }
  const byText = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => (a < b ? -1 : 1);
  const groups = new Map<string, ImpactGroup>([...members].sort(byText).map(([id, list]) => [id, { share: 1, members: list }]));
  for (const [id, share] of shares) if (named.has(id)) groups.set(id, { share, members: null });
  const used = new Set(open.map((record) => record.parent));
  return {
    items: open.map((record) => ({
      ref: record.ref, title: record.title, hours: record.estimateHours ?? sizeHours[record.size ?? DEFAULT_SIZE], assumed: record.estimateHours === null,
      epic: record.parent !== null && epics.has(record.parent) ? record.parent : null,
    })),
    edges: links.filter((link) => refs.has(link.to) || groups.has(link.to)),
    groups: Object.fromEntries(groups),
    epics: Object.fromEntries([...epics].filter(([ref]) => used.has(ref)).sort(byText)),
  };
}
