/** The tests of the readers of the work structure, and of each rule: W1 to W14, P1, P2, L1, S1, B1, A1, A2, V1 and N1. */
import { describe, expect, it } from "vitest";
import { readItem, type TrackerItem } from "./item.ts";
import { hasAcceptance, ideaRefOf, layerOf, levelOf, mergedIntoOf, parentOf, parentRefOf, pointsOf, resolveRef, scopeOf, standingKeyOf, workLinksOf, workRefOf, workWeight } from "./refs.ts";
import { COUNT_ONLY_RULES, workFieldProblems, workIssues, type WorkIssue, type WorkSource } from "./rules.ts";
import { statusWords } from "./status.ts";

/** An item of a test: open, of the size S, with points and an acceptance, so that it gives no warning of its own. */
const rec = (id: string, data: Record<string, unknown> = {}): TrackerItem =>
  readItem({ id, data: { title: `Item ${id}`, status: "active", size: "S", points: 2, acceptance: "It works.", serves: ["g#p"], ...data } });

/** An epic of a test: open, with a part of a goal and an acceptance. */
const epic = (id: string, data: Record<string, unknown> = {}): TrackerItem =>
  readItem({ id, data: { title: `Epic ${id}`, status: "active", level: "epic", acceptance: "It ships.", serves: ["g#p"], ...data } });

/** The rule ids of a list of issues, as `<tracker>/<id> <rule>`. */
const ruleList = (issues: readonly WorkIssue[]): string[] => issues.map((issue) => `${issue.tracker}/${issue.doc.replace(/^items\//, "")} ${issue.rule}`);

/** The errors and the warnings of the sources, in the mode. */
const check = (...sources: WorkSource[]): { errors: string[]; warnings: string[]; raw: ReturnType<typeof workIssues> } => {
  const raw = workIssues(sources, true);
  return { errors: ruleList(raw.errors), warnings: ruleList(raw.warnings), raw };
};

/** The rules of the field problems of one raw document. */
const fieldRules = (data: Record<string, unknown>): string[] => workFieldProblems({ title: "T", status: "active", ...data }).map((problem) => problem.rule);

describe("the readers of the work structure", () => {
  it("gives the level: epic for level epic, else item", () => {
    expect(levelOf(epic("E"))).toBe("epic");
    expect(levelOf(rec("A"))).toBe("item");
    expect(levelOf(rec("A", { level: "story" }))).toBe("item");
  });

  it("reads a ref <id> or <tracker>/<id>, and an idea ref, and refuses other values", () => {
    expect(workRefOf("A-1", "t1")).toEqual({ tracker: "t1", id: "A-1", key: "t1/A-1", named: false });
    expect(workRefOf(" t2/B ", "t1")).toEqual({ tracker: "t2", id: "B", key: "t2/B", named: true });
    expect(workRefOf(42, "t1")).toBeNull();
    expect(workRefOf("../x", "t1")).toBeNull();
    expect(ideaRefOf("idea:t2/I1", "t1")?.key).toBe("t2/I1");
    expect(ideaRefOf("idea:I1", "t1")?.key).toBe("t1/I1");
    expect(ideaRefOf("t2/I1", "t1")).toBeNull();
  });

  it("gives the parent: the epic of a record, else the first part of a goal, else the goal, else null", () => {
    expect(parentOf(rec("A", { parent: "E", serves: ["g#p", "g#q"] }))).toEqual({ kind: "epic", ref: "E" });
    expect(parentOf(rec("A", { serves: ["g#q", "g#p"] }))).toEqual({ kind: "part", serves: "g#q" });
    expect(parentOf(rec("A", { serves: [], goal: "G1" }))).toEqual({ kind: "goal", goal: "G1" });
    expect(parentOf(rec("A", { serves: [] }))).toBeNull();
    // An epic can be in an epic.
    expect(parentOf(epic("E", { parent: "X" }))).toEqual({ kind: "epic", ref: "X" });
    expect(parentOf(epic("E"))).toEqual({ kind: "part", serves: "g#p" });
    expect(parentRefOf({ level: "epic", parent: "X" }, "t1")?.key).toBe("t1/X");
    expect(workLinksOf(epic("E", { parent: "X", serves: [] })).map((link) => link.target)).toEqual(["X"]);
  });

  it("reads the epic that an epic joined, and only an epic joins", () => {
    expect(mergedIntoOf({ level: "epic", mergedInto: "E2" }, "t1")).toBe("t1/E2");
    expect(mergedIntoOf({ level: "epic", mergedInto: "t2/E2" }, "t1")).toBe("t2/E2");
    expect(mergedIntoOf({ mergedInto: "E2" }, "t1")).toBeNull();
    expect(mergedIntoOf({ level: "epic", mergedInto: 7 }, "t1")).toBeNull();
    expect(mergedIntoOf(null, "t1")).toBeNull();
  });

  it("follows the merges to the epic that stands, and a loop has one answer from each record", () => {
    const line = new Map([["a", "b"], ["b", "c"]]);
    expect(["a", "b", "c", "x"].map((key) => standingKeyOf(key, (at) => line.get(at)))).toEqual(["c", "c", "c", "x"]);
    const loop = new Map([["z", "c"], ["c", "b"], ["b", "d"], ["d", "c"]]);
    expect(["z", "c", "b", "d"].map((key) => standingKeyOf(key, (at) => loop.get(at)))).toEqual(["b", "b", "b", "b"]);
  });

  it("gives each typed link of a record from the side that stores it", () => {
    const item = rec("A", {
      status: "dropped", deps: ["B"], parent: "E", serves: ["g#p"], relates: ["C"], replacedBy: ["D"],
      parts: [{ id: "s1", title: "One", state: "dropped", replacedBy: ["F"] }],
    });
    expect(workLinksOf(item).map((link) => `${link.kind}:${link.field}:${link.target}${link.part ? `#${link.part}` : ""}`)).toEqual([
      "blocks:deps:B", "partOf:parent:E", "partOf:serves:g#p", "relates:relates:C", "replacedBy:replacedBy:D", "replacedBy:parts:F#s1",
    ]);
    // A blocked record blocks on the item refs of blockedBy.
    expect(workLinksOf(rec("A", { status: "blocked", blockedBy: "t2/B, ask:q1" })).filter((link) => link.field === "blockedBy").map((link) => link.target)).toEqual(["t2/B"]);
  });

  it("follows a chain of replacedBy to its ends, across trackers, and stops at a cycle", () => {
    const map = new Map<string, readonly string[]>([["t1/A", ["t2/B"]], ["t2/B", ["C", "idea:I"]], ["t2/C", []], ["t1/X", ["t1/Y"]], ["t1/Y", ["X"]]]);
    const lookup = (key: string): readonly string[] | undefined => map.get(key);
    expect(resolveRef("A", "t1", lookup)).toEqual({ ends: ["t2/C", "idea:t2/I"], missing: [], cycle: false });
    expect(resolveRef("Z", "t1", lookup)).toEqual({ ends: [], missing: ["t1/Z"], cycle: false });
    expect(resolveRef("X", "t1", lookup).cycle).toBe(true);
  });

  it("gives the points, the layer, the scope and the acceptance only for a value of the right shape", () => {
    expect(pointsOf(rec("A", { points: 5 }))).toBe(5);
    expect(pointsOf(rec("A", { points: 4 }))).toBeNull();
    expect(layerOf(rec("A", { layer: "ui" }))).toBe("ui");
    expect(layerOf(rec("A", { layer: "frontend" }))).toBeNull();
    expect(scopeOf(rec("A", { scope: { in: ["a"] } }))).toEqual({ in: ["a"], out: [] });
    expect(scopeOf(rec("A", { scope: { in: "a" } }))).toBeNull();
    expect(hasAcceptance(rec("A", { acceptance: ["one"] }))).toBe(true);
    expect(hasAcceptance(rec("A", { acceptance: " " }))).toBe(false);
  });

  it("gives an epic no weight of its own, so a sum of sizes does not count its work two times", () => {
    expect(workWeight(rec("A", { size: "L" }))).toBe(4);
    expect(workWeight(epic("E", { size: "XL" }))).toBe(0);
  });
});

describe("the rules of the fields of one document", () => {
  it("W1: a level that is not epic or item is an error", () => {
    expect(fieldRules({ level: "story" })).toEqual(["W1"]);
    expect(fieldRules({ level: "item" })).toEqual([]);
  });

  it("W2: a parent that is not a ref is an error", () => {
    expect(fieldRules({ parent: 42 })).toEqual(["W2"]);
    expect(fieldRules({ parent: "t2/E" })).toEqual([]);
  });

  it("W14: a merge that is not a ref, is on an item or has no time is an error", () => {
    const mergedAt = "2026-11-07T10:00:00Z";
    expect(fieldRules({ level: "epic", mergedInto: "t2/E", mergedAt })).toEqual([]);
    expect(fieldRules({ level: "epic", mergedInto: 7, mergedAt })).toEqual(["W14"]);
    expect(fieldRules({ mergedInto: "E", mergedAt })).toEqual(["W14"]);
    expect(fieldRules({ level: "epic", mergedInto: "E" })).toEqual(["W14"]);
    expect(fieldRules({ level: "epic", mergedInto: "E", mergedAt: "soon" })).toEqual(["W14"]);
  });

  it("W2: an epic can have a parent, and a parent that is not a ref is an error", () => {
    expect(fieldRules({ level: "epic", parent: "E" })).toEqual([]);
    expect(fieldRules({ level: "epic", parent: 42 })).toEqual(["W2"]);
  });

  it("W3: an epic with a part that is not done or dropped is an error", () => {
    expect(fieldRules({ level: "epic", parts: [{ id: "p1", title: "One", state: "active" }] })).toEqual(["W3"]);
    expect(fieldRules({ level: "epic", parts: [{ id: "p1", title: "One", state: "done" }, { id: "p2", title: "Two", state: "dropped" }] })).toEqual([]);
  });

  it("P1: points that are not 1, 2, 3, 5, 8 or 13 are an error", () => {
    expect(fieldRules({ points: 4 })).toEqual(["P1"]);
    expect(fieldRules({ points: "3" })).toEqual(["P1"]);
    for (const points of [1, 2, 3, 5, 8, 13]) expect(fieldRules({ points })).toEqual([]);
  });

  it("P2: an epic with points is an error", () => {
    expect(fieldRules({ level: "epic", points: 3 })).toEqual(["P2"]);
  });

  it("L1: a layer that is not one of the nine layers is an error", () => {
    expect(fieldRules({ layer: "frontend" })).toEqual(["L1"]);
    for (const layer of ["design", "data", "procedures", "ui", "observability", "tests", "ops", "docs", "slice"]) expect(fieldRules({ layer })).toEqual([]);
  });

  it("S1: a scope that is not {in?: string[], out?: string[]} is an error", () => {
    expect(fieldRules({ scope: "all" })).toEqual(["S1"]);
    expect(fieldRules({ scope: { in: "a" } })).toEqual(["S1"]);
    expect(fieldRules({ scope: { in: ["a"], also: [] } })).toEqual(["S1"]);
    expect(fieldRules({ scope: { out: [""] } })).toEqual(["S1"]);
    expect(fieldRules({ scope: { in: ["a"], out: ["b"] } })).toEqual([]);
    expect(fieldRules({ scope: {} })).toEqual([]);
  });

  it("W7: replacedBy that is not a list of refs, or on a record or a part that is not dropped, is an error", () => {
    expect(fieldRules({ status: "dropped", replacedBy: "B" })).toEqual(["W7"]);
    expect(fieldRules({ status: "active", replacedBy: ["B"] })).toEqual(["W7"]);
    expect(fieldRules({ status: "dropped", replacedBy: ["B", "t2/C", "idea:t2/I"] })).toEqual([]);
    expect(fieldRules({ parts: [{ id: "p1", title: "One", state: "active", replacedBy: ["B"] }] })).toEqual(["W7"]);
    expect(fieldRules({ parts: [{ id: "p1", title: "One", state: "dropped", replacedBy: ["B"] }] })).toEqual([]);
  });

  it("W8: relates that is not a list of refs is an error", () => {
    expect(fieldRules({ relates: "B" })).toEqual(["W8"]);
    expect(fieldRules({ relates: [] })).toEqual(["W8"]);
    expect(fieldRules({ relates: ["B", "t2/C"] })).toEqual([]);
  });
});

describe("the rules that read more than one record", () => {
  const t = (tracker: string, ...items: TrackerItem[]): WorkSource => ({ tracker, items });

  it("gives no issue for a clean tree", () => {
    const { errors, warnings } = check(t("t1", epic("E"), rec("A", { parent: "E", layer: "ui" }), rec("B", { parent: "E", layer: "data" })));
    expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
  });

  it("W2: a parent that names no record, or a record that is not an epic, is an error on the child and on the target", () => {
    expect(check(t("t1", rec("A", { parent: "E9" }))).errors).toEqual(["t1/A W2"]);
    expect(check(t("t1", rec("A", { parent: "B" }), rec("B"))).errors).toEqual(["t1/A W2", "t1/B W2"]);
    expect(check(t("t1", rec("A", { parent: "t2/E" })), t("t2", epic("E"))).errors).toEqual([]);
  });

  it("W2: the check of one tracker skips a ref that names a tracker, and the check of all the trackers resolves it", () => {
    const one = workIssues([t("", rec("A", { parent: "t2/E" }))], false);
    expect(one.errors).toEqual([]);
    expect(check(t("t1", rec("A", { parent: "t2/E" }))).errors).toEqual(["t1/A W2"]);
  });

  it("accepts an epic in an epic: no goal of its own is necessary, and the two rules of a parent hold for it", () => {
    const child = epic("F", { parent: "E", serves: [] });
    const item = rec("A", { parent: "F", layer: "ui" });
    expect(check(t("t1", epic("E"), child, item))).toMatchObject({ errors: [], warnings: [] });
    expect(check(t("t1", epic("F", { parent: "E9" }), item)).errors).toEqual(["t1/F W2"]);
    expect(check(t("t1", epic("E", { status: "done" }), child, item)).errors).toEqual(["t1/E W6", "t1/F W6"]);
  });

  it("W14: a merge that names no epic, and a cycle of merges, are errors", () => {
    const into = (id: string, target: string): TrackerItem => epic(id, { status: "dropped", mergedInto: target, mergedAt: "2026-11-07T10:00:00Z" });
    const kid = rec("A", { parent: "E", layer: "ui" });
    expect(check(t("t1", epic("E"), kid, into("F", "E"))).errors).toEqual([]);
    expect(check(t("t1", into("F", "E9"))).errors).toEqual(["t1/F W14"]);
    expect(check(t("t1", epic("E"), kid, into("F", "A"))).errors).toEqual(["t1/F W14"]);
    expect(check(t("t1", into("F", "G"), into("G", "F"), into("H", "F"))).errors).toEqual(["t1/F W14", "t1/G W14"]);
    expect(workIssues([t("t1", into("F", "t2/E"))], false).errors).toEqual([]);
  });

  it("W4: a cycle of parent links is an error on each record of the cycle, with one text", () => {
    const { raw } = check(t("t1", rec("A", { parent: "B" }), rec("B", { parent: "A" })));
    const cycle = raw.errors.filter((issue) => issue.rule === "W4");
    expect(cycle.map((issue) => issue.doc)).toEqual(["items/A", "items/B"]);
    expect(cycle.map((issue) => issue.message)).toEqual(["The parent links make a cycle: A -> B -> A.", "The parent links make a cycle: A -> B -> A."]);
  });

  it("W5: a blocks link between an item and its epic, in each direction, is an error", () => {
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", deps: ["E"], layer: "ui" }))).errors).toEqual(["t1/A W5"]);
    expect(check(t("t1", epic("E", { deps: ["A"] }), rec("A", { parent: "E", layer: "ui" }))).errors).toEqual(["t1/E W5"]);
  });

  it("W6: a closed epic with an open child is an error on the epic and on the child", () => {
    expect(check(t("t1", epic("E", { status: "done" }), rec("A", { parent: "E" }))).errors).toEqual(["t1/E W6", "t1/A W6"]);
    expect(check(t("t1", epic("E", { status: "done" }), rec("A", { parent: "E", status: "done" }))).errors).toEqual([]);
  });

  it("W7: a replacement that names nothing, a replacement chain with a cycle, and an idea that does not exist are errors", () => {
    expect(check(t("t1", rec("A", { status: "dropped", replacedBy: ["Z"] }))).errors).toEqual(["t1/A W7"]);
    expect(check(t("t1", rec("A", { status: "dropped", replacedBy: ["B"] }), rec("B", { status: "dropped", replacedBy: ["A"] }))).errors).toEqual(["t1/A W7", "t1/B W7"]);
    expect(check(t("t1", rec("A", { status: "dropped", replacedBy: ["idea:t2/I"] }))).errors).toEqual(["t1/A W7"]);
    expect(check(t("t1", rec("A", { status: "dropped", replacedBy: ["idea:t2/I"] })), { tracker: "t2", items: [], ideas: ["I"] }).errors).toEqual([]);
    expect(check(t("t1", rec("A", { parts: [{ id: "p1", title: "One", state: "dropped", replacedBy: ["Z"] }] }))).errors).toEqual(["t1/A W7"]);
    expect(check(t("t1", rec("A", { status: "dropped", replacedBy: ["t2/B"] })), t("t2", rec("B"))).errors).toEqual([]);
  });

  it("W8: an entry of relates that is the record, a repeat or no record is an error", () => {
    expect(check(t("t1", rec("A", { relates: ["A"] }))).errors).toEqual(["t1/A W8"]);
    expect(check(t("t1", rec("A", { relates: ["B", "t1/B"] }), rec("B"))).errors).toEqual(["t1/A W8"]);
    expect(check(t("t1", rec("A", { relates: ["Z"] }))).errors).toEqual(["t1/A W8"]);
    expect(check(t("t1", rec("A", { relates: ["t2/B"] })), t("t2", rec("B"))).errors).toEqual([]);
  });

  it("W9: an open item and an open epic with no parent give a warning, and a closed record gives none", () => {
    expect(check(t("t1", rec("A", { serves: [] }))).warnings).toEqual(["t1/A W9"]);
    expect(check(t("t1", rec("A", { serves: [], goal: "G1" }))).warnings).toEqual([]);
    expect(check(t("t1", rec("A", { serves: [], status: "done" }))).warnings).toEqual([]);
    expect(check(t("t1", epic("E", { serves: [] }), rec("A", { parent: "E", layer: "ui" }))).warnings).toEqual(["t1/E W9"]);
  });

  it("W10: an open epic with no open child gives a warning", () => {
    expect(check(t("t1", epic("E"))).warnings).toEqual(["t1/E W10"]);
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", status: "done" }))).warnings).toEqual(["t1/E W10"]);
  });

  it("W11: an open record that names a replaced record gives a warning with the end of the chain", () => {
    const { raw } = check(t("t1", rec("A", { deps: ["D"] }), rec("D", { status: "dropped", replacedBy: ["t2/N"] })), t("t2", rec("N")));
    expect(ruleList(raw.warnings)).toEqual(["t1/A W11"]);
    expect(raw.warnings[0]?.message).toContain("replaced by t2/N");
  });

  it("W12: relates and a link of another kind between the same two records give a warning", () => {
    expect(check(t("t1", rec("A", { relates: ["B"], deps: ["B"] }), rec("B"))).warnings).toEqual(["t1/A W12"]);
    expect(check(t("t1", rec("A", { relates: ["B"] }), rec("B", { deps: ["A"] }))).warnings).toEqual(["t1/A W12"]);
  });

  it("W13: an old name of a link field gives a warning that the check only counts", () => {
    const { raw } = check(t("t1", rec("A", { related: ["E"] })));
    expect(ruleList(raw.warnings)).toEqual(["t1/A W13"]);
    expect(raw.warnings.every((issue) => COUNT_ONLY_RULES.has(issue.rule))).toBe(true);
  });

  it("A1: an open item with points and no acceptance gives a warning", () => {
    expect(check(t("t1", rec("A", { acceptance: undefined }))).warnings).toEqual(["t1/A A1"]);
    expect(check(t("t1", rec("A", { acceptance: undefined, status: "done" }))).warnings).toEqual([]);
  });

  it("A2: an open epic with no acceptance gives a warning", () => {
    expect(check(t("t1", epic("E", { acceptance: undefined }), rec("A", { parent: "E", layer: "ui" }))).warnings).toEqual(["t1/E A2"]);
  });

  it("V1: an open epic whose open children all have one layer that is not ui or slice gives a warning", () => {
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", layer: "data" }), rec("B", { parent: "E", layer: "data" }))).warnings).toEqual(["t1/E V1"]);
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", layer: "data" }))).warnings).toEqual(["t1/E V1"]);
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", layer: "data" }), rec("B", { parent: "E", layer: "tests" }))).warnings).toEqual([]);
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", layer: "slice" }), rec("B", { parent: "E", layer: "slice" }))).warnings).toEqual([]);
    // A child with no layer does not tell the layer of the open work.
    expect(check(t("t1", epic("E"), rec("A", { parent: "E", layer: "data" }), rec("B", { parent: "E" }))).warnings).toEqual([]);
  });

  it("B1: points outside the band of the size give a warning", () => {
    expect(check(t("t1", rec("A", { size: "S", points: 5 }))).warnings).toEqual(["t1/A B1"]);
    expect(check(t("t1", rec("A", { size: "XS", points: 2 }))).warnings).toEqual(["t1/A B1"]);
    for (const [size, points] of [["XS", 1], ["S", 1], ["S", 2], ["M", 3], ["M", 5], ["L", 8], ["XL", 13]] as const) {
      expect(check(t("t1", rec("A", { size, points }))).warnings, `${size} ${points}`).toEqual([]);
    }
  });

  it("N1: an open item with no points gives a warning that the check only counts", () => {
    const { raw } = check(t("t1", rec("A", { points: undefined })));
    expect(ruleList(raw.warnings)).toEqual(["t1/A N1"]);
    expect(raw.warnings.every((issue) => COUNT_ONLY_RULES.has(issue.rule))).toBe(true);
  });
});

describe("the words of a store", () => {
  const words = statusWords({ dropped: ["binned"], blocked: ["on ice"] });

  it("reads the words of the store in the rules", () => {
    expect(fieldRules({ status: "binned", replacedBy: ["B"] })).toEqual(["W7"]);
    expect(workFieldProblems({ title: "T", status: "binned", replacedBy: ["B"] }, words)).toEqual([]);
    expect(readItem({ id: "A", data: { title: "A", status: "on-ice" } }, { words }).status).toBe("blocked");
    expect(readItem({ id: "A", data: { title: "A", status: "on-ice" } }).status).toBe("later");
  });
});
