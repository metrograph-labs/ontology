/** The tests of the stores: the memory, a folder of JSON files, and a store of the caller that answers with promises. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { folderStore } from "./node.ts";
import { goalOf, memoryStore, readRecords, WorkItemsError, type ItemStore } from "./store.ts";
import { SAMPLE } from "./testing/sample.ts";

const base = mkdtempSync(join(tmpdir(), "work-items-store-"));
let count = 0;
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** This function writes some files in a new folder, and gives the folder. */
function folderOf(files: Readonly<Record<string, string>>): string {
  const folder = join(base, `store-${++count}`);
  mkdirSync(folder);
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), source);
  }
  return folder;
}

/** The files of the sample. Each document is one file of its collection. */
const sampleFiles = (collections = ""): Record<string, string> =>
  Object.fromEntries(Object.entries(SAMPLE).flatMap(([tracker, docs]) => [
    ...docs.items.map((doc) => [`${tracker}/${collections}items/${doc.id}.json`, JSON.stringify(doc.data)]),
    ...(docs.goals ?? []).map((doc) => [`${tracker}/${collections}goals/${doc.id}.json`, JSON.stringify(doc.data)]),
  ]));

const SOME = { trackers: ["t1", "t2"] };

describe("the records of a store", () => {
  it("are equal for the memory, a folder, and a store that answers with promises", async () => {
    const memory = await readRecords(memoryStore(SAMPLE), SOME.trackers);
    const byId = (records: typeof memory) => records.sources.map(({ tracker, items }) => ({ tracker, items: [...items].sort((a, b) => a.id.localeCompare(b.id)) }));
    const late: ItemStore = { trackers: () => Promise.resolve(Object.keys(SAMPLE)), read: (tracker) => Promise.resolve(SAMPLE[tracker] ?? null) };
    expect(byId(await readRecords(folderStore(folderOf(sampleFiles())), SOME.trackers))).toEqual(byId(memory));
    expect(byId(await readRecords(folderStore(folderOf(sampleFiles("db/")), { collections: "db" }), SOME.trackers))).toEqual(byId(memory));
    expect(await readRecords(late, SOME.trackers)).toEqual(memory);
  });

  it("have each tracker of the store with no list, and a repeated name one time", async () => {
    expect((await readRecords(memoryStore(SAMPLE))).sources.map((source) => source.tracker)).toEqual(["products", "t1", "t2"]);
    expect((await readRecords(memoryStore(SAMPLE), ["t1", "t1"])).sources.map((source) => source.tracker)).toEqual(["t1"]);
  });

  it("have the goals with their product, their order and their parts", async () => {
    const { goals } = await readRecords(memoryStore(SAMPLE));
    expect(goals).toEqual([{ tracker: "products", goal: { id: "g1", title: "A person plans a week", product: "planner", order: 1, parts: [expect.objectContaining({ id: "p1", state: "active" }), expect.objectContaining({ id: "p2", state: "left" })] } }]);
    expect(goalOf({ id: "g2", data: null })).toEqual({ id: "g2", title: "g2", product: "", order: null, parts: [] });
  });

  it("give an error for a name that the store does not have, and for a tracker that the caller cannot read", async () => {
    await expect(readRecords(memoryStore(SAMPLE), ["t1", "t9"])).rejects.toMatchObject({ name: "WorkItemsError", code: "TRACKER_UNKNOWN", message: 'The store has no tracker "t9".' });
    await expect(readRecords(memoryStore(SAMPLE), ["constructor"])).rejects.toMatchObject({ code: "TRACKER_UNKNOWN" });
    await expect(readRecords({ trackers: () => ["t1"], read: () => null }, ["t1"])).rejects.toMatchObject({ code: "TRACKER_UNKNOWN" });
    await expect(readRecords({ trackers: () => ["t1"], read: () => null })).rejects.toMatchObject({ code: "STORE_UNREADABLE" });
    // The list of the store is the rule, also when its read gives more.
    await expect(readRecords({ trackers: () => ["t1"], read: () => ({ items: [] }) }, ["t2"])).rejects.toMatchObject({ code: "TRACKER_UNKNOWN" });
  });
});

describe("a folder store", () => {
  it("lists only the folders with items, and reads a changed file at the next call", async () => {
    const folder = folderOf({ "a/items/X.json": '{"title":"X","status":"later"}', "notes/readme.txt": "text", "b.json": "{}", "a/items/notes.txt": "text" });
    const store = folderStore(folder);
    expect(await store.trackers()).toEqual(["a"]);
    expect((await store.read("a"))?.items).toEqual([{ id: "X", data: { title: "X", status: "later" } }]);
    writeFileSync(join(folder, "a/items/X.json"), '{"title":"X","status":"done"}');
    expect((await readRecords(store)).sources[0]?.items[0]?.status).toBe("done");
  });

  it("reads no folder outside its root", async () => {
    const folder = folderOf({ "root/a/items/X.json": "{}", "secret/items/S.json": "{}" });
    const store = folderStore(join(folder, "root"));
    for (const name of ["../secret", "a/../../secret", "..", ".", "", join(folder, "secret")]) {
      expect(await store.read(name), name).toBeNull();
      await expect(readRecords(store, [name]), name).rejects.toMatchObject({ code: "TRACKER_UNKNOWN" });
    }
  });

  it("gives an error for a file that is not JSON and for a missing folder, with no path of the computer", async () => {
    const folder = folderOf({ "a/items/X.json": "{ broken" });
    const broken = await readRecords(folderStore(folder)).catch((error: unknown) => error);
    expect(broken).toBeInstanceOf(WorkItemsError);
    expect(broken).toMatchObject({ code: "STORE_UNREADABLE", message: `The document ${join("a", "items", "X.json")} is not JSON.` });
    const gone = await readRecords(folderStore(join(folder, "gone"))).catch((error: unknown) => error);
    expect(gone).toMatchObject({ code: "STORE_UNREADABLE", message: "The folder of the store does not exist." });
  });
});
