/** The gauge of the parts of an item, and the rule of a done item. This module reads no file. */
import { isRecord } from "@mark1russell7/optional/read";
import { partsOf, pick, type ItemPart } from "./item.ts";
import { STATUS_WORDS, statusOfWord, type StatusWords } from "./status.ts";
import { text } from "./text.ts";

/** The name of the group of the parts that name no group, when another part names one. */
export const OTHER_GROUP = "Other";

/**
 * The gauge of the parts of an item: how far it is.
 * - The shares go from 0 to 1. They use the weights when each part has one and the sum is more than 0. Else they count the parts.
 * - `active` is the work in progress. The percent done does not count it.
 * - A dropped part is not in the gauge: `total` counts the parts that are not dropped.
 * - `groups` has one gauge for each group that the parts name, in the order of the first part of each group. It is empty when no part names a group.
 */
export interface PartsGauge extends GroupGauge {
  readonly groups: readonly PartsGroupGauge[];
}

/** The gauge of one group of parts: the same facts as the gauge of the item, over the parts of the group only. Its 100 % is the weight of the group. */
export interface PartsGroupGauge extends GroupGauge {
  /** The name of the group, for example `Code`. */
  readonly name: string;
}

/** The facts of a gauge over one set of parts. */
export interface GroupGauge {
  readonly total: number;
  readonly done: number;
  readonly active: number;
  readonly left: number;
  readonly doneShare: number;
  readonly activeShare: number;
  /** True when the shares use the weights. */
  readonly byWeight: boolean;
  /** The sum of the weights, or 0 when the shares count the parts. */
  readonly weight: number;
  /** The unit of the weights, for example `bytes of code`. It is empty when the shares count the parts. */
  readonly unit: string;
}

/** This function gives the gauge of one set of parts that are not dropped. */
function gaugeOfSet(parts: readonly Pick<ItemPart, "state" | "weight">[], unit: string): GroupGauge {
  const count = (state: ItemPart["state"]): number => parts.filter((part) => part.state === state).length;
  const weight = parts.reduce((sum, part) => sum + (part.weight ?? 0), 0);
  const byWeight = parts.every((part) => part.weight !== null) && weight > 0;
  const share = (state: ItemPart["state"]): number =>
    byWeight ? parts.filter((part) => part.state === state).reduce((sum, part) => sum + (part.weight ?? 0), 0) / weight : count(state) / parts.length;
  return {
    total: parts.length,
    done: count("done"),
    active: count("active"),
    left: count("left"),
    doneShare: share("done"),
    activeShare: share("active"),
    byWeight,
    weight: byWeight ? weight : 0,
    unit: byWeight ? unit : "",
  };
}

/** This function gives the gauge of the parts of an item, or null when the item has no parts. */
export function partsGauge(all: readonly Pick<ItemPart, "state" | "weight" | "group">[], unit = ""): PartsGauge | null {
  const parts = all.filter((part) => part.state !== "dropped");
  if (parts.length === 0) return null;
  const names = new Map<string, Pick<ItemPart, "state" | "weight">[]>();
  if (parts.some((part) => part.group)) {
    for (const part of parts) {
      const name = part.group || OTHER_GROUP;
      const list = names.get(name);
      if (list) list.push(part);
      else names.set(name, [part]);
    }
  }
  const groups = [...names].map(([name, list]) => ({ name, ...gaugeOfSet(list, unit) }));
  return { ...gaugeOfSet(parts, unit), groups };
}

/**
 * This function gives the problem of an item that is done while a part is not done, or null for a good item.
 *
 * - The input is the raw item document. Each word of done counts, for the status (`statusOfWord`) and for each part (`partStateOf`).
 * - An item with no parts, or with a status that is not done, has no problem.
 * - The share in the text comes from `partsGauge`: the weights when each part has one, else a count of the parts.
 */
export function donePartsProblem(data: unknown, words: StatusWords = STATUS_WORDS): string | null {
  if (!isRecord(data) || statusOfWord(pick(data, "status").value, words) !== "done") return null;
  const parts = partsOf(data["parts"], words);
  const gauge = partsGauge(parts, text(data["partsUnit"]));
  if (gauge === null || gauge.done === gauge.total) return null;
  const percent = `${Math.round(gauge.doneShare * 1000) / 10} %`;
  const share = !gauge.byWeight ? `${percent} of the parts are done` : gauge.unit ? `${percent} of the ${gauge.unit} are done` : `${percent} of the weight is done`;
  return (
    `The item has the status done, but ${gauge.total - gauge.done} of its ${gauge.total} parts are not done (${share}). ` +
    "An item with parts is done only when each part is done: set the status to active, or finish the parts."
  );
}
