import { RegistryError, rangeMeets } from "@mark1russell7/ontology";
import { describe, expect, it } from "vitest";
import { CHOICES, CLASH, LIBRARY, SYSTEMS } from "./add-ons.ts";
import type { ClaimFields } from "./model.ts";
import { arcsOf, build, checkClaim, kindDetail, storeText, touches, treeRows } from "./model.ts";

const registryOf = (...addOns: Parameters<typeof build>[0]) => {
  const built = build(addOns);
  if (!built.ok) throw new RegistryError(built.reason);
  return built.registry;
};
const library = registryOf(LIBRARY);
const both = registryOf(LIBRARY, SYSTEMS);

describe("build", () => {
  it("accepts each choice of the page, but not the add-on with an error", () => {
    expect(CHOICES.filter((choice) => !build(choice.addOns).ok).map((choice) => choice.value)).toEqual(["clash"]);
  });

  it("gives the reason of the registry", () => {
    expect(build([CLASH])).toEqual({ ok: false, reason: "duplicate kind: claim" });
  });
});

describe("treeRows", () => {
  it("shows each kind one time, below its parent", () => {
    const rows = treeRows(both);
    expect(rows.map((row) => row.name).sort()).toEqual([...both.kinds.keys()].sort());
    const depth = new Map<string | null, number>([[null, -1]]);
    for (const row of rows) {
      expect(row.depth).toBe((depth.get(row.parent) as number) + 1);
      depth.set(row.name, row.depth);
    }
  });

  it("puts the relation kinds last, and marks the kinds of an add-on", () => {
    const rows = treeRows(library);
    const first = rows.findIndex((row) => row.relation);
    expect(rows.slice(first).every((row) => row.relation)).toBe(true);
    expect(rows.filter((row) => row.added).map((row) => row.name)).toEqual(["book", "person", "loan", "written-by", "cites"]);
  });
});

describe("arcsOf", () => {
  it("gives one arc for each pair of kinds, with each relation kind of the pair", () => {
    const arcs = arcsOf(library);
    expect(arcs).toContainEqual({ from: "book", to: "concept", relations: ["classified-as", "instance-of"] });
    expect(arcs).toContainEqual({ from: "book", to: "person", relations: ["written-by"] });
    expect(new Set(arcs.map((arc) => `${arc.from} ${arc.to}`)).size).toBe(arcs.length);
  });

  it("touches its two ends and its relation kinds", () => {
    const arc = { from: "book", to: "person", relations: ["written-by"] };
    expect(["book", "person", "written-by", "claim"].map((name) => touches(arc, name))).toEqual([true, true, true, false]);
  });
});

describe("kindDetail", () => {
  it("tells the origin of each attribute, and if the attribute is necessary", () => {
    const { attributes, path } = kindDetail(both, "setting");
    expect(path).toEqual(["entity", "setting"]);
    expect(attributes).toContainEqual({ name: "name", type: "text", required: false, origin: "entity" });
    expect(attributes).toContainEqual({ name: "evidence_grade", type: "text", required: false, origin: "facet evidenced" });
    expect(attributes).toContainEqual({ name: "default_value", type: "text", required: true, origin: "setting" });
  });

  it("names an amount and a list", () => {
    expect(kindDetail(both, "machine").attributes.map((attribute) => attribute.type)).toEqual(["text", "text", "list of text", "amount with a unit"]);
  });

  it("gives the relations of a kind also from the kinds above it, and the rules", () => {
    const loan = kindDetail(both, "loan");
    expect(loan.links).toEqual([{ relation: "about", from: "claim", to: "entity" }]);
    expect(loan.rules).toEqual(["an ended loan has the date of its end"]);
  });

  it("gives only its own ends for a relation kind", () => {
    expect(kindDetail(both, "runs-on").links).toEqual([{ relation: "runs-on", from: "program", to: "machine" }]);
  });
});

describe("storeText", () => {
  it("gives the DuckDB view of each kind, and only that view", () => {
    for (const kind of both.kinds.keys()) {
      const text = storeText(both, "duckdb", kind);
      expect(text.match(/CREATE /g)).toHaveLength(1);
      expect(text).toContain(`VIEW v_${kind.replaceAll("-", "_")} AS`);
      expect(text.endsWith(");\n")).toBe(true);
    }
    expect(storeText(both, "duckdb", "machine")).toContain('"memory_unit"');
  });

  it("gives the JSON Schema of a kind with its rules", () => {
    const schema = JSON.parse(storeText(library, "jsonschema", "loan"));
    expect(schema.allOf[0].then).toEqual({ required: ["ended_on"] });
  });

  it("gives the full file with no kind, and always for SQLite", () => {
    expect(storeText(library, "duckdb")).toContain("CREATE TABLE IF NOT EXISTS entities");
    expect(Object.keys(JSON.parse(storeText(library, "jsonschema")))).toEqual(["entity", "edge", "kinds"]);
    expect(storeText(library, "sqlite", "book")).toBe(storeText(library, "sqlite"));
  });
});

describe("checkClaim", () => {
  const fields: ClaimFields = { statement: "The limit is 30 seconds.", verdict: "supported", system: "app.server", range: ">=2.1 <3", architecture: "", versions: "1.9, 2 2.4,3" };

  it("accepts a correct claim, and compares each version with the range", () => {
    const check = checkClaim(library, fields);
    expect(check.problems).toEqual([]);
    expect(check.meets).toEqual(["1.9", "2", "2.4", "3"].map((version) => ({ version, result: rangeMeets(">=2.1 <3", version) })));
    expect(check.meets.map((meets) => meets.result)).toEqual(["none", "some", "all", "none"]);
  });

  it("adds the condition of the architecture only when the field has a text", () => {
    expect(checkClaim(library, fields).record.attrs["conditions"]).toHaveLength(1);
    expect(checkClaim(library, { ...fields, architecture: "arm64" }).record.attrs["conditions"]).toContainEqual({ architecture: "arm64" });
  });

  it.each([
    ["an empty range", { range: "" }, "range"],
    ["a range with no version in it", { range: ">=3 <2" }, "range"],
    ["a range that the reader did not complete", { range: ">=" }, "range"],
    ["an id with one name", { system: "server" }, "system"],
  ])("names the field of %s", (_, change, path) => {
    const check = checkClaim(library, { ...fields, ...change });
    expect(check.problems.map((problem) => problem.path)).toEqual([path]);
    expect(check.meets).toHaveLength(path === "range" ? 0 : 4);
  });

  it("tells a text that is not a version, and does not throw", () => {
    expect(checkClaim(library, { ...fields, versions: "2.4, next" }).meets).toEqual([
      { version: "2.4", result: "all" },
      { version: "next", result: "not a version" },
    ]);
  });
});
