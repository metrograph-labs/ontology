/** The tests of the item model: the status words, the readers of the fields, the parts, the blockers, the impact fields, the park and the readiness. */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { impactFieldsOf, impactTargetOf } from "./impact-fields.ts";
import { changedOf, isOpen, partStateOf, readiness, readItem, score, STALE_ITEM_DAYS } from "./item.ts";
import { parkEnd, parkHolds } from "./park.ts";
import { donePartsProblem, partsGauge } from "./parts.ts";
import { BLOCKER_SHAPES, parseBlockedBy } from "./refs.ts";
import { blockedByProblems, dependencyCycles } from "./rules.ts";
import { normalizeStatus, STATUS_WORDS, STATUSES, statusOfWord, statusWords } from "./status.ts";

describe("status words", () => {
  it("has one canonical word first in each list, and no word in two lists", () => {
    const seen = new Map<string, string>();
    for (const status of STATUSES) {
      expect(STATUS_WORDS[status][0]).toBe(status);
      for (const word of STATUS_WORDS[status]) {
        expect(seen.get(word)).toBeUndefined();
        seen.set(word, status);
      }
    }
  });

  it("reads the words of the trackers", () => {
    expect(statusOfWord("In Progress")).toBe("active");
    expect(statusOfWord("shipped")).toBe("done");
    expect(statusOfWord("Review")).toBe("waiting");
    expect(statusOfWord("nonsense")).toBeNull();
    expect(normalizeStatus("nonsense")).toBe("later");
  });

  it("takes more words from a store, and keeps the default words as they are", () => {
    const words = statusWords({ waiting: ["Waiting On Sam"] });
    expect(statusOfWord("waiting-on-sam", words)).toBe("waiting");
    expect(statusOfWord("shipped", words)).toBe("done");
    expect(statusOfWord("waiting-on-sam")).toBeNull();
  });
});

describe("parts of an item", () => {
  it("reads parts: an id or a title, a state word, a weight or null, and a note", () => {
    const read = readItem({ id: "R1", data: { title: "Review", status: "active", partsUnit: "bytes of code", parts: [
      { id: "A", title: "Server rights", state: "done", weight: 1200 },
      { title: "Web app", status: "in-progress", weight: "big" },
      { id: "K", state: "todo", weight: -3, note: "docs" },
      "not a part",
      { weight: 5 },
    ] } });
    expect(read.partsUnit).toBe("bytes of code");
    expect(read.parts).toEqual([
      { id: "A", title: "Server rights", state: "done", weight: 1200 },
      { id: "Web app", title: "Web app", state: "active", weight: null },
      { id: "K", title: "K", state: "left", weight: null, note: "docs" },
    ]);
    expect(read.extra).toEqual({});
    expect(readItem({ id: "R2", data: { title: "T", status: "later" } })).toMatchObject({ parts: [], partsUnit: "" });
  });

  it("reads `done: true` as done only when the document has no status word", () => {
    expect(readItem({ id: "a", data: { done: true } }).status).toBe("done");
    expect(readItem({ id: "a", data: { done: false } }).status).toBe("later");
    expect(readItem({ id: "a", data: { done: "no" } }).status).toBe("later");
    expect(readItem({ id: "a", data: { done: true, status: "active" } }).status).toBe("active");
  });

  it("maps each status word to a part state: done, in work, or left", () => {
    expect([partStateOf("shipped"), partStateOf("in-progress"), partStateOf("blocked"), partStateOf("later"), partStateOf(undefined)]).toEqual(["done", "active", "left", "left", "left"]);
  });

  it("leaves a dropped part with no weight out of the gauge", () => {
    const parts = [{ id: "A", state: "done", weight: 2 }, { id: "B", state: "left", weight: 3 }, { id: "all", state: "dropped", note: "The slices A and B took it." }];
    expect(partsGauge(readItem({ id: "A2", data: { parts } }).parts)).toMatchObject({ total: 2, doneShare: 0.4 });
  });
});

describe("donePartsProblem: an item with parts is done only when each part is done", () => {
  const part = (id: string, state: string, weight?: number): Record<string, unknown> => ({ id, state, ...(weight === undefined ? {} : { weight }) });

  it("passes a done item when each part is done, with any word of done", () => {
    expect(donePartsProblem({ status: "done", parts: [part("A", "done"), part("B", "shipped"), part("C", "Merged")] })).toBeNull();
    expect(donePartsProblem({ status: "Shipped", parts: [part("A", "complete")] })).toBeNull();
  });

  it("refuses a done item with a part that is left, with each word of done for the status", () => {
    for (const status of ["done", "shipped", "closed", "Completed"]) {
      expect(donePartsProblem({ status, parts: [part("A", "done"), part("B", "todo")] })).toMatch(/^The item has the status done, but 1 of its 2 parts are not done/);
    }
    // The reader does not read the old field name `state`. The check refuses it.
    expect(donePartsProblem({ state: "done", parts: [part("A", "later")] })).toBeNull();
  });

  it("refuses a done item with a part that is active", () => {
    expect(donePartsProblem({ status: "done", parts: [part("A", "done"), part("B", "in-progress")] })).toMatch(/1 of its 2 parts are not done \(50 % of the parts are done\)/);
  });

  it("passes an open item with parts that are left, and an item with no parts", () => {
    expect(donePartsProblem({ status: "active", parts: [part("A", "left"), part("B", "todo")] })).toBeNull();
    expect(donePartsProblem({ status: "later", parts: [part("A", "left")] })).toBeNull();
    expect(donePartsProblem({ status: "done" })).toBeNull();
    expect(donePartsProblem({ status: "done", parts: [] })).toBeNull();
    expect(donePartsProblem("not an object")).toBeNull();
  });

  it("gives the share by weight when each part has a weight, and the count of the parts when one has none", () => {
    const weighed = [part("A", "done", 300), part("B", "done", 175), part("C", "left", 250), part("D", "active", 275)];
    expect(donePartsProblem({ status: "done", partsUnit: "bytes of code", parts: weighed })).toBe(
      "The item has the status done, but 2 of its 4 parts are not done (47.5 % of the bytes of code are done). " +
        "An item with parts is done only when each part is done: set the status to active, or finish the parts.",
    );
    expect(donePartsProblem({ status: "done", parts: weighed })).toMatch(/\(47\.5 % of the weight is done\)/);
    const counted = [part("A", "done", 300), part("B", "done"), part("C", "left", 250)];
    expect(donePartsProblem({ status: "done", partsUnit: "bytes of code", parts: counted })).toMatch(/1 of its 3 parts are not done \(66\.7 % of the parts are done\)/);
  });
});

describe("partsGauge", () => {
  it("gives null for an item with no parts", () => {
    expect(partsGauge([])).toBeNull();
  });

  it("measures by weight when each part has a weight", () => {
    const g = partsGauge([{ state: "done", weight: 600 }, { state: "active", weight: 300 }, { state: "left", weight: 100 }], "bytes of code");
    expect(g).toEqual({ total: 3, done: 1, active: 1, left: 1, doneShare: 0.6, activeShare: 0.3, byWeight: true, weight: 1000, unit: "bytes of code", groups: [] });
  });

  it("counts the parts when a weight is missing or all weights are zero, and then names no unit", () => {
    const parts = [{ state: "done", weight: 600 }, { state: "left", weight: null }, { state: "left", weight: 100 }, { state: "done", weight: 5 }] as const;
    expect(partsGauge(parts, "bytes")).toMatchObject({ doneShare: 0.5, activeShare: 0, byWeight: false, unit: "" });
    expect(partsGauge([{ state: "done", weight: 0 }, { state: "left", weight: 0 }], "bytes")).toMatchObject({ doneShare: 0.5, byWeight: false });
  });

  it("gives 1 when each part is done", () => {
    expect(partsGauge([{ state: "done", weight: 7 }, { state: "done", weight: 9 }])).toMatchObject({ doneShare: 1, activeShare: 0, left: 0 });
  });
});

describe("partsGauge groups", () => {
  const review = [
    { state: "done", weight: 900, group: "Code" },
    { state: "left", weight: 100, group: "Code" },
    { state: "left", weight: 600, group: "Test files" },
    { state: "active", weight: 400, group: "Test files" },
  ] as const;

  it("gives no groups when no part names a group, and the old shares stay", () => {
    expect(partsGauge([{ state: "done", weight: 1 }, { state: "left", weight: 3 }])?.groups).toEqual([]);
  });

  it("gives one gauge for each group, in the order of the first part, each with its own 100 %", () => {
    const g = partsGauge(review, "bytes");
    expect(g?.groups.map((group) => group.name)).toEqual(["Code", "Test files"]);
    expect(g?.groups[0]).toMatchObject({ total: 2, done: 1, left: 1, doneShare: 0.9, activeShare: 0, byWeight: true, weight: 1000, unit: "bytes" });
    expect(g?.groups[1]).toMatchObject({ total: 2, done: 0, active: 1, doneShare: 0, activeShare: 0.4, weight: 1000 });
    // The gauge of the item still counts all parts: 900 of 2,000 is done.
    expect(g).toMatchObject({ total: 4, doneShare: 0.45 });
  });

  it("puts a part with no group in the group Other, and leaves a dropped part out", () => {
    const g = partsGauge([{ state: "done", weight: null, group: "Code" }, { state: "left", weight: null }, { state: "dropped", weight: null, group: "Tests" }]);
    expect(g?.groups).toEqual([expect.objectContaining({ name: "Code", doneShare: 1, byWeight: false }), expect.objectContaining({ name: "Other", doneShare: 0 })]);
  });

  it("reads the group of a part from an item, and ignores a group that is not a text", () => {
    const item = readItem({ id: "r", data: { title: "R", status: "active", parts: [{ id: "A", state: "done", group: " Code " }, { id: "B", state: "left", group: 7 }, { id: "C", state: "left" }] } });
    expect(item.parts.map((part) => part.group)).toEqual(["Code", undefined, undefined]);
  });

  it("keeps each group share between 0 and 1 and the group totals equal to the item (property)", () => {
    const part = fc.record({ state: fc.constantFrom("done", "active", "left", "dropped"), weight: fc.option(fc.nat(5000), { nil: null }), group: fc.option(fc.constantFrom("A", "B", "C"), { nil: undefined }) });
    fc.assert(fc.property(fc.array(part, { minLength: 1, maxLength: 12 }), (parts) => {
      const g = partsGauge(parts.map((p) => ({ state: p.state, weight: p.weight, ...(p.group ? { group: p.group } : {}) })), "bytes");
      if (g === null) return parts.every((p) => p.state === "dropped");
      const inRange = g.groups.every((group) => group.doneShare >= 0 && group.doneShare + group.activeShare <= 1 + 1e-9);
      const sum = g.groups.length === 0 || g.groups.reduce((n, group) => n + group.total, 0) === g.total;
      return inRange && sum;
    }), { seed: 42, numRuns: 100 });
  });
});

describe("the dependency cycles", () => {
  it("finds each cycle and skips a dependency on a tracker that is not in the sources", () => {
    expect(dependencyCycles([{ tracker: "t", items: [{ id: "a", deps: ["b"] }, { id: "b", deps: ["a", "u/a"] }, { id: "c", deps: ["c"] }].map((data) => readItem({ id: data.id, data })) }])).toEqual([["t/a", "t/b", "t/a"], ["t/c", "t/c"]]);
  });
});

describe("the blockers of a blocked item", () => {
  const blocked = (blockedBy: unknown): Record<string, unknown> => ({ status: "blocked", blockedBy });

  it("reads the three ref shapes, trims each token, skips empty tokens, and gives each token that is not a ref", () => {
    const { refs, bad } = parseBlockedBy(" A ,u/C,, ask:q , the vendor, pr:o/r#7, ../x, a/b/c");
    expect(refs).toEqual([
      { kind: "item", ref: "A", tracker: null, id: "A" },
      { kind: "item", ref: "u/C", tracker: "u", id: "C" },
      { kind: "ask", ref: "ask:q", id: "q" },
    ]);
    expect(bad).toEqual(["the vendor", "pr:o/r#7", "../x", "a/b/c"]);
    expect(parseBlockedBy(undefined)).toEqual({ refs: [], bad: [] });
    expect(parseBlockedBy(["A"])).toEqual({ refs: [], bad: [] });
  });

  it("refuses a blocked item with no blocker, with a blocker that is not a text, and with a token that is not a ref", () => {
    expect(blockedByProblems(blocked(undefined))).toEqual([expect.stringContaining("The blocked item names no blocker")]);
    expect(blockedByProblems(blocked("  "))).toEqual([expect.stringContaining(BLOCKER_SHAPES)]);
    expect(blockedByProblems(blocked(["CI slots"]))).toEqual([expect.stringContaining("is not a text")]);
    expect(blockedByProblems(blocked("A, Waits for the vendor"))).toEqual([`The blocker "Waits for the vendor" is not a ref. Use ${BLOCKER_SHAPES}, and put words in blockedReason.`]);
    expect(blockedByProblems(blocked("A, u/C, ask:q"))).toEqual([]);
    // The status word stalled is blocked too. An item that is not blocked needs no blocker.
    expect(blockedByProblems({ status: "stalled" })).toHaveLength(1);
    expect(blockedByProblems(blocked("words of a cause"), undefined, "a number")).toEqual([`The blocker "words of a cause" is not a ref. Use a number, and put words in blockedReason.`]);
    expect(blockedByProblems({ status: "active", blockedBy: "words" })).toEqual([]);
  });
});

describe("the impact fields of an item", () => {
  it("reads each form of a target", () => {
    expect(impactTargetOf("site/A-1")).toEqual({ kind: "item", tracker: "site", id: "A-1" });
    expect(impactTargetOf("area:site/server stack")).toEqual({ kind: "area", tracker: "site", id: "server stack" });
    expect(impactTargetOf("queue:work")).toEqual({ kind: "queue", id: "work" });
    for (const id of ["tokens", "ci-minutes", "worker-hours", "memory", "person-minutes"]) expect(impactTargetOf(id), id).toEqual({ kind: "resource", id });
    expect(impactTargetOf("printer", ["printer"])).toEqual({ kind: "resource", id: "printer" });
  });

  it("reads no target from a value with no known form, also an item ref or an area with no tracker", () => {
    for (const to of ["A-1", "disk", "area:", "area:/home", "area:home", "area:site/", "area:site/ ", "area:a/b/c", "queue:", "a/b/c", "ask:x", "", 3, undefined]) expect(impactTargetOf(to), String(to)).toBeNull();
  });

  it("reads one link for each target, and the older field speedup", () => {
    const speeds = [{ to: "area:site/home", factor: 2, why: "x" }, { to: "area:home", factor: 2, why: "y" }, { to: "area:site/home", factor: 3 }, { to: "tokens", factor: 0 }];
    expect(impactFieldsOf({ speeds, speedup: { target: "memory", factor: 1.5 } }).speeds).toEqual([{ to: "area:site/home", factor: 2 }, { to: "memory", factor: 1.5 }]);
  });

  it("reads a bad value, a negative estimate and an estimate of 0 as null", () => {
    expect(impactFieldsOf({ value: 0, valueOnce: "high", estimateHours: 0 })).toEqual({ value: 0, valueOnce: null, estimateHours: null, speeds: [] });
    expect(impactFieldsOf({ value: -1, estimateHours: Number.POSITIVE_INFINITY })).toMatchObject({ value: null, estimateHours: null });
    expect(impactFieldsOf({ estimateHours: 1.5 }).estimateHours).toBe(1.5);
  });
});

describe("the park of an item", () => {
  const noon = Date.parse("2026-11-07T12:00:00Z");

  it("holds to the end of the day before a day, and to the minute of a time", () => {
    expect(parkHolds("2026-11-08", noon, "2026-11-07")).toBe(true);
    expect(parkHolds("2026-11-07", noon, "2026-11-07")).toBe(false);
    expect(parkHolds("2026-11-07T12:01:00Z", noon, "2026-11-07")).toBe(true);
    expect(parkHolds("2026-11-07T12:00:00Z", noon, "2026-11-07")).toBe(false);
  });

  it("reads no end from a value that is not a date", () => {
    expect(parkEnd("2026-11-08")).toBe("2026-11-08");
    expect(parkEnd("soon")).toBeNull();
    expect(parkEnd(7)).toBeNull();
  });
});

describe("the readiness and the score", () => {
  const facts = { status: "later", openDeps: 0, parked: false, changed: "2026-11-06", epic: false } as const;

  it("gives ready only for a later item with no open dependency, no park and a recent change", () => {
    const today = "2026-11-07";
    expect(readiness(facts, today)).toBe("ready");
    expect(readiness({ ...facts, epic: true }, today)).toBe("epic");
    expect(readiness({ ...facts, openDeps: 1 }, today)).toBe("blocked");
    expect(readiness({ ...facts, parked: true }, today)).toBe("parked");
    expect(readiness({ ...facts, status: "active" }, today)).toBe("active");
    expect(readiness({ ...facts, status: "waiting" }, today)).toBe("waiting");
    expect(readiness({ ...facts, status: "done" }, today)).toBe("closed");
    expect(readiness({ ...facts, changed: "2026-09-01" }, today)).toBe("stale");
    expect(STALE_ITEM_DAYS).toBe(30);
  });

  it("gives an urgent, small item that many items wait for the highest score", () => {
    expect(score("P0", "S", 0)).toBe(8);
    expect(score("P0", "S", 2)).toBe(24);
    // The score has two decimals.
    expect(score("P3", "XL", 0)).toBe(0.13);
    expect(score(null, null, 0)).toBe(score("P2", "M", 0));
    expect(STATUSES.filter(isOpen)).toEqual(["active", "waiting", "blocked", "later"]);
  });

  it("takes the newest date of a document as its last change", () => {
    expect(changedOf({ created: "2026-11-01", updated: "2026-11-05", history: [{ at: "2026-11-06T10:00:00Z", status: "active" }] })).toBe("2026-11-06");
    expect(changedOf({})).toBeNull();
  });
});
