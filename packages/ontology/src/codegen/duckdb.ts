import { RegistryError } from "../registry.ts";
import type { Registry } from "../registry.ts";
import type { ColumnShape } from "./columns.ts";
import { columnShape, takesNoValue } from "./columns.ts";
import type { GenerateOptions } from "./header.ts";
import { headerOf } from "./header.ts";

const BASE_TABLES = `CREATE TABLE IF NOT EXISTS entities (
  id VARCHAR PRIMARY KEY,
  kind VARCHAR NOT NULL,
  attrs JSON NOT NULL DEFAULT '{}',
  envelope JSON NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS edges (
  id VARCHAR NOT NULL,
  from_id VARCHAR NOT NULL,
  type VARCHAR NOT NULL,
  to_id VARCHAR NOT NULL,
  roles JSON NOT NULL DEFAULT '{}',
  qualifiers JSON NOT NULL DEFAULT '{}',
  envelope JSON NOT NULL DEFAULT '{}',
  inverse BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (id, from_id)
);

CREATE INDEX IF NOT EXISTS idx_entities_kind ON entities (kind);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges (from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to ON edges (to_id);
CREATE INDEX IF NOT EXISTS idx_edges_type ON edges (type);
`;

const identifier = (name: string): string => name.replace(/-/g, "_");

// SQL reserves the names of the two ends of a relation (from, to), so each attribute column has quotes
const column = (key: string): string => `"${identifier(key)}"`;

const attrColumn = (key: string, shape: ColumnShape): string => {
  switch (shape.kind) {
    case "text":
      return `attrs->>'${key}' AS ${column(key)}`;
    case "number":
      return `CAST(attrs->>'${key}' AS DOUBLE) AS ${column(key)}`;
    case "boolean":
      return `CAST(attrs->>'${key}' AS BOOLEAN) AS ${column(key)}`;
    case "array":
      if (shape.element === "text") {
        return `CAST(attrs->'${key}' AS VARCHAR[]) AS ${column(key)}`;
      }
      if (shape.element === "number") {
        return `CAST(attrs->'${key}' AS DOUBLE[]) AS ${column(key)}`;
      }
      return `attrs->'${key}' AS ${column(key)}`;
    case "json":
      return `attrs->'${key}' AS ${column(key)}`;
    case "quantity":
      // The amount is a number that a query can add, and its unit is the next column. An infinite amount is NULL
      return `TRY_CAST(attrs->'${key}'->>'value' AS DOUBLE) AS ${column(key)},\n  attrs->'${key}'->>'unit' AS ${column(`${key}_unit`)}`;
  }
};

/** This function gives the view columns of an attribute. A quantity has two columns. */
const columnNames = (key: string, shape: ColumnShape): string[] =>
  shape.kind === "quantity" ? [key, `${key}_unit`] : [key];

// The envelope columns have the prefix envelope_, so an attribute of an add-on can have the name scope or valid_from
const ENVELOPE_COLUMNS = [
  "envelope->>'scope' AS envelope_scope",
  "envelope->>'valid_from' AS envelope_valid_from",
  "envelope->>'valid_to' AS envelope_valid_to",
  "envelope->>'observed_at' AS envelope_observed_at",
];

// An attribute with the name of one of these columns hides the column in the view, so the generator refuses it
const RESERVED_COLUMNS = new Set([
  "id",
  "kind",
  ...ENVELOPE_COLUMNS.map((line) => line.slice(line.lastIndexOf(" AS ") + 4)),
]);

/**
 * This function gives the DuckDB tables of a store of entities and edges, and one view for each kind. The view of a
 * kind shows the entities of the kind and of each of its subkinds. It has a column for each attribute that can have a
 * value.
 *
 * @throws RegistryError when an attribute has the name of a fixed column, or two attributes give the same column
 */
export const generateDuckDbDdl = (registry: Registry, options?: GenerateOptions): string => {
  const sections: string[] = [headerOf(options), BASE_TABLES];
  for (const kind of registry.kinds.values()) {
    const closure = [...registry.subkindClosure(kind.name)].sort();
    const kindList = closure.map((name) => `'${name}'`).join(", ");
    const columns = ["id", "kind"];
    const taken = new Set<string>();
    for (const [key, schema] of Object.entries(registry.effectiveShape(kind.name))) {
      if (RESERVED_COLUMNS.has(key)) {
        throw new RegistryError(
          `kind ${kind.name}: attribute ${key} has the name of a fixed view column (id, kind or an envelope column)`,
        );
      }
      if (takesNoValue(schema)) continue;
      const shape = columnShape(schema);
      for (const name of columnNames(key, shape)) {
        if (taken.has(identifier(name))) {
          throw new RegistryError(
            `kind ${kind.name} has two view columns named ${identifier(name)}: the unit column of a quantity is <attribute>_unit`,
          );
        }
        taken.add(identifier(name));
      }
      columns.push(attrColumn(key, shape));
    }
    columns.push(...ENVELOPE_COLUMNS);
    sections.push(
      `CREATE OR REPLACE VIEW v_${identifier(kind.name)} AS\nSELECT\n  ${columns.join(",\n  ")}\nFROM entities\nWHERE kind IN (${kindList});\n`,
    );
  }
  return sections.join("\n");
};
