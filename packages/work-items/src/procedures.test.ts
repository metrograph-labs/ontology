/** The tests of the procedures over a sample backlog, and of their spans, their metric and their log records. */
import { captureTelemetry } from "@mark1russell7/rigor-testkit/otel";
import { context, SpanStatusCode } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { createRegistry, effectsOf, invokePath, outputValue } from "@procedures/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { WorkFlow } from "./flow.ts";
import { createWorkItemsModule, createWorkItemsProcedures, STORE_READ_SPAN, WORK_ITEMS_ATTRIBUTES, WORK_ITEMS_DURATION, WORK_ITEMS_FAILURE, type CheckOutput, type ImpactOutput, type ItemListOutput, type ProgressOutput, type RankOutput, type WorkItemsSettings } from "./procedures.ts";
import { STATUS_WORDS } from "./status.ts";
import { memoryStore, type ItemStore } from "./store.ts";
import { SAMPLE, SAMPLE_TODAY } from "./testing/sample.ts";
import type { WorkTree } from "./tree.ts";

const capture = captureTelemetry();
let unregister: () => void;
beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  unregister = capture.register();
});
afterEach(() => capture.reset());
afterAll(async () => {
  unregister();
  await capture.shutdown();
  context.disable();
});

const now = (): Date => new Date(`${SAMPLE_TODAY}T12:00:00Z`);

/** This function calls a procedure of the module over a store, as a program does. */
async function call<T>(name: string, input: unknown = {}, settings: Partial<WorkItemsSettings> = {}): Promise<T> {
  const registry = createRegistry(createWorkItemsModule({ store: memoryStore(SAMPLE), now, ...settings }));
  return outputValue(await invokePath(["work", "items", name], input, { registry })) as T;
}

/** The sample with one more item. */
const withItem = (tracker: string, id: string, data: Record<string, unknown>): ItemStore => memoryStore({ ...SAMPLE, [tracker]: { ...SAMPLE[tracker]!, items: [...SAMPLE[tracker]!.items, { id, data }] } });

describe("the progress, the forecast and the impact of a sample backlog", () => {
  it("work.items.progress gives the counts, the areas and the done items of each day", async () => {
    const progress = await call<ProgressOutput>("progress", { tracker: "t1" });
    expect(progress).toMatchObject({ tracker: "t1", today: SAMPLE_TODAY, undated: 1, next: ["H"], longest: ["G"] });
    expect(progress.counts).toEqual({ active: 2, waiting: 0, blocked: 0, later: 1, done: 2, dropped: 2, ready: 1, total: 7 });
    expect(progress.doneShare).toBe(2 / 5);
    expect(progress.areas.map((area) => [area.key, area.counts.total])).toEqual([["", 7]]);
    expect(progress.progress[0]).toEqual({ day: "2026-12-01", done: 0, scope: 4 });
    expect(progress.progress.at(-1)).toEqual({ day: SAMPLE_TODAY, done: 2, scope: 7 });
  });

  it("work.items.forecast gives the days, the open work and the end of the open work", async () => {
    const flow = await call<WorkFlow>("forecast", { days: 14 });
    expect(flow).toMatchObject({ from: "2026-12-05", to: SAMPLE_TODAY, undated: 0 });
    expect(flow.totals.done).toEqual({ items: 2, points: 3 });
    expect(flow.totals.open).toEqual({ items: 3, points: 7 });
    // 4 new items and 2 done items in 14 days: the backlog grows, so the forecast names no day.
    expect(flow.forecast.items).toMatchObject({ kind: "none", highDay: null });
    const done = memoryStore({ t: { items: Array.from({ length: 20 }, (_, i) => ({ id: `I${i}`, data: { title: "T", points: 1, created: "2026-11-01", ...(i < 14 ? { status: "done", shipped: `2026-12-${String(5 + i).padStart(2, "0")}` } : { status: "later" }) } })) } });
    // 1 item each day, and 6 open items: the end is in 6 days.
    expect((await call<WorkFlow>("forecast", { days: 14 }, { store: done })).forecast.items).toMatchObject({ kind: "band", open: 6, low: 6, high: 6, lowDay: "2026-12-24", highDay: "2026-12-24" });
  });

  it("work.items.impact gives the hours that an item and an epic save, also with another factor", async () => {
    const impact = await call<ImpactOutput>("impact", { ref: "t1/G" });
    // The view has 4 hours, and the factor 2 saves half of them.
    expect(impact).toEqual({
      ref: "t1/G", title: "The share", level: "item", direct: 2, total: 2, together: 2, tasks: [],
      targets: [{ ref: "t2/C", title: "The view", direct: 2, total: 2 }],
      links: [{ to: "t2/C", factor: 2, why: "The share gives the view its data.", targets: 1, hours: 4, saved: 2 }],
    });
    expect((await call<ImpactOutput>("impact", { ref: "t1/G", factors: [{ from: "t1/G", to: "t2/C", factor: 4 }] })).total).toBe(3);
    const store = withItem("t1", "K", { title: "The tests", status: "later", size: "S", parent: "E1", speeds: [{ to: "t1/G", factor: 2, why: "Faster checks." }] });
    const epic = await call<ImpactOutput>("impact", { ref: "t1/E1" }, { store });
    expect(epic).toMatchObject({ level: "epic", direct: 1, targets: [], links: [] });
    expect(epic.tasks.map((task) => [task.ref, task.direct])).toEqual([["t1/K", 1], ["t2/C", 0]]);
    // An item with no link saves nothing.
    // The epic above E1 has the items of E1 too.
    const outer = memoryStore({ t: { items: [
      { id: "O", data: { title: "Outer", status: "active", level: "epic" } }, { id: "I", data: { title: "Inner", status: "active", level: "epic", parent: "O" } },
      { id: "A", data: { title: "A", status: "later", parent: "I", speeds: [{ to: "t/B", factor: 2, why: "" }] } }, { id: "B", data: { title: "B", status: "later", estimateHours: 4 } },
    ] } });
    expect(await call<ImpactOutput>("impact", { ref: "t/O" }, { store: outer })).toMatchObject({ level: "epic", total: 2, tasks: [{ ref: "t/A" }] });
    expect(await call<ImpactOutput>("impact", { ref: "t1/H" })).toMatchObject({ total: 0, targets: [], links: [] });
  });
});

describe("the other procedures", () => {
  it("work.items.list gives the items of the filter, the highest score first", async () => {
    const all = await call<ItemListOutput>("list");
    expect(all.total).toBe(9);
    expect(all.items.map((item) => item.score)).toEqual(all.items.map((item) => item.score).sort((a, b) => b - a));
    expect((await call<ItemListOutput>("list", { status: "ready" })).items).toEqual([expect.objectContaining({ ref: "t1/H", ready: true, status: "later" })]);
    expect((await call<ItemListOutput>("list", { status: "open" })).items.map((item) => item.ref).sort()).toEqual(["t1/E1", "t1/G", "t1/H", "t2/C"]);
    expect((await call<ItemListOutput>("list", { trackers: ["t2"], status: "dropped" })).items.map((item) => item.ref)).toEqual(["t2/F"]);
    expect(await call<ItemListOutput>("list", { limit: 1 })).toMatchObject({ total: 9, items: [expect.anything()] });
    expect((await call<ItemListOutput>("list", { area: "none" })).total).toBe(0);
  });

  it("work.items.tree gives the goals, the epics and the items, and the filters of the tree", async () => {
    const tree = await call<WorkTree>("tree");
    expect(tree.counts).toEqual({ goals: 1, epics: 1, items: 8, noParent: 1, closedNoParent: 2 });
    expect(tree.roots.map((root) => root.key)).toEqual(["product:planner", "no-parent"]);
    expect((await call<WorkTree>("tree", { goal: "g1" })).roots.map((root) => root.key)).toEqual(["product:planner"]);
    expect((await call<WorkTree>("tree", { trackers: ["t2"] })).counts.items).toBe(2);
    expect((await call<WorkTree>("tree", { closed: true })).roots.at(-1)?.children.map((node) => node.key)).toEqual(["t1/H", "t1/I", "t2/F"]);
    // With another tracker of goals, the store has no goal of a product.
    expect((await call<WorkTree>("tree", {}, { goalTracker: "t1" })).counts.goals).toBe(0);
  });

  it("work.items.rank gives the items that save the most hours", async () => {
    const store = withItem("t1", "K", { title: "The tests", status: "later", size: "S", speeds: [{ to: "worker-hours", factor: 2, why: "Faster checks." }] });
    const rank = await call<RankOutput>("rank", {}, { store });
    expect(rank.total).toBe(2);
    expect(rank.items.map((item) => item.ref)).toEqual(["t1/K", "t1/G"]);
    expect((await call<RankOutput>("rank", { limit: 1 }, { store })).items).toHaveLength(1);
  });

  it("work.items.check gives the problems of the fields and of the links", async () => {
    expect(await call<CheckOutput>("check")).toMatchObject({ errorCount: 0, errors: [] });
    const store = withItem("t2", "Z", { title: "Bad", status: "done", points: 4, parent: "nothing", parts: [{ id: "p", state: "left" }], deps: ["Z"] });
    const found = await call<CheckOutput>("check", {}, { store });
    expect(found.errors.map((issue) => [issue.tracker, issue.doc, issue.field, issue.rule])).toEqual([
      ["t2", "items/Z", "points", "P1"], ["t2", "items/Z", "parts", null], ["t2", "items/Z", "deps", null], ["t2", "items/Z", "parent", "W2"],
    ]);
    expect(await call<CheckOutput>("check", { trackers: ["t1"] }, { store })).toMatchObject({ errorCount: 0 });
    expect(await call<CheckOutput>("check", { limit: 1 }, { store })).toMatchObject({ errorCount: 4, errors: [expect.anything()] });
  });

  it("take the words, the labels, the day and the resources of the program", async () => {
    const store = memoryStore({ t: { items: [
      { id: "A", data: { title: "A", status: "on ice", area: "core", speeds: [{ to: "printer", factor: 2, why: "x" }] } },
      { id: "B", data: { title: "B", status: "later", area: "core", estimateHours: 8 } },
    ] } });
    const words = { ...STATUS_WORDS, waiting: ["waiting", "on-ice"] };
    const settings: Partial<WorkItemsSettings> = { store, words, areas: (tracker) => ({ core: { label: `The core of ${tracker}` } }), dayOf: () => "2026-12-17", impact: { resourceShares: { printer: 0.5 } } };
    const progress = await call<ProgressOutput>("progress", { tracker: "t" }, settings);
    expect(progress).toMatchObject({ today: "2026-12-17", counts: { waiting: 1, later: 1 }, areas: [{ label: "The core of t" }] });
    // The printer sets half of the 8 hours, and the factor 2 saves half of that part.
    expect((await call<ImpactOutput>("impact", { ref: "t/A" }, settings)).total).toBeCloseTo(2, 9);
  });

  it("refuse a bad input, an unknown tracker and an unknown item", async () => {
    await expect(call("progress", {})).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(call("list", { status: "nonsense" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(call("impact", { ref: "t1/G", factors: [{ from: "a", to: "b", factor: 11 }] })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    for (const [name, input] of [["progress", { tracker: "t9" }], ["list", { trackers: ["t9"] }], ["tree", { trackers: ["t9"] }], ["forecast", { trackers: ["t9"] }], ["check", { trackers: ["t9"] }]] as const) {
      await expect(call(name, input), name).rejects.toThrow('The store has no tracker "t9".');
    }
    await expect(call("impact", { ref: "t1/NONE" })).rejects.toThrow('The store has no item "t1/NONE".');
    // The code of the error goes to the caller, so a page can tell a wrong ref from a wrong tracker.
    const codeOf = (error: unknown): unknown => (error as { cause?: { code?: unknown }; code?: unknown }).cause?.code ?? (error as { code?: unknown }).code;
    expect(codeOf(await call("impact", { ref: "t1/NONE" }).catch((error: unknown) => error))).toBe("ITEM_UNKNOWN");
    expect(codeOf(await call("progress", { tracker: "t9" }).catch((error: unknown) => error))).toBe("TRACKER_UNKNOWN");
  });

  it("declare that they read the resources of the store and write nothing", () => {
    const effects = (store: ItemStore) => createWorkItemsProcedures({ store }).map((procedure) => effectsOf(procedure));
    expect(effects(memoryStore({}))).toEqual(Array.from({ length: 7 }, () => expect.objectContaining({ reads: [], writes: [] })));
    expect(effects({ reads: ["network"], trackers: () => [], read: () => null })[0]).toMatchObject({ reads: ["network"], writes: [] });
  });
});

describe("the telemetry", () => {
  /** The points of the duration of the calls: their attributes and their counts. */
  const points = async (): Promise<{ attributes: Record<string, unknown>; count: number }[]> => {
    const { resourceMetrics } = await capture.metricReader.collect();
    return resourceMetrics.scopeMetrics.flatMap((scope) => scope.metrics).filter((metric) => metric.descriptor.name === WORK_ITEMS_DURATION)
      .flatMap((metric) => metric.dataPoints.map((point) => ({ attributes: { ...point.attributes }, count: (point.value as { count: number }).count })));
  };

  it("gives a span for the call, a span under it for the read of the store, and one point of the duration", async () => {
    await call("progress", { tracker: "t1" });
    const spans = await capture.spans();
    const parent = spans.find((span) => span.name === "work.items.progress");
    const read = spans.find((span) => span.name === STORE_READ_SPAN);
    expect(parent?.attributes).toMatchObject({ [WORK_ITEMS_ATTRIBUTES.method]: "work.items.progress", [WORK_ITEMS_ATTRIBUTES.outcome]: "ok" });
    // A link can name a record of another tracker, so the read has the whole store.
    expect(read?.attributes).toMatchObject({ [WORK_ITEMS_ATTRIBUTES.trackers]: 3, [WORK_ITEMS_ATTRIBUTES.items]: 9 });
    expect(read?.parentSpanContext?.spanId).toBe(parent?.spanContext().spanId);
    expect(await points()).toContainEqual({ attributes: { [WORK_ITEMS_ATTRIBUTES.method]: "work.items.progress", [WORK_ITEMS_ATTRIBUTES.outcome]: "ok" }, count: 1 });
  });

  it("gives an error status and an error record on each of the two spans, with no message of the error, and a point with the class of the error", async () => {
    await expect(call("progress", { tracker: "t9" })).rejects.toThrow();
    const spans = await capture.spans();
    const records = await capture.logRecords();
    for (const name of ["work.items.progress", STORE_READ_SPAN]) {
      const span = spans.find((one) => one.name === name);
      expect(span?.status.code, name).toBe(SpanStatusCode.ERROR);
      expect(span?.attributes[WORK_ITEMS_ATTRIBUTES.errorType], name).toBe("TRACKER_UNKNOWN");
      const own = records.filter((record) => record.spanContext?.spanId === span?.spanContext().spanId);
      expect(own, name).toHaveLength(1);
      expect(own[0], name).toMatchObject({ eventName: WORK_ITEMS_FAILURE, severityText: "ERROR", attributes: { [WORK_ITEMS_ATTRIBUTES.errorType]: "TRACKER_UNKNOWN" } });
    }
    expect(records).toHaveLength(2);
    // The message of the error has the name that the caller gave. It goes to the caller only.
    expect(JSON.stringify([records.map((record) => [record.body, record.attributes]), spans.map((span) => [span.attributes, span.status, span.events])])).not.toContain("t9");
    expect(await points()).toContainEqual({ attributes: { [WORK_ITEMS_ATTRIBUTES.method]: "work.items.progress", [WORK_ITEMS_ATTRIBUTES.outcome]: "error", [WORK_ITEMS_ATTRIBUTES.errorType]: "TRACKER_UNKNOWN" }, count: 1 });
  });

  it("gives a warning with the count of the documents that the store cannot read, with no name of a document", async () => {
    const broken: ItemStore = { reads: [], trackers: () => ["t"], read: () => ({ items: [], unreadable: [{ doc: "goals/private", message: "A private message." }] }) };
    await call("list", {}, { store: broken });
    const [record, ...more] = await capture.logRecords();
    expect(more).toEqual([]);
    expect(record).toMatchObject({ severityText: "WARN", attributes: { [WORK_ITEMS_ATTRIBUTES.unreadable]: 1 } });
    expect(JSON.stringify([record?.body, record?.attributes])).not.toContain("private");
  });

  it("gives a warning with the counts when a check finds errors, with no title of an item, and no record for a clean store", async () => {
    await call("check");
    expect(await capture.logRecords()).toEqual([]);
    await call("check", {}, { store: withItem("t2", "Z", { title: "A private title", status: "active", points: 4 }) });
    const [record, ...more] = await capture.logRecords();
    expect(more).toEqual([]);
    expect(record).toMatchObject({ severityText: "WARN", attributes: { [WORK_ITEMS_ATTRIBUTES.errors]: 1 } });
    const span = (await capture.spans()).findLast((one) => one.name === "work.items.check");
    expect(span?.attributes).toMatchObject({ [WORK_ITEMS_ATTRIBUTES.errors]: 1 });
    expect(record?.spanContext?.traceId).toBe(span?.spanContext().traceId);
    expect(JSON.stringify([record?.body, record?.attributes, span?.attributes])).not.toContain("private");
  });
});
