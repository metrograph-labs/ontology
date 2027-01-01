/** The tests that the views, the check and the stores agree: no view hides a fault of a document, and one record reads the same in each answer. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRegistry, invokePath, outputValue } from "@procedures/client";
import { afterAll, describe, expect, it } from "vitest";
import { buildBacklog, PROGRESS_FUTURE_DAYS, PROGRESS_PAST_DAYS } from "./backlog.ts";
import { workFlow, type WorkFlow } from "./flow.ts";
import { donePartsProblem } from "./parts.ts";
import { impactFieldsOf, impactProblems } from "./impact-fields.ts";
import { changedOf, closedDay, isReadyWord, readiness, readItem, type RawDoc } from "./item.ts";
import { folderStore } from "./node.ts";
import { createWorkItemsModule, type CheckOutput, type ImpactOutput, type ItemListOutput, type ProgressOutput, type TreeOutput } from "./procedures.ts";
import { dependencyCycles, documentProblems } from "./rules.ts";
import { workStates } from "./states.ts";
import { memoryStore, readRecords, type ItemStore } from "./store.ts";
import type { WorkNode, WorkTree } from "./tree.ts";

const TODAY = "2026-12-18";
const MERGED_TO = (into: string) => ({ mergedInto: into, mergedAt: "2026-12-10T10:00:00Z" });
const doc = (id: string, data: Record<string, unknown> = {}): RawDoc => ({ id, data: { title: `Item ${id}`, status: "later", created: TODAY, ...data } });
const epic = (id: string, data: Record<string, unknown> = {}): RawDoc => doc(id, { status: "active", level: "epic", serves: ["g#p"], acceptance: "It ships.", ...data });
const backlog = (...docs: RawDoc[]) => buildBacklog({ docs, tracker: "t", today: TODAY });

/** This function calls a procedure over a store, as a program does. */
async function call<T>(name: string, store: ItemStore, input: unknown = {}): Promise<T> {
  const registry = createRegistry(createWorkItemsModule({ store, now: () => new Date(`${TODAY}T12:00:00Z`) }));
  return outputValue(await invokePath(["work", "items", name], input, { registry })) as T;
}
const GOALS = { items: [], goals: [{ id: "g", data: { title: "Goal", parts: [{ id: "p", title: "Part", status: "active" }] } }] };
const store = (...items: RawDoc[]): ItemStore => memoryStore({ t: { items }, "products": GOALS });
const rulesOf = (output: CheckOutput): string[] => [...output.errors, ...output.warnings].map((problem) => `${problem.doc} ${problem.rule}`);
const find = (nodes: readonly WorkNode[], key: string): WorkNode | undefined => nodes.flatMap((node) => [node, ...[find(node.children, key)].filter((one) => one !== undefined)]).find((node) => node.key === key);

/** This function gives the readiness and the open dependencies of each item of a tracker. */
const rowsOf = async (from: ItemStore, tracker: string): Promise<Record<string, unknown>> =>
  Object.fromEntries((await call<ItemListOutput>("list", from, { trackers: [tracker] })).items.map((item) => [item.ref, [item.ready, item.openDeps]]));

const folder = mkdtempSync(join(tmpdir(), "work-items-agreement-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("a dependency holds an item", () => {
  it("also with the name of its own tracker in the ref", () => {
    const { byId } = backlog(doc("A", { status: "active" }), doc("B", { deps: ["t/A", "A", "other/A"] }));
    expect(byId.get("B")).toMatchObject({ deps: ["A", "other/A"], openDeps: ["A"], outside: ["other/A"], ready: false });
    expect(byId.get("A")?.unblocks).toBe(1);
    const items = [doc("A", { deps: ["t/B"] }), doc("B", { deps: ["t/A"] })].map((one) => readItem(one));
    expect(dependencyCycles([{ tracker: "t", items }])).toEqual([["t/A", "t/B", "t/A"]]);
    expect(dependencyCycles([{ tracker: "other", items }])).toEqual([]);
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
    // A first day after the last day of the progress does not take today away.
    expect(backlog(doc("A", { created: "9999-12-31" })).progress[0]).toEqual({ day: TODAY, done: 0, scope: 0 });
    expect(backlog(doc("A", { created: "2026-13-45" })).undated).toBe(1);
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
    // Windows lets only some users make a link.
    if (process.platform !== "win32") symlinkSync(join(folder, "gone.json"), join(folder, "b/items/Z.json"));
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
    // The other trackers of the store stay good, and the check names the closed folder.
    mkdirSync(join(root, "d/items"), { recursive: true });
    writeFileSync(join(root, "d/items/A.json"), JSON.stringify(doc("A").data));
    chmodSync(join(root, "c/items"), 0o000);
    try {
      expect(await call<ItemListOutput>("list", folderStore(root), { trackers: ["d"] })).toMatchObject({ total: 1 });
      expect((await call<CheckOutput>("check", folderStore(root))).errors).toMatchObject([{ tracker: "c", doc: "items" }]);
    } finally {
      chmodSync(join(root, "c/items"), 0o700);
    }
    mkdirSync(join(root, "d/ideas"));
    writeFileSync(join(root, "d/items/B.json"), JSON.stringify(doc("B", { status: "dropped", replacedBy: ["idea:I"] }).data));
    chmodSync(join(root, "d/ideas"), 0o000);
    try {
      const check = await call<CheckOutput>("check", folderStore(root), { trackers: ["d"] });
      expect(check.errors).toMatchObject([{ tracker: "d", doc: "ideas" }]);
      expect((await folderStore(root).read("d"))?.ideas).toEqual([]);
    } finally {
      chmodSync(join(root, "d/ideas"), 0o700);
    }
  });
});

describe("a changed factor", () => {
  it("that names no link is an error, not the old answer", async () => {
    const items = store(doc("A", { estimateHours: 4, speeds: [{ to: "t/B", factor: 2 }] }), doc("B", { estimateHours: 4 }));
    expect(await call<ImpactOutput>("impact", items, { ref: "t/A", factors: [{ from: "t/A", to: "t/B", factor: 4 }] })).toMatchObject({ total: 3 });
    await expect(call("impact", items, { ref: "t/A", factors: [{ from: "t/A", to: "t/b", factor: 4 }] })).rejects.toThrow('no link from "t/A" to "t/b"');
  });
});

describe("the views of one record", () => {
  const MERGED = { mergedInto: "E", mergedAt: "2026-12-10T10:00:00Z" };

  it("count the work that waits under an epic in unblocks and in the longest chain", () => {
    const { byId, longest } = backlog(doc("X", { status: "active" }), epic("E", { deps: ["X"] }), doc("A", { parent: "E" }), doc("B", { deps: ["A"] }));
    expect(byId.get("X")?.unblocks).toBe(2);
    expect(longest.map((item) => item.id).slice(0, 2)).toEqual(["X", "A"]);
    expect(longest).toHaveLength(3);
  });

  it("give one day to a done item in the progress and in the forecast", () => {
    const docs = [doc("A", { status: "done", created: "2026-12-01", history: [{ at: "2026-12-10", status: "done" }] }), { id: "B", data: { title: "B", status: "done" } }, doc("C", { created: "2026-12-01" })];
    const { progress } = backlog(...docs);
    expect(progress.find((point) => point.day === "2026-12-09")?.done).toBe(1);
    expect(progress.find((point) => point.day === "2026-12-10")?.done).toBe(2);
    expect(progress.at(-1)).toMatchObject({ done: 2, scope: 3 });
    const flow = workFlow({ sources: [{ tracker: "t", items: docs.map((one) => readItem(one)) }], today: TODAY });
    expect(flow.days.find((day) => day.day === "2026-12-10")?.done.items).toBe(1);
  });

  it("keep an open item with no date in the open work", () => {
    const flow = workFlow({ sources: [{ tracker: "t", items: [readItem({ id: "A", data: { title: "A", status: "later", points: 3 } })] }], today: TODAY });
    expect(flow.totals.open).toEqual({ items: 1, points: 3 });
    expect(flow.undated).toBe(1);
    expect(flow.totals.made.items).toBe(0);
  });

  it("close an open epic that joined another epic in the backlog, the tree and the check", async () => {
    const items = [epic("E"), epic("F", MERGED), doc("A", { parent: "F", acceptance: "x", points: 1 })];
    expect(backlog(...items).byId.get("F")?.status).toBe("dropped");
    expect(find((await call<WorkTree>("tree", store(...items), { closed: true })).roots, "t/F")?.status).toBe("dropped");
    expect(rulesOf(await call<CheckOutput>("check", store(...items))).filter((rule) => rule.startsWith("items/F"))).toEqual([]);
  });

  it("keep an epic open when it joined a record that does not exist", async () => {
    const items = [epic("F", { mergedInto: "gone", mergedAt: "2026-12-10T10:00:00Z" }), doc("A", { parent: "F" })];
    expect(backlog(...items).byId.get("F")).toMatchObject({ status: "active", children: ["A"] });
    expect(find((await call<WorkTree>("tree", store(...items))).roots, "t/F")?.children.map((node) => node.key)).toEqual(["t/A"]);
  });

  it("read the state of a dependency on another tracker, also when the caller names one tracker", async () => {
    const two = memoryStore({
      t: { items: [doc("A", { deps: ["u/X"] }), doc("B", { deps: ["u/Y"] }), doc("C", { deps: ["v/Z"] }), doc("D", { deps: ["u/F"] })] },
      u: { items: [doc("X"), doc("Y", { status: "done" }), epic("E", { status: "done" }), epic("F", MERGED)] },
    });
    const { items } = await call<ItemListOutput>("list", two, { trackers: ["t"] });
    expect(Object.fromEntries(items.map((item) => [item.ref, [item.ready, item.openDeps, item.outside]]))).toEqual({
      "t/A": [false, ["u/X"], []], "t/B": [true, [], []], "t/C": [true, [], ["v/Z"]], "t/D": [true, [], []],
    });
    expect(await call<ProgressOutput>("progress", two, { tracker: "t" })).toMatchObject({ tracker: "t", next: ["B", "C", "D"] });
  });

  it("read only the first of two documents with one id, and the check reports the other", async () => {
    const twins = store(doc("A"), doc("A2", { id: "A" }));
    expect(await call<ItemListOutput>("list", twins)).toMatchObject({ total: 1 });
    expect((await call<WorkFlow>("forecast", twins)).totals.open.items).toBe(1);
    expect(rulesOf(await call<CheckOutput>("check", twins)).filter((rule) => rule.endsWith("D5"))).toEqual(["items/A2 D5"]);
  });
});

describe("a link across trackers", () => {
  const two = (t: RawDoc[], u: RawDoc[]): ItemStore => memoryStore({ t: { items: t }, u: { items: u } });

  it("holds the child of an epic of another tracker by the dependencies of the epic", async () => {
    expect(await rowsOf(two([epic("E", { deps: ["X"] }), doc("X")], [doc("A", { parent: "t/E" })]), "u")).toEqual({ "u/A": [false, ["t/X"]] });
  });

  it("leads a dependency on a merged epic to the epic that stands", async () => {
    expect(await rowsOf(two([epic("F", MERGED_TO("u/E")), doc("C", { deps: ["F"] })], [epic("E")]), "t")).toMatchObject({ "t/C": [false, ["u/E"]] });
  });

  it("reads a done parent with an open child as open", async () => {
    expect(await rowsOf(two([doc("A", { deps: ["u/P"] })], [doc("P", { status: "done" }), doc("Q", { parent: "P" })]), "t")).toEqual({ "t/A": [false, ["u/P"]] });
  });

  it("holds an item when the store cannot read its dependency or the folder of it", async () => {
    for (const unread of ["items/X", "items"]) {
      const from: ItemStore = { reads: [], trackers: () => ["t", "u"], read: (tracker) => (tracker === "t" ? { items: [doc("A", { deps: ["u/X"] })] } : { items: [], unreadable: [{ doc: unread, message: "Broken." }] }) };
      expect(await rowsOf(from, "t"), unread).toEqual({ "t/A": [false, ["u/X"]] });
      expect(rulesOf(await call<CheckOutput>("check", from)).filter((rule) => rule.endsWith("W15")), unread).toEqual([]);
    }
  });

  it("does not stop an answer when the caller cannot read the other tracker, and a named one is an error", async () => {
    const from: ItemStore = { reads: [], trackers: () => ["t", "u"], read: (tracker) => (tracker === "t" ? { items: [doc("A", { deps: ["u/X"] })] } : null) };
    expect(await call<ItemListOutput>("list", from, { trackers: ["t"] })).toMatchObject({ total: 1, items: [{ openDeps: ["u/X"] }] });
    await expect(call("list", from)).rejects.toThrow('does not give the tracker "u"');
    expect((await call<CheckOutput>("check", from)).errors).toMatchObject([{ tracker: "u", doc: "" }]);
    for (const name of ["list", "tree", "check", "forecast"]) await expect(call(name, from, { trackers: ["u"] }), name).rejects.toThrow('no tracker "u"');
  });

  it("gives its hours to the epic that stands, one time", async () => {
    const speeds = [{ to: "t/F", factor: 2 }, { to: "t/E", factor: 4 }];
    const items = (links: unknown) => store(doc("A", { estimateHours: 1, speeds: links }), epic("E"), epic("F", MERGED_TO("E")), doc("B", { estimateHours: 4, parent: "F" }));
    expect(await call<ImpactOutput>("impact", items(speeds.slice(0, 1)), { ref: "t/A" })).toMatchObject({ total: 2, links: [{ to: "t/E" }] });
    expect(await call<ImpactOutput>("impact", items(speeds), { ref: "t/A" })).toMatchObject({ total: 3, links: [{ to: "t/E", factor: 4 }] });
  });
});

describe("a record of another tracker", () => {
  it("counts in unblocks and in the score, directly and through other items", async () => {
    const two = memoryStore({ t: { items: [doc("X"), doc("Y", { deps: ["u/C"] })] }, u: { items: [doc("B", { deps: ["t/X"] }), doc("C", { deps: ["B"] }), doc("D", { status: "done", deps: ["t/X"] })] } });
    const { items } = await call<ItemListOutput>("list", two, { trackers: ["t"] });
    expect(items.map(({ ref, unblocks }) => [ref, unblocks])).toEqual([["t/X", 3], ["t/Y", 0]]);
    expect(items[0]!.score).toBeGreaterThan(items[1]!.score);
  });

  it("keeps its done parent open in the list, the tree and the forecast", async () => {
    const two = memoryStore({ t: { items: [doc("P", { status: "done", shipped: TODAY, points: 3 }), epic("E", { status: "done" })] }, u: { items: [doc("C", { parent: "t/P", points: 1 }), doc("D", { parent: "t/E", points: 1 })] } });
    expect((await call<ItemListOutput>("list", two, { trackers: ["t"] })).items.map(({ status }) => status)).toEqual(["blocked", "blocked"]);
    const { roots } = await call<TreeOutput>("tree", two, { closed: true });
    expect([find(roots, "t/P")?.status, find(roots, "t/E")?.status]).toEqual(["blocked", "blocked"]);
    const { totals } = await call<WorkFlow>("forecast", two, { trackers: ["t"] });
    expect([totals.open, totals.done.items]).toEqual([{ items: 1, points: 3 }, 0]);
  });

  it("holds its children when the store cannot read it, at each depth", async () => {
    for (const unread of ["items/E", "items", ""]) {
      const from: ItemStore = {
        reads: [], trackers: () => ["t", "u"],
        read: (tracker) => tracker === "t" ? { items: [doc("A", { parent: "u/E" }), epic("F", { parent: "u/E" }), doc("B", { parent: "F" }), doc("C")] } : unread === "" ? null : { items: [], unreadable: [{ doc: unread, message: "Broken." }] },
      };
      expect(await rowsOf(from, "t"), unread).toEqual({ "t/A": [false, ["u/E"]], "t/F": [false, ["B"]], "t/B": [false, ["u/E"]], "t/C": [true, []] });
    }
  });

  it("is not lost when the store cannot read it: an idea, a goal or an area", async () => {
    const links = [doc("A", { goal: "u/g", speeds: [{ to: "area:u/x", factor: 2 }] }), doc("B", { status: "dropped", replacedBy: ["idea:u/I"] })];
    const at = (broken: readonly string[]): ItemStore => ({
      reads: [], trackers: () => ["t", "u"],
      read: (tracker) => tracker === "t" ? { items: links } : broken.includes("") ? null : { items: [], ideas: [], unreadable: broken.map((name) => ({ doc: name, message: "Broken." })) },
    });
    const lost = async (...broken: string[]): Promise<string[]> => rulesOf(await call<CheckOutput>("check", at(broken))).filter((rule) => /W7|W16|I2/.test(rule)).sort();
    expect(await lost()).toEqual(["items/A I2", "items/A W16", "items/B W7"]);
    for (const broken of [["ideas/I", "goals/g", "items/Z"], ["ideas", "goals", "items"], [""]]) expect(await lost(...broken), broken.join()).toEqual([]);
    expect(await lost("ideas/Z", "goals/Z")).toEqual(["items/A I2", "items/A W16", "items/B W7"]);
  });
});

describe("a day", () => {
  it("that the calendar does not have is no day", () => {
    for (const day of ["2026-02-30", "2026-13-45", "2025-02-29"]) {
      expect(changedOf({ updated: day, created: "2026-01-02" }), day).toBe("2026-01-02");
      expect(readiness({ status: "later", openDeps: 0, parked: false, changed: day }, TODAY), day).toBe("stale");
      expect(backlog(doc("A", { created: day })).undated, day).toBe(1);
    }
    expect(backlog(doc("A", { created: "2024-02-29" })).undated).toBe(0);
  });

  const flowOf = (...docs: RawDoc[]): WorkFlow => workFlow({ sources: [{ tracker: "t", items: docs.map((one) => readItem(one)) }], today: TODAY });

  it("of the last change keeps a closed item with no other day in the flow", () => {
    const flow = flowOf({ id: "A", data: { title: "A", status: "done", updated: "2026-12-10", points: 2 } }, { id: "B", data: { title: "B", status: "done" } });
    expect([flow.totals.done, flow.totals.made, flow.totals.open.items, flow.undated]).toEqual([{ items: 1, points: 2 }, { items: 1, points: 2 }, 0, 1]);
  });

  it("after today leaves the item open in each part of the forecast", () => {
    const flow = flowOf(doc("A", { status: "done", created: "2026-12-10", shipped: "2026-12-20", points: 2, area: "x" }), doc("B", { points: 1, area: "x" }), doc("C", { status: "done", created: "2026-12-10", shipped: TODAY, area: "x" }));
    expect(flow.totals.open).toEqual({ items: 2, points: 3 });
    expect(flow.openBy.area).toEqual([{ name: "x", items: 2, points: 3 }]);
  });
});

describe("what a record waits for", () => {
  const statesOf = (...docs: RawDoc[]) => workStates([{ tracker: "t", items: docs.map((one) => readItem(one)) }]);

  it("has a cycle that goes through an epic above an item or through a child", () => {
    const cycles = (...docs: RawDoc[]) => dependencyCycles([{ tracker: "t", items: docs.map((one) => readItem(one)) }]).map((cycle) => [...new Set(cycle)].sort());
    expect(cycles(doc("A", { parent: "E" }), epic("E", { deps: ["X"] }), doc("X", { deps: ["A"] }))).toEqual([["t/A", "t/X"]]);
    expect(cycles(epic("E", { deps: ["F"] }), doc("A", { parent: "E" }), epic("F"), doc("B", { parent: "F", deps: ["A"] }))).toHaveLength(1);
    expect(cycles(epic("E", { deps: ["X"] }), doc("A", { parent: "E" }), doc("X"))).toEqual([]);
    // A closed record waits for nothing, so it makes no cycle through an epic.
    for (const closed of ["A", "X"]) expect(cycles(doc("A", { parent: "E", status: closed === "A" ? "done" : "later" }), epic("E", { deps: ["X"] }), doc("X", { deps: ["A"], status: closed === "X" ? "done" : "later" })), closed).toEqual([]);
  });

  it("does not have the other children of an epic that names its own children", () => {
    const states = statesOf(epic("E", { deps: ["A", "B", "X"] }), doc("A", { parent: "E" }), doc("B", { parent: "E" }), doc("X"));
    expect([states.held("t/A"), states.held("t/B"), states.held("t/E"), states.held("t/gone")]).toEqual([["t/X"], ["t/X"], [], []]);
    expect([states.status("t/gone"), states.open("t/gone"), states.open("t/X")]).toEqual([null, null, true]);
  });

  it("reads the first of two records with one id, and no epic in an item", () => {
    expect(statesOf(doc("A", { status: "done" }), doc("A2", { id: "A" })).status("t/A")).toBe("done");
    const states = statesOf(doc("A", { status: "done" }), epic("E", { parent: "A" }));
    expect([states.status("t/A"), states.waits("t/A")]).toEqual(["done", []]);
  });

  it("is nothing for a merged epic, and an epic has only its own dependencies and children", () => {
    const states = statesOf(epic("E", { deps: ["X"] }), epic("F", { parent: "E" }), epic("G", { ...MERGED_TO("E"), deps: ["X"] }), doc("X"));
    expect([states.waits("t/G"), states.held("t/F"), states.waits("t/E")]).toEqual([[], [], ["t/X", "t/F"]]);
  });

  it("ends at a closed item in the count of unblocks", () => {
    const { byId } = backlog(doc("X"), doc("B", { status: "dropped", deps: ["X"] }), doc("C", { deps: ["B"] }), doc("D", { deps: ["X"] }));
    expect(byId.get("X")?.unblocks).toBe(1);
    expect(byId.get("C")?.ready).toBe(true);
  });
});

describe("two links of speeds with one target", () => {
  it("give the first reason", async () => {
    const speeds = [{ to: "t/B", factor: 2, why: "First." }, { to: "t/B", factor: 3, why: "Second." }];
    expect((await call<ImpactOutput>("impact", store(doc("A", { speeds }), doc("B")), { ref: "t/A" })).links[0]?.why).toBe("First.");
  });
});

describe("the check", () => {
  it("reports dependencies that are not a list of refs", () => {
    const rules = (deps: unknown): string[] => documentProblems({ title: "A", status: "later", deps }).map((problem) => problem.rule);
    expect([rules("B"), rules(["B", "no ref"]), rules([7])]).toEqual([["D4"], ["D4"], ["D4"]]);
    expect([rules(undefined), rules(null), rules([]), rules(["B", "u/C"])]).toEqual([[], [], [], []]);
  });

  it("finds a cycle across two trackers, and each of them gets it", async () => {
    const two = memoryStore({ t: { items: [doc("A", { deps: ["u/B"] })] }, u: { items: [doc("B", { deps: ["t/A"] })] } });
    const { errors } = await call<CheckOutput>("check", two);
    expect(errors.map(({ tracker, doc: at, message }) => [tracker, at, message])).toEqual([
      ["t", "items/A", "The dependencies make a cycle: A -> u/B -> A."], ["u", "items/B", "The dependencies make a cycle: t/A -> B -> t/A."],
    ]);
    expect((await call<CheckOutput>("check", two, { trackers: ["u"] })).errorCount).toBe(1);
  });

  it("warns for a goal, a part of a goal and a target of speeds that do not exist", async () => {
    const lost = { serves: ["g#p", "g#x"], goal: "no-goal", speeds: [{ to: "t/gone", factor: 2 }, { to: "area:t/none", factor: 2 }, { to: "t/B", factor: 2 }] };
    const rules = rulesOf(await call<CheckOutput>("check", store(doc("A", lost), doc("B", { goal: "products/g" }), doc("C", { status: "done", ...lost }))));
    expect(rules.filter((rule) => /W16|I2/.test(rule))).toEqual(["items/A W16", "items/A W16", "items/A I2", "items/A I2"]);
  });

  it("does not report a ref to a document that the store cannot read", async () => {
    const hidden: ItemStore = {
      reads: [], trackers: () => ["t", "products"],
      read: (tracker) => tracker === "t"
        ? { items: [doc("A", { deps: ["X"], parent: "X", serves: ["g#p"], speeds: [{ to: "t/X", factor: 2 }] })], unreadable: [{ doc: "items/X", message: "Broken." }] }
        : { items: [], unreadable: [{ doc: "goals/g", message: "Broken." }] },
    };
    const output = await call<CheckOutput>("check", hidden);
    expect(output.errors.map((problem) => problem.message)).toEqual(["Broken.", "Broken."]);
    expect(output.warnings.filter((problem) => /names no/.test(problem.message))).toEqual([]);
  });

  it("counts the rules that only count outside the warnings", async () => {
    const many = Array.from({ length: 5 }, (_, index) => doc(`A${index}`));
    const { counted, warnings, warningCount } = await call<CheckOutput>("check", store(...many));
    expect(Object.values(counted)).toContain(5);
    expect(warnings.filter(({ rule }) => rule !== null && rule in counted)).toEqual([]);
    expect(warningCount).toBe(warnings.length);
  });

  it("reads the sign done: true when a part is open", () => {
    const parts = [{ id: "p", title: "P", status: "active" }];
    expect(donePartsProblem({ title: "A", done: true, parts })).not.toBeNull();
    expect(donePartsProblem({ title: "A", status: "active", done: true, parts })).toBeNull();
  });
});

describe("the tree", () => {
  it("names the documents of other trackers that the store cannot read, and no answer about items needs a goal", async () => {
    const broken: ItemStore = {
      reads: [], trackers: () => ["t", "u"],
      read: (tracker) => (tracker === "t" ? { items: [doc("A")] } : { items: [], unreadable: [{ doc: "items/X", message: "Broken." }, { doc: "ideas/I", message: "Broken." }] }),
    };
    expect((await call<TreeOutput>("tree", broken, { trackers: ["t"] })).unreadable).toEqual([{ tracker: "u", doc: "items/X", message: "Broken." }]);
    const without = (at: string): ItemStore => ({ reads: [], trackers: () => ["t"], read: () => ({ items: [doc("A")], unreadable: [{ doc: at, message: "Broken." }] }) });
    for (const name of ["list", "forecast", "rank"]) expect(await call(name, without("goals/g")), name).toBeDefined();
    await expect(call("tree", without("goals/g"))).rejects.toThrow("Broken.");
    expect(await call("tree", without("ideas/i"))).toBeDefined();
  });

  it("gives an error for a goal that the store does not have", async () => {
    await expect(call("tree", store(doc("A")), { goal: "gone" })).rejects.toThrow('no goal "gone"');
    for (const goal of ["g", "products/g"]) expect((await call<TreeOutput>("tree", store(doc("A", { serves: ["g#p"] })), { goal })).roots.length, goal).toBeGreaterThan(0);
  });
});

describe("the readers of old documents", () => {
  it("read an old field name only with oldNames", () => {
    const data = { name: "Old", state: "done", dependsOn: ["B"] };
    expect(readItem({ id: "A", data }, { oldNames: true })).toMatchObject({ title: "Old", status: "done", deps: ["B"] });
    expect(readItem({ id: "A", data })).toMatchObject({ status: "later", deps: [] });
  });

  it("know a word that means ready", () => {
    expect([isReadyWord("ready"), isReadyWord(" Ready "), isReadyWord("done"), isReadyWord(7)]).toEqual([true, true, false, false]);
  });
});
