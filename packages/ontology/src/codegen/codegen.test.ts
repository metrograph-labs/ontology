import { quantitySchema } from "@mark1russell7/quantity/schema";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Registry } from "../registry.ts";
import { spineRegistry } from "../spine.ts";
import { columnShape, takesNoValue } from "./columns.ts";
import { generateDuckDbDdl } from "./duckdb.ts";
import { DEFAULT_HEADER } from "./header.ts";
import { generateJsonSchemas, registryJson } from "./jsonschema.ts";
import { generateSqliteDdl } from "./sqlite.ts";

// A small add-on with a quantity, a list of text and a relation kind
const ledger = () =>
  spineRegistry({
    kinds: [
      {
        name: "payment",
        parent: "entity",
        mode: "occurrent",
        description: "",
        attributes: { amount: quantitySchema("money").optional(), aliases: z.array(z.string()).optional() },
      },
    ],
    relations: [{ name: "paid-for", description: "", from: ["payment"], to: ["entity"] }],
  });

describe("columnShape", () => {
  it("gives the column shape of a schema through its wrappers", () => {
    expect(columnShape(z.string())).toEqual({ kind: "text" });
    expect(columnShape(z.iso.datetime({ offset: true }).optional())).toEqual({ kind: "text" });
    expect(columnShape(z.enum(["a", "b"]))).toEqual({ kind: "text" });
    expect(columnShape(z.number().optional())).toEqual({ kind: "number" });
    expect(columnShape(z.boolean().default(false))).toEqual({ kind: "boolean" });
    expect(columnShape(z.array(z.string()).optional())).toEqual({ kind: "array", element: "text" });
    expect(columnShape(z.array(z.number()))).toEqual({ kind: "array", element: "number" });
    expect(columnShape(z.array(z.boolean()))).toEqual({ kind: "array", element: "json" });
    expect(columnShape(z.union([z.number(), z.string()]))).toEqual({ kind: "json" });
    expect(columnShape(z.record(z.string(), z.unknown()))).toEqual({ kind: "json" });
    expect(columnShape(quantitySchema("money").optional())).toEqual({ kind: "quantity" });
  });
});

describe("the DuckDB generator", () => {
  it("gives the tables and a view for each kind, with the subkinds of the kind", () => {
    const ddl = generateDuckDbDdl(ledger());
    expect(ddl.startsWith(`${DEFAULT_HEADER}\n`)).toBe(true);
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS entities");
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS edges");
    expect(ddl).toContain("CREATE OR REPLACE VIEW v_payment AS");
    expect(ddl).toContain("CREATE OR REPLACE VIEW v_paid_for AS");
    expect(ddl).toContain(`attrs->>'name' AS "name"`);
    expect(ddl).toContain(`CAST(attrs->'aliases' AS VARCHAR[]) AS "aliases"`);
    // SQL reserves the names of the two ends of a relation
    expect(ddl).toContain(`attrs->>'from' AS "from"`);
    expect(ddl).toContain("envelope->>'scope' AS envelope_scope");
    expect(ddl).toMatch(/v_entity AS[\s\S]*WHERE kind IN \('about', 'claim', 'classified-as'/);
  });

  it("gives a quantity a number column that a query can add, and its unit in the next column", () => {
    const ddl = generateDuckDbDdl(ledger());
    expect(ddl).toContain(`TRY_CAST(attrs->'amount'->>'value' AS DOUBLE) AS "amount"`);
    expect(ddl).toContain(`attrs->'amount'->>'unit' AS "amount_unit"`);
  });

  it("gives no column to an attribute that refuses each value", () => {
    const noValue = z.never().optional();
    expect([z.never(), noValue, z.string().optional(), z.unknown()].map(takesNoValue)).toEqual([true, true, false, false]);
    // A kind refuses the attribute name of its parent: its view has no column of it, and the view of the parent keeps it
    const ddl = generateDuckDbDdl(
      spineRegistry({ kinds: [{ name: "stamp", parent: "entity", mode: "occurrent", description: "", attributes: { name: noValue, code: z.string() } }], relations: [] }),
    );
    const view = (name: string): string => ddl.slice(ddl.indexOf(`VIEW v_${name} AS`), ddl.indexOf("FROM entities", ddl.indexOf(`VIEW v_${name} AS`)));
    expect(view("stamp")).toContain(`attrs->>'code' AS "code"`);
    expect(view("stamp")).not.toContain('AS "name"');
    expect(view("entity")).toContain(`attrs->>'name' AS "name"`);
  });

  it("gives each view column one time", () => {
    for (const view of generateDuckDbDdl(ledger()).split("CREATE OR REPLACE VIEW ").slice(1)) {
      const name = view.slice(0, view.indexOf(" "));
      // An alias is a lower-case name. The upper-case words after AS in a CAST are SQL types
      const aliases = [...view.matchAll(/ AS "?([a-z][a-z0-9_]*)"?/g)].map((match) => match[1]);
      const twice = [...new Set(aliases.filter((alias, at) => aliases.indexOf(alias) !== at))];
      expect(twice, `${name} has two columns with the same name: ${twice.join(", ")}`).toEqual([]);
    }
  });

  it("refuses an attribute with the name of a fixed view column", () => {
    const colliding = new Registry({
      kinds: [
        { name: "entity", parent: null, mode: "top", description: "", attributes: {} },
        {
          name: "bad",
          parent: "entity",
          mode: "continuant",
          description: "",
          attributes: { envelope_scope: z.string().optional() },
        },
      ],
      relations: [],
    });
    expect(() => generateDuckDbDdl(colliding)).toThrow(/attribute envelope_scope has the name of a fixed view column/);
  });

  it("gives an attribute with the name of an envelope field its own column", () => {
    const registry = new Registry({
      kinds: [
        { name: "entity", parent: null, mode: "top", description: "", attributes: {} },
        { name: "rule", parent: "entity", mode: "continuant", description: "", attributes: { scope: z.string().optional() } },
      ],
      relations: [],
    });
    const ddl = generateDuckDbDdl(registry);
    expect(ddl).toContain(`attrs->>'scope' AS "scope"`);
    expect(ddl).toContain("envelope->>'scope' AS envelope_scope");
  });

  it("refuses an attribute with the name of the unit column of a quantity", () => {
    const colliding = new Registry({
      kinds: [
        {
          name: "entity",
          parent: null,
          mode: "top",
          description: "",
          attributes: { cost: quantitySchema("money"), cost_unit: z.string() },
        },
      ],
      relations: [],
    });
    expect(() => generateDuckDbDdl(colliding)).toThrow(/two view columns named cost_unit/);
  });

  it("writes the header of the options", () => {
    expect(generateDuckDbDdl(ledger(), { header: "-- my header" }).startsWith("-- my header\n")).toBe(true);
    expect(generateSqliteDdl(ledger(), { header: "-- my header" }).startsWith("-- my header\n")).toBe(true);
  });
});

describe("the SQLite generator", () => {
  it("gives the tables with the key of a relation", () => {
    const ddl = generateSqliteDdl(ledger());
    expect(ddl).toContain("CREATE TABLE IF NOT EXISTS entities");
    // A symmetric relation is two rows with one id
    expect(ddl).toContain("PRIMARY KEY (id, from_id)");
  });
});

describe("the JSON Schema generator", () => {
  it("gives the schemas of an entity, an edge and the full attributes of each kind", () => {
    const schemas = generateJsonSchemas(ledger());
    expect(Object.keys(schemas.entity["properties"] as object)).toContain("id");
    const payment = schemas.kinds["payment"] as { properties: Record<string, unknown> };
    expect(Object.keys(payment.properties)).toEqual(expect.arrayContaining(["name", "amount", "aliases"]));
  });

  it("gives the pairs of ends of a relation kind in the registry as data", () => {
    const relations = registryJson(spineRegistry({ kinds: [], relations: [], extensions: [{ relation: "about", from: ["concept"], to: ["claim"] }] })).relations;
    const about = relations.find((relation) => relation.name === "about");
    expect(about?.ends).toEqual([{ from: ["concept"], to: ["claim"] }]);
    expect(relations.find((relation) => relation.name === "has-facet")).not.toHaveProperty("ends");
  });

  it("gives the attributes of the facets of a kind in the registry as data", () => {
    const claim = registryJson(spineRegistry()).kinds.find((kind) => kind.name === "claim");
    expect(claim?.facets).toEqual(["evidenced", "quantified"]);
    expect(Object.keys((claim?.attributes as { properties: object }).properties)).toEqual(
      expect.arrayContaining(["statement", "evidence_grade", "quantity"]),
    );
  });
  it("gives each requirement of a kind as an if and a then, in the kind and in each subkind", () => {
    const requirement = { description: "a planned payment has an amount", when: { state: "planned" }, then: ["amount"] };
    const registry = spineRegistry({
      kinds: [
        {
          name: "payment",
          parent: "entity",
          mode: "occurrent",
          description: "",
          attributes: { state: z.string(), amount: z.number().optional() },
          requirements: [requirement],
        },
        { name: "refund", parent: "payment", mode: "occurrent", description: "", attributes: {} },
      ],
      relations: [],
    });
    const rule = {
      description: "a planned payment has an amount",
      if: { properties: { state: { const: "planned" } }, required: ["state"] },
      then: { required: ["amount"] },
    };
    const schemas = generateJsonSchemas(registry);
    expect(schemas.kinds["payment"]?.["allOf"]).toEqual([rule]);
    expect(schemas.kinds["refund"]?.["allOf"]).toEqual([rule]);
    expect(schemas.kinds["entity"]?.["allOf"]).toBeUndefined();
    const kinds = registryJson(registry).kinds;
    expect(kinds.find((kind) => kind.name === "payment")?.requirements).toEqual([requirement]);
    expect(kinds.find((kind) => kind.name === "refund")?.requirements).toBeUndefined();
  });
});
