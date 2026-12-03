import { instantNanos } from "@mark1russell7/algebra/clock";
import type { Quantity } from "@mark1russell7/quantity";
import { z } from "zod";

/**
 * The mode of a kind. Each relation kind has the mode `relation`. Only the root kind has the mode `top`.
 */
export type Mode = "top" | "continuant" | "occurrent" | "abstract" | "information" | "relation";

/** The modes of being, in the order of `Mode`. */
export const MODES: readonly Mode[] = ["top", "continuant", "occurrent", "abstract", "information", "relation"];

/** The scopes of a record, from the least sensitive to the most sensitive. */
export const SCOPES = ["public", "shared", "private", "intimate"] as const;

/** The scope of a record: who can see it. */
export type Scope = (typeof SCOPES)[number];

/** The schema of a scope. */
export const scopeSchema: z.ZodEnum<{ [K in Scope]: K }> = z.enum(SCOPES);

/**
 * The rank of each scope. The scopes are an order, not a set. An audience sees each scope at its rank or below.
 * A record that comes from a more sensitive record gets the more sensitive scope.
 */
const SCOPE_RANK: Readonly<Record<Scope, number>> = { public: 0, shared: 1, private: 2, intimate: 3 };

/** This function gives the rank of a scope: 0 for `public`, 3 for `intimate`. */
export const scopeRank = (scope: Scope): number => SCOPE_RANK[scope];

/** This function gives the more sensitive of two scopes. */
export const maxScope = (a: Scope, b: Scope): Scope => (SCOPE_RANK[a] >= SCOPE_RANK[b] ? a : b);

/** This function tells if an audience at the scope `audience` can see a record at the scope `scope`. */
export const visibleTo = (scope: Scope, audience: Scope): boolean => SCOPE_RANK[scope] <= SCOPE_RANK[audience];

/** The form of the name of a kind, a relation kind, a facet or a role. */
export const NAME_PATTERN: RegExp = /^[a-z0-9][a-z0-9-]*$/;

/** The form of the id of an entity: two or more names, with a dot between each two. */
export const ENTITY_ID_PATTERN: RegExp = /^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;

/** The schema of the id of an entity. */
export const entityIdSchema: z.ZodString = z.string().regex(ENTITY_ID_PATTERN);

/**
 * A time of RFC 3339 with `Z` or an offset. Its second has at most 9 digits after the point, because the unit of
 * an instant is the nanosecond. The second pattern goes into the JSON Schema, thus each reader keeps the limit. With
 * two patterns, zod gives no `format`, so the metadata gives it again.
 */
const isoDateTime = z.iso
  .datetime({ offset: true })
  .regex(/^[^.]*(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/, "a time has at most 9 digits after the point of its second")
  .meta({ format: "date-time" });

/** This function tells if the instant of `from` is not after the instant of `to`, also in different offsets. */
const inOrder = (from: string, to: string): boolean => {
  const [start, end] = [instantNanos(from), instantNanos(to)];
  return start !== undefined && end !== undefined && start <= end;
};

/** The envelope of a record: the time, the source, the trust and the scope of its data. */
export interface Envelope {
  /** The start of the time in which the record is true. */
  readonly valid_from?: string | undefined;
  /** The end of the time in which the record is true. */
  readonly valid_to?: string | undefined;
  /** The time of the observation of the record. */
  readonly observed_at?: string | undefined;
  /** The time of the write of the record. */
  readonly recorded_at?: string | undefined;
  /** The ids of the sources of the record. */
  readonly source_ids?: readonly string[] | undefined;
  /** It is `true` when a calculation made the record from other records. */
  readonly derived?: boolean | undefined;
  /** The confidence in the record, from 0 to 1. */
  readonly confidence?: number | undefined;
  /** The text that tells who or what gave the record. */
  readonly attribution?: string | undefined;
  /** Who can see the record. */
  readonly scope?: Scope | undefined;
  /** The id of the record that replaces this record. */
  readonly superseded_by?: string | undefined;
  /** The id of the record that this record was retired from, when no record replaces it. */
  readonly retired_from?: string | undefined;
}

/** An entity: a record with an id, a kind, its attributes and its envelope. */
export interface Entity {
  readonly id: string;
  readonly kind: string;
  readonly attrs: Record<string, unknown>;
  readonly envelope: Envelope;
}

/** An entity as a writer gives it: the envelope is optional. */
export interface EntityInput {
  readonly id: string;
  readonly kind: string;
  readonly attrs: Record<string, unknown>;
  readonly envelope?: Envelope | undefined;
}

/** This function gives the name of an entity: its attribute `name` when it is a string, or else its id. */
export const nameOf = (entity: Pick<Entity, "id" | "attrs">): string => {
  const name = entity.attrs["name"];
  return typeof name === "string" ? name : entity.id;
};

/**
 * The other entities of a relation, by role, in addition to its two ends. A role with one filler holds an id.
 * A role with many fillers holds a list of ids.
 */
export type RoleFillers = Readonly<Record<string, string | readonly string[]>>;

/**
 * A relation instance, as seen from its two ends: an edge. Its id comes from what it relates (`relationId`).
 * Thus a link, a citation and a claim can refer to it.
 */
export interface Edge {
  readonly id: string;
  readonly from: string;
  readonly type: string;
  readonly to: string;
  /** The other participants of the relation. Each filler is an entity, with the same check as an end. */
  readonly roles?: RoleFillers | undefined;
  readonly qualifiers: Record<string, unknown>;
  readonly envelope: Envelope;
  /**
   * It is `true` on the second row of a symmetric relation: the same relation, read from its other end. A writer
   * does not set it.
   */
  readonly inverse?: true | undefined;
}

/** An edge as a writer gives it. The registry calculates the id. A writer does not type it. */
export interface EdgeInput {
  readonly id?: string | undefined;
  readonly from: string;
  readonly type: string;
  readonly to: string;
  readonly roles?: RoleFillers | undefined;
  readonly qualifiers?: Record<string, unknown> | undefined;
  readonly envelope?: Envelope | undefined;
}

/** An edge after the check of its shape, before the check of the registry. */
export interface ParsedEdge {
  readonly id?: string | undefined;
  readonly from: string;
  readonly type: string;
  readonly to: string;
  readonly roles?: RoleFillers | undefined;
  readonly qualifiers: Record<string, unknown>;
  readonly envelope: Envelope;
}

/** This function gives the FNV-1a hash of 64 bits of a text, in hexadecimal. It is the same in Node.js and a browser. */
const fnv1a64 = (text: string): string => {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
};

/**
 * This function gives the id of a relation instance from its kind and its two ends. The same fact always gets
 * the same id. A symmetric kind sorts its two ends first, so each pair has one relation.
 *
 * @remarks
 * A space joins the two ends, and no entity id contains a space. A kind with a key of more parts gets its id from
 * `keyedRelationId`, through `Registry.relationIdOf`.
 */
export const relationId = (type: string, from: string, to: string, symmetric = false): string => {
  const [a, b] = symmetric && to < from ? [to, from] : [from, to];
  return `rel.${type}.${fnv1a64(`${a} ${b}`)}`;
};

/**
 * This function gives the id of a relation whose key has more parts than its two ends. The hash is of the parts
 * of the key, as name and value, in the order of the key.
 *
 * @remarks
 * The JSON of the parts starts with a bracket, and no entity id does. Thus the id is not an id of `relationId` at any time.
 */
export const keyedRelationId = (type: string, parts: ReadonlyArray<readonly [string, unknown]>): string =>
  `rel.${type}.${fnv1a64(JSON.stringify(parts))}`;

/** This function tells if an id is the id of a relation instance. */
export const isRelationId = (id: string): boolean => id.startsWith("rel.");

/**
 * The schema of an envelope. A record has `superseded_by` or `retired_from`, not the two. The instant `valid_from`
 * is not after the instant `valid_to`. The order compares the two instants, not their texts. Each source id is an entity id.
 */
export const envelopeSchema: z.ZodType<Envelope, Envelope> = z
  .strictObject({
    valid_from: isoDateTime.optional(),
    valid_to: isoDateTime.optional(),
    observed_at: isoDateTime.optional(),
    recorded_at: isoDateTime.optional(),
    source_ids: z.array(entityIdSchema).optional(),
    derived: z.boolean().optional(),
    confidence: z.number().min(0).max(1).optional(),
    attribution: z.string().optional(),
    scope: scopeSchema.optional(),
    superseded_by: entityIdSchema.optional(),
    retired_from: entityIdSchema.optional(),
  })
  .refine((e) => e.superseded_by === undefined || e.retired_from === undefined, {
    message: "superseded_by and retired_from are mutually exclusive",
  })
  .refine((e) => e.valid_from === undefined || e.valid_to === undefined || inOrder(e.valid_from, e.valid_to), {
    message: "valid_from must not be after valid_to",
  }) as unknown as z.ZodType<Envelope, Envelope>;

/** The schema of an entity, before the check of its kind. */
export const entitySchema: z.ZodType<Entity, EntityInput> = z.strictObject({
  id: entityIdSchema,
  kind: z.string().regex(NAME_PATTERN),
  attrs: z.record(z.string(), z.unknown()),
  envelope: envelopeSchema.default({}),
});

const roleFillersSchema = z.record(z.string().regex(NAME_PATTERN), z.union([entityIdSchema, z.array(entityIdSchema)]));

/** The schema of an edge as a writer gives it. */
export const edgeSchema: z.ZodType<ParsedEdge, EdgeInput> = z.strictObject({
  id: entityIdSchema.optional(),
  from: entityIdSchema,
  type: z.string().regex(NAME_PATTERN),
  to: entityIdSchema,
  roles: roleFillersSchema.optional(),
  qualifiers: z.record(z.string(), z.unknown()).default({}),
  envelope: envelopeSchema.default({}),
});

/** The schema of an edge as a store gives it back: always with its id, and with `inverse` on a second row. */
export const edgeRowSchema: z.ZodType<Edge, Edge> = z.strictObject({
  id: entityIdSchema,
  from: entityIdSchema,
  type: z.string().regex(NAME_PATTERN),
  to: entityIdSchema,
  roles: roleFillersSchema.optional(),
  qualifiers: z.record(z.string(), z.unknown()),
  envelope: envelopeSchema,
  inverse: z.literal(true).optional(),
});

/** The attributes of a kind or a facet: a schema for each name. */
export type AttrShape = Record<string, z.ZodType>;

/** A kind of entity. */
export interface KindDef {
  readonly name: string;
  /** The kind above this kind. Only the root kind has `null`. */
  readonly parent: string | null;
  readonly mode: Mode;
  readonly description: string;
  readonly attributes: AttrShape;
  /** The facets of the kind. Their attributes are attributes of the kind. */
  readonly facets?: readonly string[];
  /** The scope of an entity of the kind when its envelope has no scope. */
  readonly defaultScope?: Scope;
  /** The age in days after which a record of the kind is old. */
  readonly staleAfterDays?: number;
  /**
   * The name of the evidence ladder that grades the facts of the kind. A subkind gets the ladder of its parent
   * when it has no ladder.
   */
  readonly ladder?: string;
  /**
   * The name of the type of option that a choice about the kind is between. A subkind gets the type of its parent
   * when it has no type.
   */
  readonly option?: string;
  /**
   * The rules across the attributes of the kind. A subkind gets the rules of its parent. The JSON Schema of the kind
   * shows each rule as `if` and `then`.
   */
  readonly requirements?: readonly Requirement[];
}

/** A value that a requirement compares with an attribute. */
export type RequirementValue = string | number | boolean | null;

/**
 * A rule across the attributes of a kind: when each attribute of `when` has its value, each attribute of `then` has
 * a value. Example: a planned function has a size and an acceptance.
 */
export interface Requirement {
  readonly description: string;
  /** The attributes and the values that start the rule. */
  readonly when: Readonly<Record<string, RequirementValue>>;
  /** The attributes that then have a value. */
  readonly then: readonly string[];
}

/**
 * A date attribute of a kind with a consequence: a due date, an end of a warranty or the date of a last check.
 * A reader of deadlines finds the records with a date that is near.
 */
export interface Deadline {
  readonly kind: string;
  readonly attribute: string;
  /** The text that tells the consequence on the date: "due", "warranty ends". */
  readonly label: string;
  /** The time after a last check at which the consequence occurs, in whole days. */
  readonly after?: Quantity;
}

/**
 * An attribute whose value is the name of an entity. A projection makes an edge from each value. Thus the two
 * ends show the link, and a reader gets the attributes of the named entity.
 */
export interface NamedReference {
  /** The attribute that holds the name. */
  readonly attribute: string;
  /** The relation kind of the edge from the holder to the named entity. */
  readonly relation: string;
  /** The kind of the named entities. The value is their attribute `name`. */
  readonly toKind: string;
}

/**
 * A relation kind: the type of an edge. The registry makes each relation kind a kind of the mode `relation`
 * under the kind `relation`. Its qualifiers and roles are the attributes of that kind.
 */
export interface RelationKindDef {
  readonly name: string;
  /**
   * The relation kind that this kind narrows. The kind can make the ends of its parent narrower, but not wider.
   * It gets the qualifiers, the roles and the key of its parent. A reader of the parent also finds this kind.
   */
  readonly parent?: string;
  readonly description: string;
  /** The kinds of the end `from`. A subkind of each kind is also correct. */
  readonly from: readonly string[];
  /** The kinds of the end `to`. A subkind of each kind is also correct. */
  readonly to: readonly string[];
  /**
   * More pairs of ends. An edge is correct when its two ends fit `from` and `to`, or the two ends of one pair.
   * An extension adds a pair. Thus the kinds of an add-on do not get the ends of the core.
   */
  readonly ends?: readonly RelationEnds[];
  readonly qualifiers?: AttrShape;
  /** It is `true` for a relation of an unordered pair: one relation for each pair, read from the two ends. */
  readonly symmetric?: boolean;
  readonly transitive?: boolean;
  /**
   * It is `true` for a family of relation kinds with no instances of its own. A reader of the family finds the
   * kinds that narrow it.
   */
  readonly abstract?: boolean;
  /**
   * The other participants of the relation, by role, in addition to its two ends. Each role names the kinds of
   * its fillers. The check of a filler is the same as the check of an end.
   */
  readonly roles?: Readonly<Record<string, RoleDef>>;
  /**
   * The parts that identify one relation of the kind. The default is its two ends. A key part is `from`, `to`, a
   * role with one filler or a qualifier.
   */
  readonly key?: readonly string[];
}

/** A pair of ends of a relation kind: an edge fits the pair when its end `from` fits `from` and its end `to` fits `to`. */
export interface RelationEnds {
  /** The kinds of the end `from`. A subkind of each kind is also correct. */
  readonly from: readonly string[];
  /** The kinds of the end `to`. A subkind of each kind is also correct. */
  readonly to: readonly string[];
}

/** A role of a relation kind, in addition to its two ends. */
export interface RoleDef {
  readonly description: string;
  /** The kinds of the fillers of the role. A subkind of each kind is also correct. */
  readonly kinds: readonly string[];
  /** It is `true` when the role takes a list of fillers. Otherwise it takes one filler. */
  readonly many?: boolean;
}

/** A facet: a set of attributes that many kinds share, with no common parent kind. */
export interface FacetDef {
  readonly name: string;
  readonly description: string;
  readonly attributes: AttrShape;
}

/**
 * An extension of a relation kind by an add-on: one more pair of ends. Thus an add-on can relate its own kinds with
 * a relation kind of the core. An end that the extension does not give keeps the kinds of the relation kind. Thus
 * `{ relation: "about", from: ["book"] }` relates a book to each end `to` of `about`.
 */
export interface RelationExtension {
  /** The relation kind that the add-on extends. */
  readonly relation: string;
  /** The kinds of the end `from` of the new pair. */
  readonly from?: readonly string[];
  /** The kinds of the end `to` of the new pair. */
  readonly to?: readonly string[];
}
