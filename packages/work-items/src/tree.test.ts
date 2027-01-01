/** The tests of the tree of the work: its order, its gauges, its points, its links and its filters. */
import { describe, expect, it } from "vitest";
import { readItem, type TrackerItem } from "./item.ts";
import type { WorkSource } from "./rules.ts";
import { copies, sampleRecords } from "./testing/sample.ts";
import { itemsGauge, pointsSum, subtaskGauge, workTree, type WorkNode } from "./tree.ts";

/** An open item of a test. */
const rec = (id: string, data: Record<string, unknown> = {}): TrackerItem => readItem({ id, data: { title: `Item ${id}`, status: "active", size: "S", serves: ["g#p"], ...data } });

/** An open epic of a test. */
const epic = (id: string, data: Record<string, unknown> = {}): TrackerItem => rec(id, { level: "epic", ...data });

/** This function finds the node of a key in a tree. */
const find = (nodes: readonly WorkNode[], key: string): WorkNode | undefined => {
  for (const node of nodes) {
    if (node.key === key) return node;
    const below = find(node.children, key);
    if (below !== undefined) return below;
  }
  return undefined;
};

/** The keys of a tree with their depth, in the order of the page. */
const outline = (nodes: readonly WorkNode[], depth = 0): string[] => nodes.flatMap((node) => [`${"  ".repeat(depth)}${node.key}`, ...outline(node.children, depth + 1)]);

describe("the tree of the work",  () => {
  it("gives the goals by product, the parts, the epics with their children across the trackers, the items and the subtasks, then the open records with no parent", async () => {
    const tree = workTree(await sampleRecords());
    expect(outline(tree.roots)).toEqual([
      "product:planner",
      "  g1",
      "    g1#p1",
      "      t1/E1",
      "        t1/A",
      "          t1/A#s1",
      "          t1/A#s2",
      "        t1/X",
      "        t2/C",
      "    g1#p2",
      "      t1/D",
      "      t1/G",
      "no-parent",
      "  t1/H",
    ]);
    expect(tree.counts).toEqual({ goals: 1, epics: 1, items: 8, noParent: 1, closedNoParent: 2 });
  });

  it("gives the gauge and the points of an epic over its children that are not dropped, and the gauge of an item over its subtasks", async () => {
    const tree = workTree(await sampleRecords());
    const e1 = find(tree.roots, "t1/E1");
    // A (M, weight 2) is done and C (S, weight 1) is open. The dropped X is in neither amount.
    expect(e1?.gauge).toEqual({ done: 1, total: 2, unit: "items", share: 2 / 3 });
    expect(e1?.sum).toEqual({ total: 8, done: 3, share: 3 / 8, unpointed: 0 });
    expect(e1?.points).toBeNull();
    expect(find(tree.roots, "t1/A")?.gauge).toEqual({ done: 1, total: 1, unit: "subtasks", share: 1 });
    // The goal adds the points of each item below it: A, C and G. D has no points, and X is dropped.
    expect(find(tree.roots, "g1")?.sum).toEqual({ total: 10, done: 3, share: 0.3, unpointed: 0 });
    expect(find(tree.roots, "no-parent")?.sum).toEqual({ total: 0, done: 0, share: 0, unpointed: 1 });
  });

  it("gives the links in the two directions and the end of each chain of replacedBy", async () => {
    const tree = workTree(await sampleRecords());
    const e1 = find(tree.roots, "t1/E1");
    expect(e1?.links?.back.partOf).toEqual(["t1/A", "t1/X", "t2/C"]);
    expect(find(tree.roots, "t2/C")?.links?.out.partOf).toEqual(["t1/E1"]);
    // A link relates reads the same from each side.
    expect(find(tree.roots, "t2/C")?.links?.out.relates).toEqual(["t1/G"]);
    expect(find(tree.roots, "t1/G")?.links?.out.relates).toEqual(["t2/C"]);
    expect(find(tree.roots, "t1/G")?.links?.back.replacedBy).toEqual(["t1/A#s2", "t2/F"]);
    // D is replaced by F, and F by G: the end of the chain is G.
    expect(find(tree.roots, "t1/D")?.replacedBy).toEqual({ ends: ["t1/G"], missing: [], cycle: false });
    expect(find(tree.roots, "t1/A#s2")?.replacedBy).toEqual({ ends: ["t1/G"], missing: [], cycle: false });
    expect(find(tree.roots, "t1/G")?.replacedBy).toBeUndefined();
  });

  it("gives only the records of the named trackers, with the goals, parts and epics above them", async () => {
    const tree = workTree({ ...(await sampleRecords()), trackers: ["t2"] });
    expect(outline(tree.roots)).toEqual(["product:planner", "  g1", "    g1#p1", "      t1/E1", "        t2/C"]);
    expect(find(tree.roots, "t1/E1")?.sum).toEqual({ total: 5, done: 0, share: 0, unpointed: 0 });
    expect(tree.counts).toEqual({ goals: 1, epics: 0, items: 2, noParent: 0, closedNoParent: 1 });
  });

  it("gives one goal with no group of records with no parent", async () => {
    const tree = workTree({ ...(await sampleRecords()), goal: "g1" });
    expect(tree.roots.map((node) => node.key)).toEqual(["product:planner"]);
    expect(find(tree.roots, "no-parent")).toBeUndefined();
    expect(workTree({ ...(await sampleRecords()), goal: "nope" }).roots).toEqual([]);
  });

  it("keeps an open child of a closed epic with no parent, under its epic in the group No parent", async () => {
    // The check of all the trackers gives the error W6 for this state, but the read must not lose the open item.
    // A done epic with an open child is open, as in the backlog. A dropped epic stays closed.
    for (const [status, noParent] of [["done", 1], ["dropped", 0]] as const) {
      const sources: WorkSource[] = [{ tracker: "t1", items: [epic("E", { status, serves: [] }), rec("A", { parent: "E" }), epic("F", { status: "done", serves: [] }), rec("B", { parent: "F", status: "done" })] }];
      const tree = workTree({ sources, goals: [] });
      expect(outline(tree.roots)).toEqual(["no-parent", "  t1/E", "    t1/A"]);
      expect(tree.counts).toEqual({ goals: 0, epics: 2, items: 2, noParent, closedNoParent: 2 - noParent });
    }
  });

  it("keeps a child of a named tracker when its epic has no parent and is of another tracker", async () => {
    const sources: WorkSource[] = [{ tracker: "t1", items: [epic("E", { serves: [] })] }, { tracker: "t2", items: [rec("A", { parent: "t1/E" })] }];
    expect(outline(workTree({ sources, goals: [], trackers: ["t2"] }).roots)).toEqual(["no-parent", "  t1/E", "    t2/A"]);
  });

  it("puts an epic under its epic, and the gauge and the points of the outer epic have each item below it", async () => {
    const sources: WorkSource[] = [{ tracker: "t1", items: [
      epic("E"), epic("F", { parent: "E", serves: [], status: "done" }), rec("A", { parent: "E", points: 3 }), rec("B", { parent: "F", points: 5, status: "done" }), rec("C", { parent: "F", points: 2 }),
    ] }, { tracker: "t2", items: [rec("D", { parent: "t1/F", points: 1 })] }];
    const tree = workTree({ sources, goals: [] });
    // No goal is in the store, so the group has the epic. The part of a goal that it serves is not there.
    expect(outline(tree.roots)).toEqual(["no-parent", "  t1/E", "    t1/A", "    t1/F", "      t1/B", "      t1/C", "      t2/D"]);
    expect(find(tree.roots, "t1/E")?.sum).toEqual({ total: 11, done: 5, share: 5 / 11, unpointed: 0 });
    expect(find(tree.roots, "t1/E")?.gauge).toMatchObject({ done: 1, total: 4 });
    expect(find(tree.roots, "t1/F")?.sum).toMatchObject({ total: 8, done: 5 });
    // The reader of one tracker gets the two epics above its item.
    expect(outline(workTree({ sources, goals: [], trackers: ["t2"] }).roots)).toEqual(["no-parent", "  t1/E", "    t1/F", "      t2/D"]);
  });

  it("keeps the items below a cycle of epics", async () => {
    const sources: WorkSource[] = [{ tracker: "t1", items: [epic("E", { parent: "F" }), epic("F", { parent: "E" }), epic("G", { parent: "E" }), rec("A", { parent: "F" }), rec("B", { parent: "G" })] }];
    expect(outline(workTree({ sources, goals: [] }).roots)).toEqual(["no-parent", "  t1/E", "    t1/G", "      t1/B", "  t1/F", "    t1/A"]);
  });

  it("gives each closed record with no place too, when the caller asks for the closed records", async () => {
    const tree = workTree({ ...(await sampleRecords()), closed: true });
    expect(outline(tree.roots).slice(-4)).toEqual(["no-parent", "  t1/H", "  t1/I", "  t2/F"]);
    expect(tree.counts).toEqual(workTree(await sampleRecords()).counts);
  });

  it("gives the gauges of plain lists", async () => {
    expect(itemsGauge([])).toBeNull();
    expect(subtaskGauge({ parts: [] })).toBeNull();
    expect(pointsSum([])).toBeNull();
  });

  it("gives each copy of a larger backlog its own tree, with no link between two copies", async () => {
    const one = workTree(await sampleRecords());
    const three = workTree(await sampleRecords(copies(3)));
    expect(three.counts).toEqual(Object.fromEntries(Object.entries(one.counts).map(([name, count]) => [name, count * 3])));
    expect(find(three.roots, "g1x2")?.sum).toEqual(find(one.roots, "g1")?.sum);
    expect(find(three.roots, "t1x1/D")?.replacedBy?.ends).toEqual(["t1x1/G"]);
  });
});
