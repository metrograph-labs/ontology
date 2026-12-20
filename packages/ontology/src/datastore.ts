/**
 * The add-on of datastores: the kinds `store`, `table`, `column`, `link`, `view` and `index`, their relation kinds,
 * and the JSON Schema of the records of a catalog.
 *
 * A catalog tells which tables, columns and links one datastore has. The package `@procedures/datastore` holds the
 * records and their checks. This add-on is the grammar of those records, and a drift test compares the two. The add-on
 * does not repeat the checks between two records.
 *
 * The id of a record is the id of its entity, so a kind has no attribute `id`. The field `kind` of a table record is
 * the attribute `table_kind`, because an entity has its own `kind`. At this time, no record of a catalog holds a store or
 * an index, so these two kinds add no attributes.
 */

import { z } from "zod";
import type { AttrShape, KindDef, RelationKindDef } from "./grammar.ts";
import type { RegistryInput } from "./registry.ts";

/** This function gives the schema of a text that is not empty. */
const text = (): z.ZodString => z.string().min(1);

/** This function gives the schema of a JSON document whose form a different package checks. */
const document = (): z.ZodType => z.record(z.string(), z.unknown());

/** This function gives the schema of the id of a record: a prefix, and ten lowercase letters or digits. */
const recordId = (prefix: "tbl" | "col" | "lnk"): z.ZodString => z.string().regex(new RegExp(`^${prefix}-[a-z0-9]{10}$`));

const sides = z.enum(["left", "right"]);

/** The fields that each record has, with no id. */
const common: AttrShape = {
  dropped: z.literal(true).optional(),
  by: z.string().optional(),
  at: z.string().optional(),
  changed: z.strictObject({ by: z.string(), at: z.string() }).optional(),
};

/** One side of a link: its table, and the name that a row of this table gives to the other side. */
const linkSide = z.strictObject({ table: z.string(), name: text().optional() });

const tableFields: AttrShape = {
  name: text(),
  title: z.string(),
  kind: z.enum(["table", "view", "kept-view", "join"]),
  stored: text(),
  link: z.string().optional(),
  query: document().optional(),
  ...common,
};

const columnFields: AttrShape = {
  table: z.string(),
  name: text(),
  stored: text(),
  type: text(),
  order: z.number(),
  required: z.boolean().optional(),
  link: z.string().optional(),
  side: sides.optional(),
  result: z.string().optional(),
  program: document().optional(),
  ...common,
};

const linkFields: AttrShape = {
  cardinality: z.enum(["one-to-one", "one-to-many", "many-to-many"]),
  left: linkSide,
  right: linkSide,
  onDelete: z.enum(["refuse", "cascade", "clear"]),
  ...common,
};

/** The collections of a catalog that hold records. */
export type CatalogCollection = "tables" | "columns" | "links";

/** The fields of each record of a catalog, by its collection. */
const records: Readonly<Record<CatalogCollection, AttrShape>> = {
  tables: { id: recordId("tbl"), ...tableFields },
  columns: { id: recordId("col"), ...columnFields },
  links: { id: recordId("lnk"), ...linkFields },
};

/** This function gives the JSON Schema of each record of a catalog, by its collection. */
export const datastoreRecordJsonSchemas = (): Readonly<Record<CatalogCollection, Record<string, unknown>>> => {
  const schemaOf = (fields: AttrShape): Record<string, unknown> => z.toJSONSchema(z.strictObject(fields)) as Record<string, unknown>;
  return { tables: schemaOf(records.tables), columns: schemaOf(records.columns), links: schemaOf(records.links) };
};

/** The attributes of the kind `table`: the fields of a table record, with `table_kind` in the place of `kind`. */
const tableAttributes = (): AttrShape => {
  const { kind, ...rest } = tableFields;
  return { ...rest, table_kind: kind as z.ZodType };
};

/** The kinds of the add-on. A view is a subkind of a table, because a catalog holds a view as a table record. */
const kinds: readonly KindDef[] = [
  {
    name: "store",
    parent: "entity",
    mode: "continuant",
    description: "A datastore with one catalog.",
    attributes: {},
  },
  {
    name: "table",
    parent: "entity",
    mode: "information",
    description: "A table of a datastore: rows with the same columns.",
    attributes: tableAttributes(),
  },
  {
    name: "view",
    parent: "table",
    mode: "information",
    description: "A table whose rows come from a query.",
    attributes: { table_kind: z.enum(["view", "kept-view"]) },
  },
  {
    name: "column",
    parent: "entity",
    mode: "information",
    description: "A column of a table, with a type for its cells.",
    attributes: columnFields,
  },
  {
    name: "link",
    parent: "entity",
    mode: "information",
    description: "A link between the rows of two tables.",
    attributes: linkFields,
  },
  {
    name: "index",
    parent: "entity",
    mode: "information",
    description: "An index on columns of a table, for a faster read.",
    attributes: {},
  },
];

const relations: readonly RelationKindDef[] = [
  { name: "holds-table", description: "A store holds a table.", from: ["store"], to: ["table"] },
  { name: "holds-link", description: "A store holds a link.", from: ["store"], to: ["link"] },
  { name: "has-column", description: "A table has a column.", from: ["table"], to: ["column"] },
  { name: "has-index", description: "A table has an index.", from: ["table"], to: ["index"] },
  { name: "indexes-column", description: "An index is on a column.", from: ["index"], to: ["column"] },
  {
    name: "joins-table",
    description: "A link has a table on one of its sides.",
    from: ["link"],
    to: ["table"],
    qualifiers: { side: sides },
    // A link from a table to the same table has two sides, so the side is a part of the key
    key: ["from", "to", "side"],
  },
  { name: "refers-through", description: "A reference column points to a row through a link.", from: ["column"], to: ["link"] },
  { name: "owns-join-table", description: "A link from many to many owns its join table.", from: ["link"], to: ["table"] },
  {
    name: "reads-record",
    description: "The query of a view reads a record of the catalog, or the program of a formula reads a column.",
    from: ["view"],
    to: ["table", "column", "link"],
    ends: [{ from: ["column"], to: ["column"] }],
  },
];

/** The add-on of datastores, as the input of a registry: `spineRegistry(DATASTORE)` joins it with the spine. */
export const DATASTORE: RegistryInput = { kinds, relations };
