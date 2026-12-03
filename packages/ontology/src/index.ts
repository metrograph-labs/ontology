export type {
  AttrShape,
  Deadline,
  Edge,
  EdgeInput,
  Entity,
  EntityInput,
  Envelope,
  FacetDef,
  KindDef,
  Mode,
  NamedReference,
  ParsedEdge,
  RelationEnds,
  RelationExtension,
  RelationKindDef,
  Requirement,
  RequirementValue,
  RoleDef,
  RoleFillers,
  Scope,
} from "./grammar.ts";
export {
  ENTITY_ID_PATTERN,
  MODES,
  NAME_PATTERN,
  SCOPES,
  edgeRowSchema,
  edgeSchema,
  entityIdSchema,
  entitySchema,
  envelopeSchema,
  isRelationId,
  keyedRelationId,
  maxScope,
  nameOf,
  relationId,
  scopeRank,
  scopeSchema,
  visibleTo,
} from "./grammar.ts";
export type { RegistryInput, RelationLike, ValidationIssue } from "./registry.ts";
export { RELATION_ROOT, Registry, RegistryError, composeRegistryInput, endsOf, kindsAt } from "./registry.ts";
export type { ClaimVerdict } from "./spine.ts";
export { CLAIM_VERDICTS, SPINE, spineFacets, spineKinds, spineRegistry, spineRelations } from "./spine.ts";
export type { ColumnShape } from "./codegen/columns.ts";
export { columnShape } from "./codegen/columns.ts";
export type { GenerateOptions } from "./codegen/header.ts";
export { DEFAULT_HEADER } from "./codegen/header.ts";
export { generateDuckDbDdl } from "./codegen/duckdb.ts";
export { generateSqliteDdl } from "./codegen/sqlite.ts";
export type { JsonSchemas, KindJson, RegistryJson, RelationJson } from "./codegen/jsonschema.ts";
export { generateJsonSchemas, kindJson, registryJson, relationJson } from "./codegen/jsonschema.ts";
export type { GeneratedFiles } from "./generate.ts";
export { generateAll } from "./generate.ts";
export type { Condition, Version, VersionSpan } from "./versions.ts";
export {
  VersionError,
  compareVersions,
  conditionSchema,
  parseRange,
  parseVersion,
  rangeMeets,
  seriesSpan,
  versionRangeSchema,
} from "./versions.ts";
