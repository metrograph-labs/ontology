import { CatalogSchema } from "@procedures/datastore";
import { CATALOG_OF_CATALOG } from "@procedures/datastore/catalog";
import type { Catalog, ColumnRecord, LinkRecord, LinkSide, Stamp, TableRecord } from "@procedures/datastore/catalog";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DATASTORE, datastoreRecordJsonSchemas } from "./datastore.ts";
import type { CatalogCollection } from "./datastore.ts";
import { generateAll } from "./generate.ts";
import { spineRegistry } from "./spine.ts";

// Each list names each field of a type of the datastore. The typecheck fails when a field is missing or is too much,
// and the drift test below fails when the add-on and a list are not the same.
const TYPE_FIELDS = {
  tables: {
    id: true,
    dropped: true,
    by: true,
    at: true,
    changed: true,
    name: true,
    title: true,
    kind: true,
    stored: true,
    link: true,
    query: true,
  } satisfies Record<keyof TableRecord, true>,
  columns: {
    id: true,
    dropped: true,
    by: true,
    at: true,
    changed: true,
    table: true,
    name: true,
    stored: true,
    type: true,
    order: true,
    required: true,
    link: true,
    side: true,
    result: true,
    program: true,
  } satisfies Record<keyof ColumnRecord, true>,
  links: {
    id: true,
    dropped: true,
    by: true,
    at: true,
    changed: true,
    cardinality: true,
    left: true,
    right: true,
    onDelete: true,
  } satisfies Record<keyof LinkRecord, true>,
};
const SIDE_FIELDS = { table: true, name: true } satisfies Record<keyof LinkSide, true>;
const STAMP_FIELDS = { by: true, at: true } satisfies Record<keyof Stamp, true>;
const CATALOG_FIELDS = { workspace: true, tables: true, columns: true, links: true } satisfies Record<keyof Catalog, true>;

interface ObjectJson {
  readonly properties: Record<string, unknown>;
}

/** The JSON Schema with no description and no `$schema`, because only the form of a record is compared. */
const formOf = (schema: unknown): unknown =>
  JSON.parse(JSON.stringify(schema, (key, value: unknown) => (key === "$schema" || (key === "description" && typeof value === "string") ? undefined : value)));

const theirs = z.toJSONSchema(CatalogSchema) as unknown as ObjectJson;
const theirRecord = (collection: CatalogCollection): ObjectJson => (theirs.properties[collection] as { readonly items: ObjectJson }).items;
const ourRecord = (collection: CatalogCollection): ObjectJson => datastoreRecordJsonSchemas()[collection] as unknown as ObjectJson;

const fieldsOf = (schema: unknown): string[] => Object.keys((schema as ObjectJson).properties).sort();

const COLLECTIONS = ["tables", "columns", "links"] as const;

describe("the drift test of the add-on and the datastore", () => {
  it("finds the same collections in a catalog", () => {
    expect(Object.keys(theirs.properties).sort()).toEqual(Object.keys(CATALOG_FIELDS).sort());
    expect(["workspace", ...Object.keys(datastoreRecordJsonSchemas())].sort()).toEqual(Object.keys(CATALOG_FIELDS).sort());
  });

  it.each(COLLECTIONS)("finds each field of a record of %s in the type and in the add-on", (collection) => {
    expect(fieldsOf(ourRecord(collection))).toEqual(Object.keys(TYPE_FIELDS[collection]).sort());
  });

  it("finds each field of a link side and of a stamp", () => {
    const properties = ourRecord("links").properties;
    for (const side of ["left", "right"]) expect(fieldsOf(properties[side])).toEqual(Object.keys(SIDE_FIELDS).sort());
    expect(fieldsOf(properties["changed"])).toEqual(Object.keys(STAMP_FIELDS).sort());
  });

  it.each(COLLECTIONS)("finds the JSON Schema of a record of %s the same as the schema of the datastore", (collection) => {
    expect(formOf(ourRecord(collection))).toEqual(formOf(theirRecord(collection)));
  });

  it.each([
    ["table", "tables"],
    ["column", "columns"],
    ["link", "links"],
  ] as const)("gives the kind %s each field of its record", (kind, collection) => {
    const attributes = Object.keys(spineRegistry(DATASTORE).kinds.get(kind)?.attributes ?? {});
    const fields = Object.keys(TYPE_FIELDS[collection])
      .filter((field) => field !== "id")
      .map((field) => (kind === "table" && field === "kind" ? "table_kind" : field));
    expect(attributes.sort()).toEqual(fields.sort());
  });

  it.each(["store", "index"])("gives the kind %s no attributes, because no record of a catalog holds it", (kind) => {
    expect(spineRegistry(DATASTORE).kinds.get(kind)?.attributes).toEqual({});
  });
});

describe("the registry with the add-on", () => {
  const registry = spineRegistry(DATASTORE);

  /** The records of the catalog of the catalog as entities. */
  const entities = [
    ...CATALOG_OF_CATALOG.tables.map(({ id, kind, ...attrs }) => ({ id: `datastore.${id}`, kind: "table", attrs: { ...attrs, table_kind: kind } })),
    ...CATALOG_OF_CATALOG.columns.map(({ id, ...attrs }) => ({ id: `datastore.${id}`, kind: "column", attrs })),
    ...CATALOG_OF_CATALOG.links.map(({ id, ...attrs }) => ({ id: `datastore.${id}`, kind: "link", attrs })),
  ];

  it("accepts each record of the catalog of the datastore as an entity", () => {
    expect(entities.length).toBeGreaterThan(20);
    for (const entity of entities) expect(registry.validateEntity(entity).kind).toBe(entity.kind);
  });

  it("refuses a record with a field that the datastore does not have", () => {
    const [first] = entities;
    expect(() => registry.validateEntity({ ...first, attrs: { ...first?.attrs, colour: "red" } })).toThrow(/colour/);
  });

  it("makes a view a table, with only the two kinds of a view", () => {
    expect(registry.isSubkindOf("view", "table")).toBe(true);
    const view = { id: "lib.open-loans", kind: "view", attrs: { name: "open", title: "Open", stored: "open", table_kind: "view" } };
    expect(registry.validateEntity(view).kind).toBe("view");
    expect(() => registry.validateEntity({ ...view, attrs: { ...view.attrs, table_kind: "join" } })).toThrow(/table_kind/);
  });

  it("relates the records, with one edge for each side of a link to the same table", () => {
    const kinds: Record<string, string> = { "s.a": "store", "t.a": "table", "v.a": "view", "c.a": "column", "c.b": "column", "l.a": "link", "i.a": "index" };
    const kindOf = (id: string): string | undefined => kinds[id];
    const edge = (from: string, type: string, to: string, qualifiers = {}) => registry.validateEdge({ from, type, to, qualifiers }, kindOf);
    edge("s.a", "holds-table", "v.a");
    edge("s.a", "holds-link", "l.a");
    edge("t.a", "has-column", "c.a");
    edge("t.a", "has-index", "i.a");
    edge("i.a", "indexes-column", "c.a");
    edge("c.a", "refers-through", "l.a");
    edge("l.a", "owns-join-table", "t.a");
    edge("v.a", "reads-record", "c.a");
    edge("c.b", "reads-record", "c.a");
    expect(edge("l.a", "joins-table", "t.a", { side: "left" }).id).not.toBe(edge("l.a", "joins-table", "t.a", { side: "right" }).id);
    expect(() => edge("c.a", "reads-record", "t.a")).toThrow(/pair column to table/);
  });

  it("lets a second add-on use the kinds table and view, and refuses a second declaration of them", () => {
    const tracker = {
      kinds: [{ name: "report", parent: "entity", mode: "information", description: "A report.", attributes: {} }],
      relations: [{ name: "shows", description: "A report shows a table.", from: ["report"], to: ["table"] }],
    } as const;
    const kindOf = (id: string): string | undefined => ({ "r.a": "report", "v.a": "view" })[id];
    expect(spineRegistry(DATASTORE, tracker).validateEdge({ from: "r.a", type: "shows", to: "v.a" }, kindOf).type).toBe("shows");
    for (const name of ["table", "view"]) {
      const again = { kinds: [{ name, parent: "entity", mode: "information", description: "Again.", attributes: {} }], relations: [] } as const;
      expect(() => spineRegistry(DATASTORE, again)).toThrow(`duplicate kind: ${name}`);
    }
  });

  it("gives the generated files of the stores", () => {
    const files = generateAll(registry);
    for (const name of ["store", "table", "view", "column", "link", "index"]) expect(files["duckdb.sql"]).toContain(`VIEW v_${name} AS`);
  });

  it("keeps the core free of the add-on", () => {
    expect(spineRegistry().kinds.has("table")).toBe(false);
  });
});
