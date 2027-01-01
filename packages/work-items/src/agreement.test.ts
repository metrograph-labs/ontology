/** The tests that the views, the check and the stores agree: no view hides a fault of a document, and one record reads the same in each answer. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, invokePath, outputValue } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { buildBacklog, PROGRESS_FUTURE_DAYS, PROGRESS_PAST_DAYS } from "./backlog.ts";
import { closedDay, workFlow } from "./flow.ts";
import { impactFieldsOf, impactProblems } from "./impact-fields.ts";
import { readItem, type RawDoc } from "./item.ts";
import { folderStore } from "./node.ts";
import { createWorkItemsModule, type CheckOutput, type ImpactOutput, type ItemListOutput } from "./procedures.ts";
import { dependencyCycles, documentProblems } from "./rules.ts";
import { memoryStore, readRecords, type ItemStore } from "./store.ts";
import type { WorkNode, WorkTree } from "./tree.ts";

const TODAY = "2026-12-18";
const doc = (id: string, data: Record<string, unknown> = {}): RawDoc => ({ id, data: { title: `Item ${id}`, status: "later", created: TODAY, ...data } });
const epic = (id: string, data: Record<string, unknown> = {}): RawDoc => doc(id, { status: "active", level: "epic", serves: ["g#p"], acceptance: "It ships.", ...data });
const backlog = (...docs: RawDoc[]) => buildBacklog({ docs, tracker: "t", today: TODAY });

/** This function calls a procedure over a store, as a program does. */
async function call<T>(name: string, store: ItemStore, input: unknown = {}): Promise<T> {
  const registry = createRegistry(createWorkItemsModule({ store, now: () => new Date(`${TODAY}T12:00:00Z`) }));
  return outputValue(await invokePath(["work", "items", name], input, { registry })) as T;
}
const store = (...items: RawDoc[]): ItemStore => memoryStore({ t: { items } });
const rulesOf = (output: CheckOutput): string[] => [...output.errors, ...output.warnings].map((problem) => `${problem.doc} ${problem.rule}`);
const find = (nodes: readonly WorkNode[], key: string): WorkNode | undefined => nodes.flatMap((node) => [node, ...[find(node.children, key)].filter((one) => one !== undefined)]).find((node) => node.key === key);

const folder = mkdtempSync(join(tmpdir(), "work-items-agreement-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("a dependency holds an item", () => {
  it("also with the name of its own tracker in the ref", () => {
    const { byId } = backlog(doc("A", { status: "active" }), doc("B", { deps: ["t/A", "A", "other/A"] }));
    expect(byId.get("B")).toMatchObject({ deps: ["A", "other/A"], openDeps: ["A"], outside: ["other/A"], ready: false });
    expect(byId.get("A")?.unblocks).toBe(1);
    const items = [{ id: "A", deps: ["t/B"] }, { id: "B", deps: ["t/A"] }];
    expect(dependencyCycles(items, "t")).toEqual([["A", "B", "A"]]);
    expect(dependencyCycles(items, "other")).toEqual([]);
  });

  it("when it is on an epic above the item, at each depth and in each form of the parent", () => {
    const { byId } = backlog(doc("X", { status: "active" }), epic("E", { deps: ["X"] }), epic("F", { parent: "E" }), doc("A", { parent: "t/E" }), doc("B", { parent: "F" }), doc("C"));
    for (const id of ["A", "B"]) expect(byId.get(id), id).toMatchObject({ openDeps: ["X"], ready: false });
    expect(byId.get("C")).toMatchObject({ openDeps: [], ready: true });
    // A cycle of epics ends, and an epic above an item does not hold it.
    const loop = backlog(epic("E", { parent: "F", deps: ["F"] }), epic("F", { parent: "E" }), doc("A", { parent: "F" }));
    expect(loop.byId.get("A")?.openDeps).toEqual([]);
  });

  it("and the check reports a dependency or a blocker of an open record that names no record", async () => {
    const output = await call<CheckOutput>("check", store(doc("A"), doc("B", { deps: ["AA", "A"] }), doc("C", { status: "blocked", blockedBy: "gone" }), doc("D", { status: "done", deps: ["AA"] })));
    expect(rulesOf(output).filter((rule) => rule.endsWith("W15"))).toEqual(["items/B W15", "items/C W15"]);
  });
});

describe("an epic that joined another epic", () => {
  const items = [epic("E"), epic("F", { status: "dropped", mergedInto: "E", mergedAt: "2026-12-10T10:00:00Z" }), doc("A", { parent: "F", points: 3, acceptance: "x", estimateHours: 4, speeds: [{ to: "t/B", factor: 2 }] }), doc("B", { points: 2, acceptance: "x", estimateHours: 4, parent: "E" })];

  it("gives its children to the epic that stands in the backlog, the tree, the impact and the check", async () => {
    expect(backlog(...items).byId.get("A")?.parent).toBe("E");
    const tree = await call<WorkTree>("tree", store(...items));
    expect(find(tree.roots, "t/E")?.children.map((node) => node.key)).toEqual(["t/A", "t/B"]);
    expect(find(tree.roots, "t/E")?.sum?.total).toBe(5);
    expect(await call<ImpactOutput>("impact", store(...items), { ref: "t/E" })).toMatchObject({ total: 2 });
    expect(rulesOf(await call<CheckOutput>("check", store(...items)))).toEqual([]);
  });

  it("keeps its children when it joined a record that is not an epic, and no epic is its own parent", async () => {
    const lost = [epic("F", { status: "dropped", mergedInto: "gone", mergedAt: "2026-12-10T10:00:00Z" }), doc("A", { parent: "F" })];
    expect(find((await call<WorkTree>("tree", store(...lost), { closed: true })).roots, "t/F")?.children.map((node) => node.key)).toEqual(["t/A"]);
    expect(rulesOf(await call<CheckOutput>("check", store(...lost)))).toContain("items/F W14");
    const inner = [epic("E", { parent: "F" }), epic("F", { status: "dropped", mergedInto: "E", mergedAt: "2026-12-10T10:00:00Z" }), doc("A", { parent: "E" })];
    expect(rulesOf(await call<CheckOutput>("check", store(...inner)))).not.toContain("items/E W4");
    expect(find((await call<WorkTree>("tree", store(...inner))).roots, "t/E")?.children.map((node) => node.key)).toEqual(["t/A"]);
  });
});

describe("a day of a document", () => {
  it("that is missing does not open a done item again", async () => {
    const done = readItem({ id: "A", data: { title: "A", status: "done", points: 8, created: "2026-12-01" } });
    expect(closedDay(done)).toBe("2026-12-01");
    const flow = workFlow({ sources: [{ tracker: "t", items: [done] }], today: TODAY });
    expect(flow.totals.open).toEqual({ items: 0, points: 0 });
    expect(flow.forecast.items.kind).toBe("empty");
  });

  it("that is far away gives a progress with an end", () => {
    const days = (created: string) => backlog(doc("A", { created }), doc("B")).progress;
    expect(days("9999-12-31")).toHaveLength(PROGRESS_FUTURE_DAYS + 1);
    const old = days("0206-12-01");
    expect(old).toHaveLength(PROGRESS_PAST_DAYS + 1);
    // The old item counts from the first day, so the scope is not wrong.
    expect([old[0]?.scope, old.at(-1)?.scope]).toEqual([1, 2]);
    expect(days("2026-12-16")).toHaveLength(3);
  });
});

describe("a document with a fault", () => {
  it("is a problem of the check when a necessary field is missing or has an unknown word", async () => {
    const rules = (data: unknown): string[] => documentProblems(data).map((problem) => problem.rule);
    expect(rules([])).toEqual(["D1"]);
    expect(rules({})).toEqual(["D2", "D3"]);
    expect(rules({ title: "A", status: "dnoe" })).toEqual(["D3"]);
    expect(rules({ title: "A", status: "shipped" })).toEqual([]);
    expect(rules({ title: "A", done: true })).toEqual([]);
    expect(rulesOf(await call<CheckOutput>("check", store({ id: "A", data: [] }, doc("B", { status: "dnoe" }))))).toEqual(expect.arrayContaining(["items/A D1", "items/B D3"]));
  });

  it("has no effect on the impact with a bad link, and the check reports the link", async () => {
    const speeds = [{ to: "worker-hours", factor: 1000 }, { to: "no form", factor: 2 }, { to: "t/B", factor: 10 }, 7, { to: "tokens", factor: 0 }];
    expect(impactFieldsOf({ speeds }).speeds).toEqual([{ to: "t/B", factor: 10 }]);
    expect(impactProblems({ speeds })).toHaveLength(4);
    expect([impactProblems({}), impactProblems(null), impactProblems({ speeds: 7 })].map((list) => list.length)).toEqual([0, 0, 1]);
    expect(impactProblems({ speeds: [{ to: "printer", factor: 2 }] }, ["printer"])).toEqual([]);
    expect(rulesOf(await call<CheckOutput>("check", store(doc("A", { speeds }), doc("B")))).filter((rule) => rule === "items/A I1")).toHaveLength(4);
  });

  it("that no store can read stops only the answers that need its tracker, and the check reports it", async () => {
    for (const tracker of ["a", "b"]) mkdirSync(join(folder, tracker, "items"), { recursive: true });
    writeFileSync(join(folder, "a/items/X.json"), "{ broken");
    writeFileSync(join(folder, "b/items/Y.json"), JSON.stringify(doc("Y").data));
    // The target of this link is gone, as a file that another process removes after the list.
    symlinkSync(join(folder, "gone.json"), join(folder, "b/items/Z.json"));
    const files = folderStore(folder);
    expect(await call<ItemListOutput>("list", files, { trackers: ["b"] })).toMatchObject({ total: 1 });
    expect((await call<WorkTree>("tree", files, { trackers: ["b"] })).counts.items).toBe(1);
    await expect(call("tree", files)).rejects.toThrow("is not JSON");
    await expect(call("rank", files)).rejects.toThrow("is not JSON");
    await expect(readRecords(files)).rejects.toMatchObject({ code: "STORE_UNREADABLE" });
    expect((await readRecords(files, undefined, undefined, "give")).unreadable).toEqual([{ tracker: "a", doc: "items/X", message: `The document ${join("a", "items", "X.json")} is not JSON.` }]);
    const check = await call<CheckOutput>("check", files);
    expect(check.errors).toContainEqual({ tracker: "a", doc: "items/X", field: "", rule: null, message: `The document ${join("a", "items", "X.json")} is not JSON.` });
    expect((await call<CheckOutput>("check", files, { trackers: ["b"] })).errorCount).toBe(0);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("that has no read permission gives an error with no path of the computer", async () => {
    const root = join(folder, "closed");
    mkdirSync(join(root, "c/items"), { recursive: true });
    writeFileSync(join(root, "c/items/S.json"), "{}");
    chmodSync(join(root, "c/items/S.json"), 0o000);
    const file = await readRecords(folderStore(root)).catch((error: unknown) => error as Error);
    expect(file).toMatchObject({ code: "STORE_UNREADABLE", message: `The document ${join("c", "items", "S.json")} cannot be read (EACCES).` });
    chmodSync(join(root, "c/items"), 0o000);
    const list = await readRecords(folderStore(root)).catch((error: unknown) => error as Error);
    chmodSync(join(root, "c/items"), 0o700);
    expect(list).toMatchObject({ code: "STORE_UNREADABLE", message: `The store cannot read the folder ${join("c", "items")} (EACCES).` });
  });
});

describe("a changed factor", () => {
  it("that names no link is an error, not the old answer", async () => {
    const items = store(doc("A", { estimateHours: 4, speeds: [{ to: "t/B", factor: 2 }] }), doc("B", { estimateHours: 4 }));
    expect(await call<ImpactOutput>("impact", items, { ref: "t/A", factors: [{ from: "t/A", to: "t/B", factor: 4 }] })).toMatchObject({ total: 3 });
    await expect(call("impact", items, { ref: "t/A", factors: [{ from: "t/A", to: "t/b", factor: 4 }] })).rejects.toThrow('no link from "t/A" to "t/b"');
  });
});
