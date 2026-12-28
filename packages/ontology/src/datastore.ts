/**
 * The add-on of datastores. It has the kind `store`, a kind for each record of a catalog, and their relation kinds. It
 * also gives the JSON Schema of the records of a catalog.
 *
 * A catalog tells which tables, columns and links one datastore has. It also has the namespaces and the containers of
 * each other shape, with their fields, keys, indexes, rules and relations. An SQL store also has features. The package
 * `@procedures/datastore` holds the records and their checks. This add-on is the grammar of those records, and a drift
 * test compares the two. The add-on does not repeat the checks between two records.
 *
 * The id of a record is the id of its entity, so a kind has no attribute `id`. An entity has its own `kind`, so the field
 * `kind` of a record gets the name of its kind: `table_kind`, `field_kind`, `index_kind` or `feature_kind`. No record of
 * a catalog holds a store, so this kind adds no attributes.
 */

import { z } from "zod";
import type { AttrShape, KindDef, RelationKindDef } from "./grammar.ts";
import type { RegistryInput } from "./registry.ts";

/** This function gives the schema of a text that is not empty. */
const text = (): z.ZodString => z.string().min(1);

/** This function gives the schema of a JSON document whose form a different package checks. */
const document = (): z.ZodType => z.record(z.string(), z.unknown());

/** This function gives the schema of the id of a record: a prefix, and ten lowercase letters or digits. */
const recordId = (prefix: string): z.ZodString => z.string().regex(new RegExp(`^${prefix}-[a-z0-9]{10}$`));

/** This function gives the schema of a whole number above zero. */
const whole = (): z.ZodType => z.int().positive();

/** This function gives the schema of a whole number as a text. A store counts to larger numbers than JSON has. */
const digits = (): z.ZodType => z.string().regex(/^-?\d{1,40}$/).optional();

const sides = z.enum(["left", "right"]);

const cardinality = z.enum(["one-to-one", "one-to-many", "many-to-many"]);

/** The type of a value, in the words of JSON Schema. The type of a list has the type of its items. */
const valueType: z.ZodType = z.lazy(() =>
  z.strictObject({
    type: z.enum(["string", "number", "integer", "boolean", "object", "array", "null"]).optional(),
    format: z.string().optional(),
    items: valueType.optional(),
  }),
);

/** The fields that each record has, with no id. */
const common: AttrShape = {
  dropped: z.literal(true).optional(),
  by: z.string().optional(),
  at: z.string().optional(),
  changed: z.strictObject({ by: z.string(), at: z.string() }).optional(),
};

/** One side of a link: its table, and the name that a row of this table gives to the other side. */
const linkSide = z.strictObject({ table: z.string(), name: text().optional() });

/** One side of a relation: its table or its container, and the part of the container, for example a kind of nodes. */
const relationSide = z.strictObject({ container: z.string(), part: z.string().optional() });

const tableFields: AttrShape = {
  name: text(),
  title: z.string(),
  kind: z.enum(["table", "view", "kept-view", "join"]),
  stored: text(),
  namespace: z.string().optional(),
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
  cardinality,
  left: linkSide,
  right: linkSide,
  onDelete: z.enum(["refuse", "cascade", "clear"]),
  ...common,
};

const namespaceFields: AttrShape = { name: text(), stored: text(), ...common };

const containerFields: AttrShape = {
  namespace: z.string().optional(),
  shape: z.enum(["document", "key", "file", "graph", "graphql", "event", "time"]),
  name: text(),
  title: z.string(),
  stored: text(),
  timeLimit: z.strictObject({ seconds: whole(), field: z.string().optional() }).optional(),
  sizeLimit: z.strictObject({ bytes: whole(), records: whole().optional() }).optional(),
  timeField: z.string().optional(),
  keyPattern: z.string().optional(),
  valueType: valueType.optional(),
  types: z.array(text()).optional(),
  maxBytes: whole().optional(),
  versions: whole().optional(),
  summarySteps: z.array(z.strictObject({ seconds: whole(), keptSeconds: whole().optional() })).min(1).optional(),
  ...common,
};

const fieldFields: AttrShape = {
  container: z.string(),
  parent: z.string().optional(),
  kind: z.enum(["field", "node", "edge", "type", "operation", "argument"]),
  name: text(),
  stored: text(),
  value: valueType.optional(),
  of: z.string().optional(),
  operation: z.enum(["query", "mutation", "subscription"]).optional(),
  order: z.number(),
  required: z.boolean().optional(),
  ...common,
};

const keyFields: AttrShape = {
  container: z.string(),
  name: text(),
  fields: z.array(z.string()),
  primary: z.boolean().optional(),
  ...common,
};

const indexFields: AttrShape = {
  container: z.string(),
  name: text(),
  fields: z.array(z.string()),
  kind: z.enum(["value", "text", "vector"]),
  model: z.strictObject({ name: text(), dimensions: whole() }).optional(),
  ...common,
};

const ruleFields: AttrShape = {
  container: z.string(),
  name: text(),
  field: z.string().optional(),
  schema: document(),
  ...common,
};

const relationFields: AttrShape = {
  name: text(),
  left: relationSide,
  right: relationSide,
  via: z.string(),
  cardinality,
  ...common,
};

const featureFields: AttrShape = {
  kind: z.enum(["table", "view", "kept-view", "check", "generated", "sequence", "index", "partition", "trigger", "routine", "type"]),
  container: z.string().optional(),
  name: text(),
  stored: text(),
  dialect: text().optional(),
  text: text().optional(),
  head: text().optional(),
  options: text().optional(),
  type: text().optional(),
  kept: z.boolean().optional(),
  unique: z.boolean().optional(),
  where: text().optional(),
  event: text().optional(),
  sequence: z
    .strictObject({ start: digits(), step: digits(), least: digits(), most: digits(), cache: digits(), cycle: z.boolean().optional() })
    .optional(),
  routine: z.enum(["function", "procedure"]).optional(),
  arguments: z.string().optional(),
  position: z.int().nonnegative().optional(),
  ...common,
};

/** The collections of a catalog that hold records. */
export type CatalogCollection =
  | "tables"
  | "columns"
  | "links"
  | "namespaces"
  | "containers"
  | "fields"
  | "keys"
  | "indexes"
  | "rules"
  | "relations"
  | "features";

/** The fields of each record of a catalog, by its collection. */
const records: Readonly<Record<CatalogCollection, AttrShape>> = {
  tables: { id: recordId("tbl"), ...tableFields },
  columns: { id: recordId("col"), ...columnFields },
  links: { id: recordId("lnk"), ...linkFields },
  namespaces: { id: recordId("nsp"), ...namespaceFields },
  containers: { id: recordId("ctr"), ...containerFields },
  fields: { id: recordId("fld"), ...fieldFields },
  keys: { id: recordId("key"), ...keyFields },
  indexes: { id: recordId("idx"), ...indexFields },
  rules: { id: recordId("rul"), ...ruleFields },
  relations: { id: recordId("rel"), ...relationFields },
  features: { id: recordId("fea"), ...featureFields },
};

/** This function gives the JSON Schema of each record of a catalog, by its collection. */
export const datastoreRecordJsonSchemas = (): Readonly<Record<CatalogCollection, Record<string, unknown>>> =>
  Object.fromEntries(
    Object.entries(records).map(([collection, fields]) => [collection, z.toJSONSchema(z.strictObject(fields))]),
  ) as unknown as Record<CatalogCollection, Record<string, unknown>>;

/** This function gives the attributes of a kind from the fields of its record, with the new name `name` for the field `kind`. */
const attributesOf = (fields: AttrShape, name: string): AttrShape =>
  Object.fromEntries(Object.entries(fields).map(([field, schema]) => [field === "kind" ? name : field, schema]));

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
    attributes: attributesOf(tableFields, "table_kind"),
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
    description: "An index on the columns of a table or on the fields of a container, for a faster read.",
    attributes: attributesOf(indexFields, "index_kind"),
  },
  {
    name: "namespace",
    parent: "entity",
    mode: "information",
    description: "A group of tables and containers with their own names, for example a schema or a database.",
    attributes: namespaceFields,
  },
  {
    name: "container",
    parent: "entity",
    mode: "information",
    description: "A container of a shape that is not a table, for example a collection, a key space, a bucket or an event log.",
    attributes: containerFields,
  },
  {
    name: "field",
    parent: "entity",
    mode: "information",
    description: "A field of a container. A field with a parent is a nested field.",
    attributes: attributesOf(fieldFields, "field_kind"),
  },
  {
    name: "key",
    parent: "entity",
    mode: "information",
    description: "A key: a list of columns or fields whose values are in the container one time.",
    attributes: keyFields,
  },
  {
    name: "rule",
    parent: "entity",
    mode: "information",
    description: "A rule that each record of a table or a container follows, as a JSON Schema.",
    attributes: ruleFields,
  },
  {
    // The spine has a kind `relation` for its own relations
    name: "container-relation",
    parent: "entity",
    mode: "information",
    description: "A relation between the records of two containers, or between two kinds of nodes.",
    attributes: relationFields,
  },
  {
    name: "feature",
    parent: "entity",
    mode: "information",
    description: "A definition of an SQL store next to its plain tables, for example a check, a trigger or a sequence.",
    attributes: attributesOf(featureFields, "feature_kind"),
  },
];

const relations: readonly RelationKindDef[] = [
  { name: "holds-table", description: "A store holds a table.", from: ["store"], to: ["table"] },
  { name: "holds-link", description: "A store holds a link.", from: ["store"], to: ["link"] },
  { name: "has-column", description: "A table has a column.", from: ["table"], to: ["column"] },
  { name: "has-index", description: "A table or a container has an index.", from: ["table", "container"], to: ["index"] },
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
  { name: "holds-namespace", description: "A store holds a namespace.", from: ["store"], to: ["namespace"] },
  { name: "holds-container", description: "A store holds a container.", from: ["store"], to: ["container"] },
  { name: "holds-relation", description: "A store holds a relation between containers.", from: ["store"], to: ["container-relation"] },
  { name: "holds-feature", description: "A store holds a feature.", from: ["store"], to: ["feature"] },
  { name: "in-namespace", description: "A table or a container is in a namespace.", from: ["table", "container"], to: ["namespace"] },
  { name: "has-field", description: "A container has a field, or a field has a nested field.", from: ["container", "field"], to: ["field"] },
  { name: "has-key", description: "A table or a container has a key.", from: ["table", "container"], to: ["key"] },
  { name: "has-rule", description: "A table or a container has a rule.", from: ["table", "container"], to: ["rule"] },
  { name: "indexes-field", description: "An index is on a field.", from: ["index"], to: ["field"] },
  { name: "holds-value-of", description: "A key has a column or a field as one of its parts.", from: ["key"], to: ["column", "field"] },
  { name: "checks-value-of", description: "A rule checks a column or a field.", from: ["rule"], to: ["column", "field"] },
  {
    name: "joins-container",
    description: "A relation has a table or a container on one of its sides.",
    from: ["container-relation"],
    to: ["table", "container"],
    qualifiers: { side: sides },
    key: ["from", "to", "side"],
  },
  { name: "joins-through", description: "A relation goes through a field or a kind of edge.", from: ["container-relation"], to: ["field"] },
  { name: "has-type", description: "A field has the type of a different field, for example a type of a GraphQL schema.", from: ["field"], to: ["field"] },
  { name: "feature-of", description: "A feature is a part of a table or of a feature with rows.", from: ["feature"], to: ["table", "feature"] },
];

/** The add-on of datastores, as the input of a registry: `spineRegistry(DATASTORE)` joins it with the spine. */
export const DATASTORE: RegistryInput = { kinds, relations };
