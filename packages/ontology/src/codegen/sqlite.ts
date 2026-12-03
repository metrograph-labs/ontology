import type { Registry } from "../registry.ts";
import type { GenerateOptions } from "./header.ts";
import { headerOf } from "./header.ts";

/**
 * This function gives the SQLite tables of a store of entities and edges. The tables are the same for each
 * registry: a kind is a value of the column `kind`, and the attributes are JSON.
 */
export const generateSqliteDdl = (_registry: Registry, options?: GenerateOptions): string => `${headerOf(options)}
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  attrs TEXT NOT NULL DEFAULT '{}',
  envelope TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS edges (
  id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  roles TEXT NOT NULL DEFAULT '{}',
  qualifiers TEXT NOT NULL DEFAULT '{}',
  envelope TEXT NOT NULL DEFAULT '{}',
  inverse INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (id, from_id)
);

CREATE INDEX IF NOT EXISTS idx_entities_kind ON entities (kind);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges (from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to ON edges (to_id);
CREATE INDEX IF NOT EXISTS idx_edges_type ON edges (type);
`;
