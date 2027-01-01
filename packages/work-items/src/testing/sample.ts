/**
 * The sample backlog of the tests: two trackers, a parent across the trackers, a chain of `replacedBy` and one impact link.
 * The goal of the sample has two parts.
 * `copies` gives the same backlog many times, with no link between two copies.
 */
import type { RawDoc } from "../item.ts";
import { readRecords, memoryStore, type StoreRecords, type TrackerDocs } from "../store.ts";

/** The day of today of the sample. */
export const SAMPLE_TODAY = "2026-12-18";

const doc = (id: string, data: Record<string, unknown>): RawDoc => ({ id, data });

/** The documents of the sample, by their tracker. The tracker `products` has the goal and no item. */
export const SAMPLE: Readonly<Record<string, TrackerDocs>> = {
  products: {
    items: [],
    goals: [doc("g1", {
      title: "A person plans a week", product: "planner", order: 1,
      parts: [{ id: "p1", title: "The plan", state: "active" }, { id: "p2", title: "The share", state: "left" }],
    })],
  },
  t1: {
    items: [
      doc("E1", { title: "The plan epic", status: "active", level: "epic", serves: ["g1#p1"], acceptance: "A plan ships." }),
      doc("A", {
        title: "The data", status: "done", size: "M", points: 3, parent: "E1", layer: "data", created: "2026-12-01", shipped: "2026-12-10",
        parts: [{ id: "s1", title: "One", state: "done" }, { id: "s2", title: "Two", state: "dropped", replacedBy: ["G"] }],
      }),
      doc("X", { title: "The old view", status: "dropped", size: "L", points: 8, parent: "E1", created: "2026-12-01", updated: "2026-12-02" }),
      doc("D", { title: "The old share", status: "dropped", serves: ["g1#p2"], replacedBy: ["t2/F"], created: "2026-12-01", updated: "2026-12-02" }),
      doc("G", {
        title: "The share", status: "active", size: "S", points: 2, serves: ["g1#p2"], layer: "slice", relates: ["t2/C"], created: "2026-12-05", estimateHours: 2,
        speeds: [{ to: "t2/C", factor: 2, why: "The share gives the view its data." }],
      }),
      doc("H", { title: "A lost item", status: "later", size: "S", created: "2026-12-12" }),
      doc("I", { title: "A closed lost item", status: "done", size: "S", created: "2026-12-05", shipped: "2026-12-14" }),
    ],
  },
  t2: {
    items: [
      doc("C", { title: "The view", status: "active", size: "S", points: 5, parent: "t1/E1", layer: "ui", created: "2026-12-06", estimateHours: 4 }),
      doc("F", { title: "The middle share", status: "dropped", replacedBy: ["t1/G"], created: "2026-12-01", updated: "2026-12-02" }),
    ],
  },
};

/** The names that a copy renames: the two trackers and the goal. A name ends at a slash, a number sign or a quote. */
const RENAMED = /\b(t1|t2|g1)(?=[/#"])/g;

/** This function gives the sample `count` times. The copy `k` adds the suffix `x<k>` to each tracker and to the goal. */
export function copies(count: number): Readonly<Record<string, TrackerDocs>> {
  const out: Record<string, TrackerDocs> = { products: { items: [], goals: [] } };
  const goals: RawDoc[] = [];
  for (let copy = 0; copy < count; copy++) {
    const made = JSON.parse(JSON.stringify(SAMPLE).replace(RENAMED, (id) => `${id}x${copy}`)) as Record<string, TrackerDocs>;
    for (const [tracker, docs] of Object.entries(made)) {
      if (tracker === "products") goals.push(...(docs.goals ?? []));
      else out[tracker] = docs;
    }
  }
  out["products"] = { items: [], goals };
  return out;
}

/** This function gives the records of the sample, as the procedures read them. */
export const sampleRecords = (docs: Readonly<Record<string, TrackerDocs>> = SAMPLE): Promise<StoreRecords> => readRecords(memoryStore(docs));
