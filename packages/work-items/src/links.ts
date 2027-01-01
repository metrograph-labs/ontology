/** The check of the links that lead to nothing: to a goal, to a part of a goal, and to a target of `speeds`. This module reads no file. */
import { impactFieldsOf } from "./impact-fields.ts";
import { isOpen } from "./item.ts";
import { mergesOf, workRefOf } from "./refs.ts";
import type { WorkIssue, WorkSource } from "./rules.ts";
import type { WorkGoal } from "./tree.ts";

/**
 * This function gives the links of the open items that lead to nothing. Such a link has no effect in a view, so the check warns.
 *
 * - W16: `serves` names no part of a product goal, or `goal` names no goal.
 * - I2: an entry of `speeds` names an item that does not exist, or an area with no item.
 */
export function lostLinks(
  records: { readonly sources: readonly WorkSource[]; readonly goals: readonly WorkGoal[]; readonly unreadable: readonly { readonly tracker: string; readonly doc: string }[] },
  options: { readonly goalTracker: string; readonly resources: readonly string[] },
): WorkIssue[] {
  const keys = new Set(records.unreadable.map(({ tracker, doc }) => `${tracker}/${doc}`));
  // A store that cannot read a folder gives the name of the collection with no id. A tracker that the store does not give has an empty name.
  const unread = (tracker: string, collection: string, id: string): boolean => [`/${collection}/${id}`, `/${collection}`, "/"].some((end) => keys.has(tracker + end));
  // An item that the store cannot read can be the only item of an area.
  const partly = new Set(records.unreadable.filter(({ doc }) => doc === "" || doc === "items" || doc.startsWith("items/")).map(({ tracker }) => tracker));
  const goals = new Set(records.goals.map(({ tracker, goal }) => `${tracker}/${goal.id}`));
  const parts = new Set(records.goals.filter(({ tracker }) => tracker === options.goalTracker).flatMap(({ goal }) => goal.parts.map((part) => `${goal.id}#${part.id}`)));
  const targets = new Set(records.sources.flatMap(({ tracker, items }) => items.flatMap((item) => [`${tracker}/${item.id}`, `area:${tracker}/${item.area}`])));
  const out: WorkIssue[] = [];
  const merges = mergesOf(records.sources);
  for (const { tracker, items } of records.sources) {
    for (const item of items) {
      if (!isOpen(merges.closed(tracker, item).status)) continue;
      const warn = (field: string, rule: string, message: string): void => { out.push({ level: "warning", tracker, doc: `items/${item.id}`, field, message, rule }); };
      for (const entry of item.serves) {
        if (!parts.has(entry) && !unread(options.goalTracker, "goals", entry.split("#")[0]!)) warn("serves", "W16", `The entry ${entry} of serves names no part of a goal.`);
      }
      const goal = item.goal ? workRefOf(item.goal, tracker) : null;
      if (item.goal && (goal === null || (!goals.has(goal.key) && !unread(goal.tracker, "goals", goal.id)))) warn("goal", "W16", `The goal ${item.goal} names no goal.`);
      for (const { to } of impactFieldsOf(item.extra, options.resources).speeds) {
        const ref = workRefOf(to, "");
        const isItem = ref !== null && ref.named && !unread(ref.tracker, "items", ref.id);
        const isArea = to.startsWith("area:") && !partly.has(to.slice("area:".length).split("/")[0]!);
        if ((isItem || isArea) && !targets.has(to)) warn("speeds", "I2", `The target ${to} of speeds names nothing in the store, so it saves no hours.`);
      }
    }
  }
  return out;
}
