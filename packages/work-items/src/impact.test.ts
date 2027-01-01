/** The tests of the impact of the open items in hours: no hour counts two times, a loop ends, and a changed factor moves each number. */
import { seedOf, seedsFrom } from "@mark1russell7/rigor-generators";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildImpactGraph, epicsAbove, impactRecords, type ImpactRecord } from "./impact-graph.ts";
import { edgeKey, impactModel, savedPart, type ImpactEdge, type ImpactGraph, type ImpactItem } from "./impact-model.ts";
import { readItem } from "./item.ts";

/** The seeds of the properties: `SEED=<n>` gives other seeds, and a failure prints its seed. */
const SEEDS = seedsFrom(process.env["SEED"], [seedOf("backlog-impact") | 0]);

const item = (ref: string, hours: number, epic: string | null = null): ImpactItem => ({ ref, title: ref, hours, assumed: false, epic });
const edge = (from: string, to: string, factor: number): ImpactEdge => ({ from, to, factor, why: "x" });
const graph = (items: readonly ImpactItem[], edges: readonly ImpactEdge[], groups: ImpactGraph["groups"] = {}): ImpactGraph => ({ items, edges, groups, epics: { E: "Epic E", F: "Epic F" } });

const REFS = ["a", "b", "c", "d", "e"];
const anyGraph = fc.record({
  hours: fc.tuple(...REFS.map(() => fc.integer({ min: 1, max: 900 }))),
  epics: fc.tuple(...REFS.map(() => fc.constantFrom("E", "F", null))),
  edges: fc.uniqueArray(fc.tuple(fc.constantFrom(...REFS), fc.constantFrom(...REFS, "all", "some", "gone"), fc.constantFrom(1, 1.05, 1.5, 3, 10)), { selector: ([from, to]) => `${from} ${to}`, maxLength: 14 }),
}).map(({ hours, epics, edges }) => graph(REFS.map((ref, i) => item(ref, hours[i]!, epics[i]!)), edges.map(([from, to, factor]) => edge(from, to, factor)), { all: { share: 0.2, members: null }, some: { share: 1, members: ["a", "b", "c"] } }));
const near = 1e-6;

describe("the effect of an item", () => {
  it("gives the hours of a link by its formula, and passes on the saved time of a target as a part of 30 days", () => {
    const model = impactModel(graph([item("a", 1), item("b", 72), item("c", 100)], [edge("a", "b", 2), edge("b", "c", 1.25)]));
    const effect = model.effectOf("a");
    // The link saves 72 x (1 - 1 / 2) = 36 hours of b. So b ends 36 of 720 hours earlier, and passes 0.05 x 0.85 of its link to c on.
    expect(effect.direct).toBeCloseTo(36, 9);
    expect(effect.targets.map((target) => [target.ref, target.direct])).toEqual([["b", 36], ["c", 0]]);
    expect(effect.targets[1]!.total).toBeCloseTo(100 * 0.2 * 0.05 * 0.85, 9);
    expect(model.effectOf("b").total).toBeCloseTo(20, 9);
    expect(model.effectOf("c")).toEqual({ direct: 0, total: 0, targets: [] });
    expect(model.effectOf("unknown").total).toBe(0);
  });

  it("takes the share of a group, and not the item itself", () => {
    const model = impactModel(graph([item("a", 10), item("b", 20), item("c", 30)], [edge("a", "all", 2)], { all: { share: 0.2, members: null } }));
    expect(model.linksOf("a")[0]).toMatchObject({ targets: 2, hours: 10, saved: 5 });
    expect(model.effectOf("a").direct).toBeCloseTo(5, 9);
  });

  it("holds the laws of the hours for each graph, also with loops", () => {
    for (const seed of SEEDS) {
      fc.assert(fc.property(anyGraph, fc.nat(), (made, pick) => {
        const model = impactModel(made);
        const hours = new Map(made.items.map((one) => [one.ref, one.hours]));
        for (const { ref } of made.items) {
          const effect = model.effectOf(ref);
          expect(effect.total).toBeGreaterThanOrEqual(effect.direct - near);
          for (const target of effect.targets) {
            expect(target.ref).not.toBe(ref);
            expect(target.total).toBeLessThanOrEqual(hours.get(target.ref)! + near);
          }
          // Two links to one target save no hour two times, so the direct effect is at most the sum of the links.
          expect(effect.direct).toBeLessThanOrEqual(model.linksOf(ref).reduce((sum, link) => sum + link.saved, 0) + near);
          expect([...model.byEpic(effect).values()].reduce((a, b) => a + b, 0)).toBeCloseTo(effect.total, 6);
        }
        const refs = made.items.filter((one) => one.epic === "E").map((one) => one.ref);
        const epic = model.effectOfSet(refs);
        const each = refs.map((ref) => model.effectOf(ref));
        expect(epic.total).toBeCloseTo(each.reduce((sum, one) => sum + one.total, 0), 6);
        expect(epic.direct).toBeCloseTo(each.reduce((sum, one) => sum + one.direct, 0), 6);
        expect(epic.together).toBeLessThanOrEqual(epic.total + near);
        expect(epic.together).toBeGreaterThanOrEqual(Math.max(0, ...each.map((one) => one.total)) - near);
        expect(epic.together).toBeLessThanOrEqual(made.items.reduce((sum, one) => sum + one.hours, 0) + near);
        if (made.edges.length === 0) return;
        // A larger factor saves more hours or the same, and the factor 1 takes the link away. The graph itself stays.
        const link = made.edges[pick % made.edges.length]!;
        const low = impactModel({ ...made, edges: made.edges.filter((one) => one !== link) }).effectOf(link.from).total;
        expect(model.effectOf(link.from, new Map([[edgeKey(link), 1]])).total).toBeCloseTo(low, 5);
        expect(model.effectOf(link.from, new Map([[edgeKey(link), 10]])).total).toBeGreaterThanOrEqual(model.effectOf(link.from).total - near);
      }), { seed, numRuns: 200 });
    }
  });

  it("moves each number of a changed factor at once", () => {
    const made = graph([item("a", 1, "E"), item("b", 60, "F")], [edge("a", "b", 1.5)]);
    const model = impactModel(made);
    const factors = new Map([[edgeKey(made.edges[0]!), 3]]);
    expect([model.effectOf("a").total, model.effectOf("a", factors).total].map(Math.round)).toEqual([20, 40]);
    expect(model.linksOf("a", factors)[0]).toMatchObject({ factor: 3, hours: 60, saved: expect.closeTo(40, 9) });
    expect(model.effectOfSet(["a"], factors).epics).toEqual(new Map([["F", expect.closeTo(40, 9)]]));
  });

  it("saves no hour with the factor 1, and the hours without 1 / factor with a larger one", () => {
    expect([1, 2, 4].map(savedPart)).toEqual([0, 0.5, 0.75]);
  });
});

describe("the graph of the impact", () => {
  const record = (id: string, over: Partial<ImpactRecord> = {}): ImpactRecord => ({ ref: `t1/${id}`, tracker: "t1", title: `Title ${id}`, status: "later", level: "item", parent: null, area: "core", size: "S", estimateHours: 4, speeds: [], ...over });
  const speeds = [{ to: "t1/B", factor: 2, why: "It helps B." }, { to: "t1/E", factor: 1.5, why: "It helps the epic." }, { to: "worker-hours", factor: 1.1, why: "" }, { to: "t2/HIDDEN", factor: 2, why: "A secret reason." }, { to: "t1/DONE", factor: 2, why: "Old." }];
  const records = [record("A", { estimateHours: null, speeds }), record("B", { parent: "t1/E" }), record("DONE", { status: "done" }), record("E", { level: "epic", title: "The epic" })];
  const made = buildImpactGraph({ records });

  it("gives each link of an open item with its reason, and no link to a done item or to an item that the caller does not give", () => {
    expect(made.edges.map((one) => [one.from, one.to, one.factor, one.why])).toEqual([["t1/A", "t1/B", 2, "It helps B."], ["t1/A", "t1/E", 1.5, "It helps the epic."], ["t1/A", "worker-hours", 1.1, ""]]);
    expect(JSON.stringify(made)).not.toMatch(/HIDDEN|secret|DONE/);
  });

  it("gives the hours, the epic and the members of each group that a link names", () => {
    expect(made.items).toEqual([{ ref: "t1/A", title: "Title A", hours: 0.9, assumed: true, epic: null }, { ref: "t1/B", title: "Title B", hours: 4, assumed: false, epic: "t1/E" }]);
    expect(made.groups).toEqual({ "t1/E": { share: 1, members: ["t1/B"] }, "worker-hours": { share: 1, members: null } });
    expect(made.epics).toEqual({ "t1/E": "The epic" });
    // The three links go to B. Each one saves a part of the hours that the others leave.
    expect(impactModel(made).effectOf("t1/A").direct).toBeCloseTo(4 * (1 - (1 / 2) * (1 / 1.5) * (1 / 1.1)), 9);
  });

  it("gives an outer epic the items at each depth below it, and a cycle of epics ends", () => {
    const link = (to: string) => [{ to, factor: 2, why: "" }];
    const nested = [record("A", { speeds: link("t1/E") }), record("B", { parent: "t1/E" }), record("C", { parent: "t1/F" }), record("F", { level: "epic", parent: "t1/E" }), record("E", { level: "epic" })];
    expect(epicsAbove(nested)("t1/C")).toEqual(["t1/F", "t1/E"]);
    expect(buildImpactGraph({ records: nested }).groups).toEqual({ "t1/E": { share: 1, members: ["t1/B", "t1/C"] } });
    const loop = epicsAbove([record("C", { parent: "t1/F" }), record("F", { level: "epic", parent: "t1/E" }), record("E", { level: "epic", parent: "t1/F" }), record("D", { parent: "t1/C" })]);
    expect(["t1/C", "t1/F", "t1/D", "t1/X"].map(loop)).toEqual([["t1/F", "t1/E"], ["t1/E"], [], []]);
  });

  it("gives the members of an area and of a queue, and takes the shares and the hours of the caller", () => {
    const links = [{ to: "area:t1/core", factor: 2, why: "" }, { to: "queue:fast", factor: 2, why: "" }, { to: "printer", factor: 2, why: "" }];
    const own = buildImpactGraph({
      records: [record("A", { speeds: links, area: "ops" }), record("B", { estimateHours: null }), record("C")],
      queueOf: ({ ref }) => (ref === "t1/C" ? "fast" : null), resourceShares: { printer: 0.5 }, sizeHours: { XS: 1, S: 7, M: 1, L: 1, XL: 1 },
    });
    expect(own.groups).toEqual({ "area:t1/core": { share: 1, members: ["t1/B", "t1/C"] }, "queue:fast": { share: 1, members: ["t1/C"] }, printer: { share: 0.5, members: null } });
    expect(own.items.find((one) => one.ref === "t1/B")).toMatchObject({ hours: 7, assumed: true });
    // With no function for the queues, no record is in a queue, and the link has no target.
    expect(buildImpactGraph({ records: [record("A", { speeds: [links[1]!] }), record("C")] }).edges).toEqual([]);
  });

  it("reads the records from the documents: the epic, the estimate, and the reason of each link", () => {
    const items = [
      readItem({ id: "A", data: { title: "A", status: "later", area: "core", size: "M", parent: "E", speeds: [{ to: "t1/B", factor: 2, why: "It helps B." }, { to: "t1/B", factor: 3 }, { to: "disk", factor: 2 }, "a text"] } }),
      readItem({ id: "E", data: { title: "E", status: "active", level: "epic", estimateHours: 3 } }),
    ];
    expect(impactRecords([{ tracker: "t1", items }])).toEqual([
      { ref: "t1/A", tracker: "t1", title: "A", status: "later", level: "item", parent: "t1/E", area: "core", size: "M", estimateHours: null, speeds: [{ to: "t1/B", factor: 2, why: "It helps B." }] },
      { ref: "t1/E", tracker: "t1", title: "E", status: "active", level: "epic", parent: null, area: "", size: null, estimateHours: 3, speeds: [] },
    ]);
    expect(impactRecords([{ tracker: "t1", items }], ["disk"])[0]!.speeds).toContainEqual({ to: "disk", factor: 2, why: "" });
  });
});
