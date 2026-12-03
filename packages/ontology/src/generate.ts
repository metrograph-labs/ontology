import { generateDuckDbDdl } from "./codegen/duckdb.ts";
import type { GenerateOptions } from "./codegen/header.ts";
import { generateJsonSchemas, registryJson } from "./codegen/jsonschema.ts";
import { generateSqliteDdl } from "./codegen/sqlite.ts";
import type { Registry } from "./registry.ts";

/** The generated files of a registry, by file name. */
export interface GeneratedFiles {
  readonly "duckdb.sql": string;
  readonly "sqlite.sql": string;
  readonly "registry.json": string;
  readonly "jsonschema.json": string;
}

/** This function gives each generated file of a registry: the SQL of two stores, the registry and the JSON Schemas. */
export const generateAll = (registry: Registry, options?: GenerateOptions): GeneratedFiles => ({
  "duckdb.sql": generateDuckDbDdl(registry, options),
  "sqlite.sql": generateSqliteDdl(registry, options),
  "registry.json": `${JSON.stringify(registryJson(registry), null, 2)}\n`,
  "jsonschema.json": `${JSON.stringify(generateJsonSchemas(registry), null, 2)}\n`,
});
