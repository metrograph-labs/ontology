/** The tests of the backlog of one tracker: the readiness, the score, the areas, the progress, the parents and the longest chain. */
import { seedOf, seedsFrom } from "@mark1russell7/rigor-generators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { addDays, buildBacklog, underParents, type BacklogInput } from "./backlog.ts";
import { score } from "./item.ts";

const TODAY = "2026-11-07";
const doc = (id: string, data: Record<string, unknown>) => ({ id, data: { id, title: `Item ${id}`, summary: `About ${id}.`, ...data } });

const input = (): BacklogInput => ({
  today: TODAY,
  docs: [
    doc("A", { status: "done", area: "core", size: "S", created: "2026-11-01", shipped: "2026-11-03" }),
    doc("B", { status: "active", area: "core", priority: "P0", size: "M", deps: ["A"], created: "2026-11-02" }),
    doc("C", { status: "later", area: "ui", priority: "P1", size: "S", deps: ["B"] }),
    doc("D", { status: "later", area: "ui", priority: "P2", size: "XS", deps: ["A", "other/X1"], created: "2026-11-04" }),
    doc("E", { status: "waiting", area: "ui", priority: "P1", ask: "Pick a color.", created: "2026-11-05" }),
    doc("F", { status: "later", area: "core", priority: "P0", size: "S", deps: ["d1"], order: 1 }),
    doc("G", { status: "later", area: "ops", priority: "P0", size: "S", parked: { until: "2026-12-01" } }),
    doc("H", { status: "dropped", area: "ops" }),
  ],
  settled: new Map([["d1", false], ["d2", true]]),
  areas: { ui: { label: "Interface" }, core: { label: "Core", what: "The engine." } },
});

describe("the backlog of a tracker", () => {
  const backlog = buildBacklog(input());
  const get = (id: string) => backlog.byId.get(id)!;

  it("finds the ready items: later, each dependency done, no park", () => {
    expect(backlog.next.map((item) => item.id)).toEqual(["D"]);
    expect(get("C").ready).toBe(false);
    expect(get("F").ready).toBe(false);
    expect(get("F").openDeps).toEqual(["d1"]);
    expect(get("G").ready).toBe(false);
  });

  it("a park with a time of day holds the item until that time", () => {
    const docs = [doc("T", { status: "later", area: "ops", priority: "P0", size: "S", created: "2026-11-06", parked: { until: "2026-11-07T17:00:00Z" } })];
    const ready = (now?: number): boolean => buildBacklog({ docs, today: TODAY, ...(now === undefined ? {} : { now }) }).byId.get("T")!.ready;
    expect(ready(Date.parse("2026-11-07T16:59:00Z"))).toBe(false);
    expect(ready(Date.parse("2026-11-07T17:00:00Z"))).toBe(true);
    expect(ready(), "with no time, the backlog has the start of its day").toBe(false);
  });

  it("keeps a dependency on another tracker apart, and it does not stop the ready flag", () => {
    expect(get("D").outside).toEqual(["other/X1"]);
    expect(get("D").openDeps).toEqual([]);
  });

  it("counts the dependents, and gives the score of the item", () => {
    expect([...get("A").dependents].sort()).toEqual(["B", "D"]);
    expect(get("B").unblocks).toBe(1);
    expect(get("B").score).toBe(score("P0", "M", 1));
    expect(get("A").unblocks).toBe(3);
  });

  it("gives the lists by status", () => {
    expect(backlog.active.map((item) => item.id)).toEqual(["B"]);
    expect(backlog.waiting.map((item) => item.id)).toEqual(["E"]);
    expect(backlog.counts).toMatchObject({ done: 1, active: 1, waiting: 1, later: 4, dropped: 1, ready: 1, total: 8 });
  });

  it("orders the areas as the labels do, then the others, with labels, shares and the work left", () => {
    expect(backlog.areas.map((area) => area.key)).toEqual(["ui", "core", "ops"]);
    const core = backlog.areas[1]!;
    expect(core).toMatchObject({ label: "Core", what: "The engine." });
    expect(core.doneShare).toBeCloseTo(1 / 3);
    expect(core.workLeft).toBe(2 + 1);
    expect(backlog.areas[2]!.doneShare).toBe(0);
    expect(get("C").areaLabel).toBe("Interface");
  });

  it("orders the items by the field order, then by the id with numbers as numbers", () => {
    const ordered = buildBacklog({ docs: [doc("T-10", { status: "later" }), doc("T-2", { status: "later" }), doc("Z", { status: "later", order: 1 })], today: TODAY });
    expect(ordered.items.map((item) => item.id)).toEqual(["Z", "T-2", "T-10"]);
  });

  it("gives the progress of each day from the first date to today, with the undated items in the scope", () => {
    expect(backlog.undated).toBe(4);
    expect(backlog.progress[0]).toEqual({ day: "2026-11-01", done: 0, scope: 5 });
    expect(backlog.progress.find((point) => point.day === "2026-11-03")).toEqual({ day: "2026-11-03", done: 1, scope: 6 });
    expect(backlog.progress.at(-1)).toEqual({ day: "2026-11-07", done: 1, scope: 8 });
  });

  it("gives the longest chain of open items, the first step first", () => {
    // B needs A (done), C needs B: the chain is B, C. F needs the decision d1, which is open and is not an item.
    expect(backlog.longest.map((item) => item.id)).toEqual(["B", "C"]);
    const cycle = buildBacklog({ docs: [doc("P", { status: "later", deps: ["Q"] }), doc("Q", { status: "later", deps: ["P"] })], today: TODAY });
    expect(cycle.longest).toHaveLength(2);
    expect(buildBacklog({ docs: [doc("A", { status: "done" })], today: TODAY }).longest).toEqual([]);
  });

  it("gives an empty backlog for a tracker with no items", () => {
    const empty = buildBacklog({ docs: [], today: TODAY });
    expect(empty.counts.total).toBe(0);
    expect(empty.progress).toEqual([]);
    expect(empty.areas).toEqual([]);
    expect(empty.longest).toEqual([]);
  });

  it("gives equal counts for the statuses, the areas and the items, for any backlog, also with cycles", () => {
    const ids = ["A", "B", "C", "D", "E", "F"];
    const any = fc.tuple(...ids.map((id) => fc.record({
      status: fc.constantFrom("active", "waiting", "blocked", "later", "done", "dropped"), area: fc.constantFrom("core", "ui"), priority: fc.constantFrom("P0", "P2"), size: fc.constantFrom("S", "L"),
      deps: fc.uniqueArray(fc.constantFrom(...ids), { maxLength: 3 }), parent: fc.option(fc.constantFrom(...ids), { nil: undefined }),
      created: fc.constantFrom("2026-11-01", "2026-11-03"), level: fc.constantFrom("epic", "item"),
    }).map((data) => doc(id, data))));
    for (const seed of seedsFrom(process.env["SEED"], [seedOf("work-items backlog") | 0])) {
      fc.assert(fc.property(any, (docs) => {
        const { items, counts, areas, next, longest, progress } = buildBacklog({ docs, today: TODAY });
        expect(counts.total).toBe(ids.length);
        expect(counts.active + counts.waiting + counts.blocked + counts.later + counts.done + counts.dropped).toBe(ids.length);
        expect(areas.reduce((sum, area) => sum + area.counts.total, 0)).toBe(ids.length);
        expect(counts.ready).toBe(next.length);
        // A ready item waits for nothing, and a list of rows has each item one time.
        for (const item of next) expect(item.openDeps).toEqual([]);
        expect(underParents(items).map((row) => row.item.id).sort()).toEqual(ids);
        expect(new Set(longest.map((item) => item.id)).size).toBe(longest.length);
        expect(progress.every((point, i) => i === 0 || (point.scope >= progress[i - 1]!.scope && point.done >= progress[i - 1]!.done))).toBe(true);
      }), { seed, numRuns: 200 });
    }
  });
});

describe("a parent and its children", () => {
  const at = (...docs: ReturnType<typeof doc>[]) => buildBacklog({ docs, today: TODAY, tracker: "t" });

  it("holds a parent until each child is closed, also when its document says done", () => {
    const { byId } = at(doc("P", { status: "done", shipped: "2026-11-02" }), doc("A", { status: "done", parent: "P" }), doc("B", { status: "later", parent: "t/P" }));
    expect(byId.get("P")).toMatchObject({ status: "blocked", shipped: null, children: ["A", "B"], openDeps: ["B"] });
    expect(byId.get("B")).toMatchObject({ parent: "P", dependents: ["P"] });
    expect(at(doc("P", { status: "done" }), doc("A", { status: "done", parent: "P" })).byId.get("P")!.status).toBe("done");
  });

  it("gives an epic no score, passes a count through it, and holds each child by the dependency of the epic", () => {
    const { byId } = at(doc("E", { status: "active", level: "epic", deps: ["X"] }), doc("A", { status: "later", parent: "E", created: TODAY }), doc("X", { status: "active" }), doc("Y", { status: "later", deps: ["E"] }));
    expect(byId.get("E")).toMatchObject({ score: 0, ready: false });
    expect(byId.get("A")!.openDeps).toEqual(["X"]);
    // Y waits for A through the epic. The epic is not work of its own, so the count has only Y.
    expect(byId.get("A")!.unblocks).toBe(1);
  });

  it("holds an epic by the open work of an epic in it, and an epic is not in an item", () => {
    const { byId } = at(doc("E", { status: "done", level: "epic" }), doc("F", { status: "done", level: "epic", parent: "E" }), doc("A", { status: "later", parent: "F" }), doc("G", { status: "active", level: "epic", parent: "A" }));
    expect(byId.get("E")).toMatchObject({ status: "blocked", children: ["F"] });
    expect(byId.get("F")).toMatchObject({ status: "blocked", parent: "E", children: ["A"] });
    expect(byId.get("G")!.parent).toBeNull();
  });

  it("closes an epic that joined another epic, and leads each name of it to the epic that stands", () => {
    const merge = (id: string, into: string, status = "active") => doc(id, { status, level: "epic", mergedInto: into, mergedAt: "2026-11-06T10:00:00Z", deps: ["X"] });
    const { byId } = at(doc("E", { status: "active", level: "epic" }), merge("F", "G"), merge("G", "t/E"), merge("H", "other/E"), merge("D", "E", "done"), doc("X", { status: "active" }),
      doc("A", { status: "later", parent: "F" }), doc("B", { status: "later", deps: ["F", "E", "X"] }), doc("C", { status: "later", deps: ["H"] }));
    expect(["F", "G", "H", "D"].map((id) => [byId.get(id)!.status, byId.get(id)!.deps])).toEqual([["dropped", []], ["dropped", []], ["dropped", []], ["done", []]]);
    expect(byId.get("E")!.children).toEqual(["A"]);
    expect(byId.get("A")!.parent).toBe("E");
    expect(byId.get("B")!.deps).toEqual(["E", "X"]);
    // The epic that stands is in another tracker, so this read shows the merge only as closed.
    expect(byId.get("C")).toMatchObject({ deps: ["H"], openDeps: [] });
  });

  it("puts each child under its parent in a list, and a child with no listed parent at the depth 0", () => {
    const { items } = at(doc("P", { status: "active", order: 1 }), doc("Q", { status: "active", order: 2 }), doc("A", { status: "later", parent: "P", order: 3 }), doc("B", { status: "later", parent: "Z", order: 4 }));
    expect(underParents(items).map(({ item, depth }) => [item.id, depth])).toEqual([["P", 0], ["A", 1], ["Q", 0], ["B", 0]]);
  });
});

describe("the days", () => {
  it("adds days across a month end", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-11-01", -14)).toBe("2026-10-18");
  });
});
