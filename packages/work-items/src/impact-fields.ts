/** The fields of an item that tell its value, its hours and the other work that it makes faster. This module reads no file. */
import { isRecord } from "@mark1russell7/optional/read";
import { workRefOf } from "./refs.ts";
import { text } from "./text.ts";

/** The resources that a speedup can name. A queue is `queue:<id>`. */
export const SPEEDUP_RESOURCES: readonly string[] = ["tokens", "ci-minutes", "worker-hours", "memory"];

/** The form of the target of a speedup that names a queue. */
const SPEEDUP_QUEUE = /^queue:[\w.-]+$/;

/** This function tells if a value is a number that is finite and 0 or more. */
const amountOk = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The resources that an edge of `speeds` can name: the resources of a speedup, and the minutes of a person. A store can give a list of its own. */
export const IMPACT_RESOURCES: readonly string[] = [...SPEEDUP_RESOURCES, "person-minutes"];

/** The target of an edge of `speeds`: the thing that the item makes faster. */
export type ImpactTarget =
  | { readonly kind: "item" | "area"; readonly tracker: string; readonly id: string }
  | { readonly kind: "queue" | "resource"; readonly id: string };

/** The words of the forms of an impact target. The errors show them. */
export const IMPACT_TARGET_SHAPES: string = `<tracker>/<id>, area:<tracker>/<area>, queue:<id> or a resource (${IMPACT_RESOURCES.join(", ")})`;

/** The most that the factor of an edge can be. A larger factor is a typing error, or a gain with no reading. */
export const IMPACT_FACTOR_MAX = 10;

/**
 * The form of a target that names an area of a tracker. One area name is in many trackers, so the target names the tracker.
 * The name of an area can hold a space, for example `server stack`.
 */
const IMPACT_AREA = /^area:([A-Za-z0-9][\w.-]*)\/([^\s/](?:[^/]*[^\s/])?)$/;

/** This function reads the field `to` of an edge of `speeds`. An item ref and an area name their tracker. A value with no known form gives null. */
export function impactTargetOf(value: unknown, resources: readonly string[] = IMPACT_RESOURCES): ImpactTarget | null {
  const to = text(value);
  if (resources.includes(to)) return { kind: "resource", id: to };
  if (SPEEDUP_QUEUE.test(to)) return { kind: "queue", id: to.slice("queue:".length) };
  const area = IMPACT_AREA.exec(to);
  if (area?.[1] !== undefined && area[2] !== undefined) return { kind: "area", tracker: area[1], id: area[2] };
  const ref = workRefOf(to, "");
  return ref?.named ? { kind: "item", tracker: ref.tracker, id: ref.id } : null;
}

/** The fields of an item that its worth reads. A field that is missing or has a problem is null. */
export interface ImpactFields {
  readonly value: number | null;
  readonly valueOnce: number | null;
  readonly estimateHours: number | null;
  /** One edge for each target, with a factor above 0 and not above `IMPACT_FACTOR_MAX`. The key of a target is a ref, `area:<tracker>/<area>`, `queue:<id>` or a resource. */
  readonly speeds: readonly { readonly to: string; readonly factor: number }[];
}

/**
 * This function reads the fields of the worth of an item. An edge with a problem has no effect.
 * The `factor` of the older field `speedup` is an edge too, when `speeds` does not name its target. Its `amount` is not an edge.
 */
export function impactFieldsOf(data: Readonly<Record<string, unknown>>, resources: readonly string[] = IMPACT_RESOURCES): ImpactFields {
  const amount = (value: unknown): number | null => (amountOk(value) ? value : null);
  const hours = amount(data["estimateHours"]);
  const speedup = data["speedup"];
  const speeds = new Map<string, number>();
  for (const edge of [...(Array.isArray(data["speeds"]) ? data["speeds"] : []), ...(isRecord(speedup) ? [{ to: speedup["target"], factor: speedup["factor"] }] : [])]) {
    const target = isRecord(edge) ? impactTargetOf(edge["to"], resources) : null;
    if (target === null || !isRecord(edge) || !amountOk(edge["factor"]) || edge["factor"] === 0 || edge["factor"] > IMPACT_FACTOR_MAX) continue;
    const to = target.kind === "item" ? `${target.tracker}/${target.id}` : target.kind === "area" ? `area:${target.tracker}/${target.id}` : target.kind === "resource" ? target.id : `queue:${target.id}`;
    if (!speeds.has(to)) speeds.set(to, edge["factor"]);
  }
  return { value: amount(data["value"]), valueOnce: amount(data["valueOnce"]), estimateHours: hours === 0 ? null : hours, speeds: [...speeds].map(([to, factor]) => ({ to, factor })) };
}

/**
 * This function gives the problems of the field `speeds` of a raw item document (rule I1). Such an edge has no effect, so the check reports it.
 * `resources` has the names of the resources of the store.
 */
export function impactProblems(data: unknown, resources: readonly string[] = IMPACT_RESOURCES): string[] {
  const speeds = isRecord(data) ? data["speeds"] : undefined;
  if (speeds === undefined) return [];
  if (!Array.isArray(speeds)) return ["The field speeds is not a list."];
  return speeds.flatMap((edge: unknown, index) => {
    if (!isRecord(edge)) return [`The entry ${index + 1} of speeds is not an object with \`to\` and \`factor\`.`];
    const { to, factor } = edge;
    return [
      ...(impactTargetOf(to, resources) === null ? [`The target ${JSON.stringify(to)} of speeds has no known form. Use <tracker>/<id>, area:<tracker>/<area>, queue:<id> or a resource (${resources.join(", ")}).`] : []),
      ...(!amountOk(factor) || factor === 0 || factor > IMPACT_FACTOR_MAX ? [`The factor ${JSON.stringify(factor)} of speeds is not a number above 0 and up to ${IMPACT_FACTOR_MAX}.`] : []),
    ];
  });
}
