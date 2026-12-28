import { seedOf } from "@mark1russell7/rigor-generators";
import { CatalogSchema } from "@procedures/datastore";
import { CATALOG_OF_CATALOG } from "@procedures/datastore/catalog";
import type {
  Catalog,
  ColumnRecord,
  ContainerRecord,
  FeatureRecord,
  FieldRecord,
  IndexRecord,
  KeyRecord,
  LinkRecord,
  NamespaceRecord,
  RelationRecord,
  RuleRecord,
  TableRecord,
} from "@procedures/datastore/catalog";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DATASTORE, datastoreRecordJsonSchemas } from "./datastore.ts";
import type { CatalogCollection } from "./datastore.ts";
import { generateAll } from "./generate.ts";
import { RegistryError } from "./registry.ts";
import { spineRegistry } from "./spine.ts";

const stamp = { by: "ada", at: "2026-12-28T00:00:00Z" };
const common = { dropped: true, ...stamp, changed: stamp } as const;
const valueType = { type: "array", format: "list", items: { type: "array", items: { type: "string", format: "date" } } } as const;
const side = { table: "tbl-aaaaaaaaaa", name: "loans" };
const relationSide = { container: "ctr-aaaaaaaaaa", part: "fld-aaaaaaaaaa" };

/**
 * One record of each collection, with each field of its type in the datastore. The typecheck fails when a field is missing
 * or is too much. The drift test fails when the add-on and a record do not have the same fields.
 */
const FULL = {
  tables: {
    id: "tbl-aaaaaaaaaa",
    name: "loans",
    title: "Loans",
    kind: "kept-view",
    stored: "loans",
    namespace: "nsp-aaaaaaaaaa",
    link: "lnk-aaaaaaaaaa",
    query: { from: "tbl-bbbbbbbbbb" },
    ...common,
  } satisfies Required<TableRecord>,
  columns: {
    id: "col-aaaaaaaaaa",
    table: "tbl-aaaaaaaaaa",
    name: "book",
    stored: "book",
    type: "ref",
    order: 1.5,
    required: true,
    link: "lnk-aaaaaaaaaa",
    side: "left",
    result: "text",
    program: { op: "sum" },
    ...common,
  } satisfies Required<ColumnRecord>,
  links: {
    id: "lnk-aaaaaaaaaa",
    cardinality: "one-to-many",
    left: side,
    right: side,
    onDelete: "refuse",
    ...common,
  } satisfies Required<LinkRecord>,
  namespaces: { id: "nsp-aaaaaaaaaa", name: "sales", stored: "sales", ...common } satisfies Required<NamespaceRecord>,
  containers: {
    id: "ctr-aaaaaaaaaa",
    namespace: "nsp-aaaaaaaaaa",
    shape: "document",
    name: "orders",
    title: "Orders",
    stored: "orders",
    timeLimit: { seconds: 60, field: "fld-aaaaaaaaaa" },
    sizeLimit: { bytes: 1024, records: 10 },
    timeField: "fld-aaaaaaaaaa",
    keyPattern: "^a",
    valueType,
    types: ["image/*"],
    maxBytes: 1024,
    versions: 2,
    summarySteps: [{ seconds: 60, keptSeconds: 3600 }],
    ...common,
  } satisfies Required<ContainerRecord>,
  fields: {
    id: "fld-aaaaaaaaaa",
    container: "ctr-aaaaaaaaaa",
    parent: "fld-bbbbbbbbbb",
    kind: "operation",
    name: "total",
    stored: "total",
    value: valueType,
    of: "fld-cccccccccc",
    operation: "query",
    order: 1,
    required: true,
    ...common,
  } satisfies Required<FieldRecord>,
  keys: {
    id: "key-aaaaaaaaaa",
    container: "ctr-aaaaaaaaaa",
    name: "number",
    fields: ["fld-aaaaaaaaaa"],
    primary: true,
    ...common,
  } satisfies Required<KeyRecord>,
  indexes: {
    id: "idx-aaaaaaaaaa",
    container: "ctr-aaaaaaaaaa",
    name: "near",
    fields: ["fld-aaaaaaaaaa"],
    kind: "vector",
    model: { name: "small", dimensions: 384 },
    ...common,
  } satisfies Required<IndexRecord>,
  rules: {
    id: "rul-aaaaaaaaaa",
    container: "ctr-aaaaaaaaaa",
    name: "positive",
    field: "fld-aaaaaaaaaa",
    schema: { type: "number", minimum: 0 },
    ...common,
  } satisfies Required<RuleRecord>,
  relations: {
    id: "rel-aaaaaaaaaa",
    name: "bought",
    left: relationSide,
    right: relationSide,
    via: "fld-aaaaaaaaaa",
    cardinality: "many-to-many",
    ...common,
  } satisfies Required<RelationRecord>,
  features: {
    id: "fea-aaaaaaaaaa",
    kind: "sequence",
    container: "tbl-aaaaaaaaaa",
    name: "numbers",
    stored: "numbers",
    dialect: "sqlite",
    text: "CREATE",
    head: "VIRTUAL",
    options: "NOT ENFORCED",
    type: "bigint",
    kept: true,
    unique: true,
    where: "total > 0",
    event: "AFTER INSERT",
    sequence: { start: "1", step: "-1", least: "0", most: "99", cache: "20", cycle: true },
    routine: "function",
    arguments: "integer",
    position: 0,
    ...common,
  } satisfies Required<FeatureRecord>,
};
const CATALOG_FIELDS = {
  workspace: true,
  tables: true,
  columns: true,
  links: true,
  namespaces: true,
  containers: true,
  fields: true,
  keys: true,
  indexes: true,
  rules: true,
  relations: true,
  features: true,
} satisfies Record<keyof Catalog, true>;

/** The kind of the records of each collection, and the attribute that has the field `kind` of a record. */
const KIND_OF: Readonly<Record<CatalogCollection, readonly [kind: string, attribute?: string]>> = {
  tables: ["table", "table_kind"],
  columns: ["column"],
  links: ["link"],
  namespaces: ["namespace"],
  containers: ["container"],
  fields: ["field", "field_kind"],
  keys: ["key"],
  indexes: ["index", "index_kind"],
  rules: ["rule"],
  relations: ["container-relation"],
  features: ["feature", "feature_kind"],
};
const COLLECTIONS = Object.keys(FULL) as CatalogCollection[];

interface ObjectJson {
  readonly properties: Record<string, unknown>;
  readonly $defs?: Record<string, unknown>;
}

/**
 * This function gives a JSON Schema with no description and no `$schema`, because only the form of a record is compared.
 * The definitions of the two sides have different places and names. The first `$ref` to a definition thus gives its content
 * with a number, and each later one gives only the number.
 */
const formOf = (schema: unknown, defs: Record<string, unknown> = {}): unknown => {
  const numbers = new Map<string, number>();
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value !== "object" || value === null) return value;
    const ref = (value as { readonly $ref?: unknown }).$ref;
    if (typeof ref === "string") {
      const known = numbers.get(ref);
      if (known !== undefined) return { definition: known };
      const number = numbers.size;
      numbers.set(ref, number);
      const name = ref.replace("#/$defs/", "");
      if (!(name in defs)) throw new Error(`The schema has no definition ${ref}.`);
      return { definition: number, content: walk(defs[name]) };
    }
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, content]) => key !== "$schema" && key !== "$defs" && !(key === "description" && typeof content === "string"))
        .map(([key, content]) => [key, walk(content)]),
    );
  };
  return walk(JSON.parse(JSON.stringify(schema)));
};

const theirs = z.toJSONSchema(CatalogSchema) as unknown as ObjectJson;
const theirRecord = (collection: CatalogCollection): ObjectJson => (theirs.properties[collection] as { readonly items: ObjectJson }).items;
const ourRecord = (collection: CatalogCollection): ObjectJson => datastoreRecordJsonSchemas()[collection] as unknown as ObjectJson;
const fieldsOf = (schema: ObjectJson): string[] => Object.keys(schema.properties).sort();

const registry = spineRegistry(DATASTORE);

/** This function gives a record of a catalog as an entity of the add-on. */
const entityOf = (collection: CatalogCollection, { id, ...fields }: Record<string, unknown>) => {
  const [kind, attribute = "kind"] = KIND_OF[collection];
  return {
    id: `datastore.${String(id)}`,
    kind,
    attrs: Object.fromEntries(Object.entries(fields).map(([field, value]) => [field === "kind" ? attribute : field, value])),
  };
};

/** This function tells if the add-on accepts a record. An error that is not a refusal of a record goes to the test. */
const weAccept = (collection: CatalogCollection, record: Record<string, unknown>): boolean => {
  try {
    registry.validateEntity(entityOf(collection, record));
    return true;
  } catch (error) {
    if (!(error instanceof z.ZodError || error instanceof RegistryError)) throw error;
    return false;
  }
};
const theyAccept = (collection: CatalogCollection, record: Record<string, unknown>): boolean =>
  CatalogSchema.safeParse({ workspace: "w", tables: [], columns: [], links: [], [collection]: [record] }).success;

/** A place in a record: the names of the fields and the numbers of the items on the way to it. */
type Place = readonly string[];

/** This function gives each place in a value, and the place of one field that no record has in each object. */
const placesOf = (value: unknown, place: Place = []): Place[] => {
  if (typeof value !== "object" || value === null) return [];
  const inner = Object.entries(value).flatMap(([key, content]) => [[...place, key], ...placesOf(content, [...place, key])]);
  return Array.isArray(value) ? inner : [...inner, [...place, "colour"]];
};

/** This function gives a copy of a record with a new value at one place. The value `undefined` removes the field. */
const changeAt = (record: object, place: Place, value: unknown): Record<string, unknown> => {
  const copy = structuredClone(record) as Record<string, unknown>;
  let at = copy;
  for (const key of place.slice(0, -1)) at = at[key] as Record<string, unknown>;
  const last = place.at(-1) ?? "";
  if (value === undefined && !Array.isArray(at)) delete at[last];
  else at[last] = value ?? null;
  return copy;
};

/** The values that a changed field gets: each type of JSON, the edges of the numbers, and a word of some of the lists. */
const VALUES: readonly unknown[] = [null, true, 0, 1, -1, 1.5, "", "12", "x".repeat(41), "table", "view", "event", "one-to-one", "right", "text", "query", "procedure", "integer", [], [""], ["a"], [{ seconds: 1 }], {}, { a: 1 }, { type: "null" }, stamp];

describe("the drift test of the add-on and the datastore", () => {
  it("finds the same collections in a catalog", () => {
    expect(Object.keys(theirs.properties).sort()).toEqual(Object.keys(CATALOG_FIELDS).sort());
    expect(["workspace", ...Object.keys(datastoreRecordJsonSchemas())].sort()).toEqual(Object.keys(CATALOG_FIELDS).sort());
    expect(["workspace", ...COLLECTIONS].sort()).toEqual(Object.keys(CATALOG_FIELDS).sort());
  });

  it.each(COLLECTIONS)("finds each field of a record of %s in the type and in the add-on", (collection) => {
    expect(fieldsOf(ourRecord(collection))).toEqual(Object.keys(FULL[collection]).sort());
  });

  it.each(COLLECTIONS)("finds the JSON Schema of a record of %s the same as the schema of the datastore", (collection) => {
    const ours = ourRecord(collection);
    expect(formOf(ours, ours.$defs)).toEqual(formOf(theirRecord(collection), theirs.$defs));
  });

  it.each(COLLECTIONS)("gives the kind of the records of %s each field of the record", (collection) => {
    const [kind, attribute = "kind"] = KIND_OF[collection];
    const fields = Object.keys(FULL[collection])
      .filter((field) => field !== "id")
      .map((field) => (field === "kind" ? attribute : field));
    expect(Object.keys(registry.kinds.get(kind)?.attributes ?? {}).sort()).toEqual(fields.sort());
  });

  it("gives the kind store no attributes, because no record of a catalog holds a store", () => {
    expect(registry.kinds.get("store")?.attributes).toEqual({});
  });

  it.each(COLLECTIONS)("accepts and refuses the same records of %s as the datastore", (collection) => {
    expect(theyAccept(collection, FULL[collection])).toBe(true);
    expect(weAccept(collection, FULL[collection])).toBe(true);
    const places = placesOf(FULL[collection]).filter(([first]) => first !== "id");
    let accepted = 0;
    let refused = 0;
    fc.assert(
      fc.property(fc.constantFrom(...places), fc.option(fc.constantFrom(...VALUES), { nil: undefined }), (place, value) => {
        const record = changeAt(FULL[collection], place, value);
        const theirAnswer = theyAccept(collection, record);
        if (theirAnswer) accepted += 1;
        else refused += 1;
        expect(weAccept(collection, record)).toBe(theirAnswer);
      }),
      { seed: seedOf("the drift test of the add-on and the datastore"), numRuns: 400 },
    );
    // The property tells nothing when each record gets the same answer
    expect(accepted).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });
});

describe("the registry with the add-on", () => {
  /** The records of the catalog of the catalog as entities. */
  const entities = COLLECTIONS.flatMap((collection) => (CATALOG_OF_CATALOG[collection] ?? []).map((record) => entityOf(collection, { ...record })));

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

  it("relates the records of a store of each other shape", () => {
    const kinds: Record<string, string> = {
      "s.a": "store",
      "n.a": "namespace",
      "t.a": "table",
      "c.a": "column",
      "d.a": "container",
      "f.a": "field",
      "f.b": "field",
      "k.a": "key",
      "i.a": "index",
      "r.a": "rule",
      "j.a": "container-relation",
      "x.a": "feature",
      "x.b": "feature",
    };
    const kindOf = (id: string): string | undefined => kinds[id];
    const edge = (from: string, type: string, to: string, qualifiers = {}) => registry.validateEdge({ from, type, to, qualifiers }, kindOf);
    edge("s.a", "holds-namespace", "n.a");
    edge("s.a", "holds-container", "d.a");
    edge("s.a", "holds-relation", "j.a");
    edge("s.a", "holds-feature", "x.a");
    for (const container of ["t.a", "d.a"]) {
      edge(container, "in-namespace", "n.a");
      edge(container, "has-key", "k.a");
      edge(container, "has-index", "i.a");
      edge(container, "has-rule", "r.a");
      edge("j.a", "joins-container", container, { side: "left" });
    }
    edge("d.a", "has-field", "f.a");
    edge("f.a", "has-field", "f.b");
    edge("i.a", "indexes-field", "f.a");
    for (const part of ["c.a", "f.a"]) {
      edge("k.a", "holds-value-of", part);
      edge("r.a", "checks-value-of", part);
    }
    edge("f.a", "has-type", "f.b");
    edge("j.a", "joins-through", "f.a");
    edge("x.a", "feature-of", "t.a");
    edge("x.b", "feature-of", "x.a");
    expect(edge("j.a", "joins-container", "d.a", { side: "left" }).id).not.toBe(edge("j.a", "joins-container", "d.a", { side: "right" }).id);
    expect(() => edge("t.a", "has-field", "f.a")).toThrow(/from kind table not allowed/);
  });

  it("permits only the pairs of kinds of each relation kind of the other shapes", () => {
    const names = DATASTORE.kinds.map((kind) => kind.name);
    const accepted = (type: string, qualifiers = {}): string[] =>
      names.flatMap((from) =>
        names.flatMap((to) => {
          try {
            registry.validateEdge({ from: "a.a", type, to: "b.b", qualifiers }, (id) => (id === "a.a" ? from : to));
            return [`${from} ${to}`];
          } catch (error) {
            if (error instanceof RegistryError && error.message.includes(" not allowed ")) return [];
            throw error;
          }
        }),
      );
    // A view is a table, so each relation kind of a table permits a view.
    expect(accepted("holds-namespace")).toEqual(["store namespace"]);
    expect(accepted("holds-container")).toEqual(["store container"]);
    expect(accepted("holds-relation")).toEqual(["store container-relation"]);
    expect(accepted("holds-feature")).toEqual(["store feature"]);
    expect(accepted("in-namespace").sort()).toEqual(["container namespace", "table namespace", "view namespace"]);
    expect(accepted("has-field").sort()).toEqual(["container field", "field field"]);
    expect(accepted("has-key").sort()).toEqual(["container key", "table key", "view key"]);
    expect(accepted("has-rule").sort()).toEqual(["container rule", "table rule", "view rule"]);
    expect(accepted("has-index").sort()).toEqual(["container index", "table index", "view index"]);
    expect(accepted("joins-through")).toEqual(["container-relation field"]);
    expect(accepted("has-type")).toEqual(["field field"]);
    expect(accepted("feature-of").sort()).toEqual(["feature feature", "feature table", "feature view"]);
    expect(accepted("indexes-field")).toEqual(["index field"]);
    expect(accepted("holds-value-of").sort()).toEqual(["key column", "key field"]);
    expect(accepted("checks-value-of").sort()).toEqual(["rule column", "rule field"]);
    expect(accepted("joins-container", { side: "left" }).sort()).toEqual(["container-relation container", "container-relation table", "container-relation view"]);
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
    for (const name of [...DATASTORE.kinds.map((kind) => kind.name.replaceAll("-", "_"))]) expect(files["duckdb.sql"]).toContain(`VIEW v_${name} AS`);
  });

  it("keeps the core free of the add-on", () => {
    expect(spineRegistry().kinds.has("table")).toBe(false);
  });
});
