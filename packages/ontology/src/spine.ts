import { extentSchema, statisticSchema, unknownSchema } from "@mark1russell7/quantity/schema";
import { z } from "zod";
import type { FacetDef, KindDef, Mode, RelationKindDef } from "./grammar.ts";
import { MODES, entityIdSchema } from "./grammar.ts";
import type { RegistryInput } from "./registry.ts";
import { Registry, composeRegistryInput } from "./registry.ts";
import { conditionSchema } from "./versions.ts";

/** The verdicts of a claim. */
export const CLAIM_VERDICTS = ["supported", "equivalent", "disputed", "refuted", "speculative"] as const;

/** The verdict of a claim. */
export type ClaimVerdict = (typeof CLAIM_VERDICTS)[number];

/** The facets of the spine. */
export const spineFacets: readonly FacetDef[] = [
  {
    name: "evidenced",
    description: "An evidence grade, an agreement score, the date of the last check, and the sources.",
    attributes: {
      // The name of a rung of the ladder that grades the kind
      evidence_grade: z.string().optional(),
      agreement_score: z.number().optional(),
      last_verified: z.string().optional(),
      // Each value names a source. A part after a "#" tells where in the source: a file and a line, or a section
      supporting_source_ids: z.array(z.string()).optional(),
      contradicting_source_ids: z.array(z.string()).optional(),
    },
  },
  {
    name: "quantified",
    description:
      "An amount: the quantity, no bound, or unknown with the reason, and the statistic of its distribution.",
    attributes: {
      quantity: z.union([extentSchema(), unknownSchema]).optional(),
      statistic: statisticSchema.optional(),
    },
  },
];

/** The kinds of the spine: the root, the abstract kinds, the claim, and the kinds of the grammar as data. */
export const spineKinds: readonly KindDef[] = [
  {
    name: "entity",
    parent: null,
    mode: "top",
    description: "The root kind. Each entity is an entity.",
    attributes: {
      // An entity with no name shows its id: see nameOf
      name: z.string().optional(),
      notes: z.string().optional(),
    },
  },
  {
    name: "concept",
    parent: "entity",
    mode: "abstract",
    description: "An abstract thing: a class, a topic, a category or a role.",
    attributes: {},
  },
  {
    name: "claim",
    parent: "entity",
    mode: "information",
    description: "A statement with a verdict, its evidence and the conditions where it holds.",
    attributes: {
      statement: z.string(),
      verdict: z.enum(CLAIM_VERDICTS).optional(),
      category: z.string().optional(),
      nuance: z.string().optional(),
      // The conditions where the claim holds: versions of a system, an architecture, a provider, a population
      conditions: z.array(conditionSchema).optional(),
    },
    facets: ["evidenced", "quantified"],
  },
  {
    name: "facet",
    parent: "entity",
    mode: "abstract",
    description: "A set of attributes that kinds share with no common parent. A facet is data too.",
    attributes: {
      description: z.string(),
    },
  },
  {
    name: "kind",
    parent: "entity",
    mode: "abstract",
    description: "A kind of the registry. The kinds are data too.",
    attributes: {
      mode: z.enum(MODES as [Mode, ...Mode[]]),
      description: z.string(),
      // The count of the entities of exactly this kind, from the last projection
      instances: z.number().int().min(0).optional(),
      // The ends, the symmetry, the transitivity, the roles and the key of a relation kind
      from_kinds: z.array(z.string()).optional(),
      to_kinds: z.array(z.string()).optional(),
      // Each pair of ends, the declared pair first, when an extension adds a pair: an edge fits one pair
      ends: z.array(z.strictObject({ from: z.array(z.string()), to: z.array(z.string()) })).optional(),
      symmetric: z.boolean().optional(),
      transitive: z.boolean().optional(),
      roles: z.array(z.string()).optional(),
      key: z.array(z.string()).optional(),
    },
  },
  {
    name: "relation",
    parent: "entity",
    mode: "relation",
    description:
      "A relation instance: an edge with its own id. It can have attributes, and a claim can be about it. Each relation kind is a subkind.",
    attributes: {
      from: entityIdSchema,
      to: entityIdSchema,
    },
  },
];

/** The relation kinds of the spine: the grammar as data, the subject of a claim, and the classification. */
export const spineRelations: readonly RelationKindDef[] = [
  {
    name: "has-facet",
    description: "A kind has a facet.",
    from: ["kind"],
    to: ["facet"],
  },
  {
    name: "subkind-of",
    description: "A kind is a subkind of its parent kind.",
    from: ["kind"],
    to: ["kind"],
    transitive: true,
  },
  {
    name: "about",
    description: "A claim is about an entity. An add-on can add a pair of ends with an extension.",
    from: ["claim"],
    to: ["entity"],
  },
  {
    name: "classified-as",
    abstract: true,
    description:
      "An entity is in a class. Two relation kinds narrow it: one instance-of, then zero or more subclass-of.",
    from: ["concept"],
    to: ["concept"],
  },
  {
    name: "instance-of",
    parent: "classified-as",
    description:
      "A particular is in a class. The spine has no kind of particular: each add-on adds a pair of ends to this relation and to classified-as.",
    from: [],
    to: ["concept"],
  },
  {
    name: "subclass-of",
    parent: "classified-as",
    description: "A class is in a wider class. It is transitive: each member of the narrow class is in the wide class.",
    from: ["concept"],
    to: ["concept"],
    transitive: true,
  },
];

/** The spine as the input of a registry. An add-on joins it with its own parts through `composeRegistryInput`. */
export const SPINE: RegistryInput = {
  kinds: spineKinds,
  relations: spineRelations,
  facets: spineFacets,
};

/** This function gives the registry of the spine and of the add-ons that it gets. */
export const spineRegistry = (...addOns: readonly RegistryInput[]): Registry =>
  new Registry(composeRegistryInput(SPINE, ...addOns));
