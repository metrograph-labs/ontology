import { z } from "zod";
import type { KindDef, RelationKindDef, Requirement } from "../grammar.ts";
import { edgeSchema, entitySchema } from "../grammar.ts";
import type { Registry } from "../registry.ts";

/** One kind as data: the JSON Schema of its attributes and of the attributes of its facets. */
export interface KindJson {
  readonly name: string;
  readonly parent: string | null;
  readonly mode: string;
  readonly description: string;
  /** The attributes of its facets, then its own attributes. The attributes of a parent come through `parent`. */
  readonly attributes: Record<string, unknown>;
  /** Its facets. Their attributes are in `attributes`. */
  readonly facets?: string[];
  readonly defaultScope?: string;
  readonly staleAfterDays?: number;
  /** Its own requirements. The requirements of a parent come through `parent`. */
  readonly requirements?: Requirement[];
}

/** One relation kind as data: the JSON Schema of its qualifiers, and its roles. */
export interface RelationJson {
  readonly name: string;
  /** The relation kind that it narrows. */
  readonly parent?: string;
  readonly description: string;
  readonly from: string[];
  readonly to: string[];
  /** More pairs of ends. An edge is correct when its two ends fit `from` and `to`, or the two ends of one pair. */
  readonly ends?: { readonly from: string[]; readonly to: string[] }[];
  readonly qualifiers?: Record<string, unknown>;
  readonly symmetric?: boolean;
  readonly transitive?: boolean;
  readonly abstract?: boolean;
  readonly roles?: Readonly<
    Record<string, { readonly description: string; readonly kinds: string[]; readonly many?: boolean }>
  >;
  readonly key?: string[];
}

/** A registry as data. */
export interface RegistryJson {
  readonly kinds: readonly KindJson[];
  /** Each relation kind. Each relation kind is also in `kinds`, with the mode `relation`. */
  readonly relations: readonly RelationJson[];
}

/** The JSON Schemas of a registry: an entity, an edge, and the attributes of each kind. */
export interface JsonSchemas {
  readonly entity: Record<string, unknown>;
  readonly edge: Record<string, unknown>;
  readonly kinds: Record<string, Record<string, unknown>>;
}

/** This function gives the JSON Schema of the requirements of a kind: an `if` and a `then` for each. */
const requirementsJson = (requirements: readonly Requirement[]): Record<string, unknown> =>
  requirements.length === 0
    ? {}
    : {
        allOf: requirements.map((requirement) => ({
          description: requirement.description,
          if: {
            properties: Object.fromEntries(Object.entries(requirement.when).map(([name, value]) => [name, { const: value }])),
            required: Object.keys(requirement.when),
          },
          then: { required: [...requirement.then] },
        })),
      };

/** This function gives one kind as data. The schema includes the attributes of the facets of the kind. */
export const kindJson = (registry: Registry, kind: KindDef): KindJson => {
  const facets = kind.facets ?? [];
  const shape = Object.assign(
    {},
    ...facets.map((name) => registry.facets.get(name)?.attributes ?? {}),
    kind.attributes,
  ) as Record<string, z.ZodType>;
  return {
    name: kind.name,
    parent: kind.parent,
    mode: kind.mode,
    description: kind.description,
    attributes: {
      ...(z.toJSONSchema(z.strictObject(shape)) as Record<string, unknown>),
      ...requirementsJson(kind.requirements ?? []),
    },
    ...(facets.length > 0 ? { facets: [...facets] } : {}),
    ...(kind.defaultScope !== undefined ? { defaultScope: kind.defaultScope } : {}),
    ...(kind.staleAfterDays !== undefined ? { staleAfterDays: kind.staleAfterDays } : {}),
    ...(kind.requirements !== undefined && kind.requirements.length > 0 ? { requirements: [...kind.requirements] } : {}),
  };
};

/** This function gives one relation kind as data. */
export const relationJson = (relation: RelationKindDef): RelationJson => ({
  name: relation.name,
  ...(relation.parent !== undefined ? { parent: relation.parent } : {}),
  description: relation.description,
  from: [...relation.from],
  to: [...relation.to],
  ...(relation.ends !== undefined ? { ends: relation.ends.map((pair) => ({ from: [...pair.from], to: [...pair.to] })) } : {}),
  ...(relation.qualifiers !== undefined
    ? { qualifiers: z.toJSONSchema(z.strictObject(relation.qualifiers)) as Record<string, unknown> }
    : {}),
  ...(relation.symmetric !== undefined ? { symmetric: relation.symmetric } : {}),
  ...(relation.transitive !== undefined ? { transitive: relation.transitive } : {}),
  ...(relation.abstract === true ? { abstract: true } : {}),
  ...(relation.roles !== undefined
    ? {
        roles: Object.fromEntries(
          Object.entries(relation.roles).map(([role, def]) => [
            role,
            { description: def.description, kinds: [...def.kinds], ...(def.many === true ? { many: true } : {}) },
          ]),
        ),
      }
    : {}),
  ...(relation.key !== undefined ? { key: [...relation.key] } : {}),
});

/** This function gives a registry as data: each kind and each relation kind. */
export const registryJson = (registry: Registry): RegistryJson => ({
  kinds: [...registry.kinds.values()].map((kind) => kindJson(registry, kind)),
  relations: [...registry.relations.values()].map(relationJson),
});

/** This function gives the JSON Schemas of an entity, an edge, and the full attributes of each kind. */
export const generateJsonSchemas = (registry: Registry): JsonSchemas => ({
  entity: z.toJSONSchema(entitySchema) as Record<string, unknown>,
  edge: z.toJSONSchema(edgeSchema) as Record<string, unknown>,
  kinds: Object.fromEntries(
    [...registry.kinds.keys()].map((name) => [
      name,
      {
        ...(z.toJSONSchema(z.strictObject(registry.effectiveShape(name))) as Record<string, unknown>),
        ...requirementsJson(registry.effectiveRequirements(name)),
      },
    ]),
  ),
});
