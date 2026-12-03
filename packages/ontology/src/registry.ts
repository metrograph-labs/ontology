import { valueIn, whyNotConvertible } from "@mark1russell7/quantity";
import { z } from "zod";
import type {
  AttrShape,
  Deadline,
  Edge,
  EdgeInput,
  Entity,
  FacetDef,
  KindDef,
  NamedReference,
  RelationEnds,
  RelationExtension,
  RelationKindDef,
  Requirement,
  RoleFillers,
  Scope,
} from "./grammar.ts";
import {
  edgeSchema,
  entityIdSchema,
  entitySchema,
  isRelationId,
  keyedRelationId,
  NAME_PATTERN,
  relationId,
  scopeRank,
  visibleTo,
} from "./grammar.ts";

/** The name of the kind above each relation kind. */
export const RELATION_ROOT = "relation";

/** The key of a relation kind that names no key: its two ends. */
const ENDS_KEY: readonly string[] = ["from", "to"];

/** The parts of a relation that `Registry.relationIdOf` reads: an edge, or the attributes of a relation entity. */
export interface RelationLike {
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly roles?: RoleFillers | undefined;
  readonly qualifiers?: Record<string, unknown> | undefined;
}

/** The parts of a registry: a core, or a core and its add-ons after `composeRegistryInput`. */
export interface RegistryInput {
  readonly kinds: readonly KindDef[];
  /** Each type of edge, as a relation kind. Each relation kind is also a kind under `relation`. */
  readonly relations: readonly RelationKindDef[];
  readonly facets?: readonly FacetDef[];
  /** The attributes whose values are names of entities. A projection makes an edge from each value. */
  readonly namedReferences?: readonly NamedReference[];
  /** The date attributes of kinds with a consequence. */
  readonly deadlines?: readonly Deadline[];
  /** The pairs of ends that add-ons add to relation kinds. */
  readonly extensions?: readonly RelationExtension[];
  /**
   * The widest audience of the records. The registry refuses a record or an edge with a more sensitive scope, and a
   * kind with such a default scope. With no audience, each scope is correct.
   */
  readonly audience?: Scope;
}

/**
 * This function gives the pairs of ends of a relation kind: `from` and `to` first, then each pair of `ends`. It
 * skips a pair with no kind at an end, because that pair relates nothing.
 */
export const endsOf = (relation: RelationKindDef): readonly RelationEnds[] =>
  [{ from: relation.from, to: relation.to }, ...(relation.ends ?? [])].filter(
    (pair) => pair.from.length > 0 && pair.to.length > 0,
  );

/** This function gives each kind of one end of a relation kind, over all its pairs, with no kind two times. */
export const kindsAt = (relation: RelationKindDef, end: "from" | "to"): readonly string[] => [
  ...new Set(endsOf(relation).flatMap((pair) => pair[end])),
];

/** A problem of a record: the path of the value and the message. */
export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

/** The error of a registry that is not correct, or of a record that the registry refuses. */
export class RegistryError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(message: string, issues: readonly ValidationIssue[] = []) {
    const detail = issues.map((i) => `  ${i.path}: ${i.message}`).join("\n");
    super(detail.length > 0 ? `${message}\n${detail}` : message);
    this.name = "RegistryError";
    this.issues = issues;
  }
}

const zodIssues = (prefix: string, error: z.ZodError): ValidationIssue[] =>
  error.issues.map((issue) => ({
    path: issue.path.length > 0 ? `${prefix}.${issue.path.join(".")}` : prefix,
    message: issue.message,
  }));

/** This function gives the narrowest audience of the parts that give one, or `undefined` when no part gives one. */
const narrowestAudience = (parts: readonly RegistryInput[]): Scope | undefined =>
  parts
    .map((part) => part.audience)
    .filter((audience): audience is Scope => audience !== undefined)
    .reduce<Scope | undefined>((narrow, audience) => (narrow === undefined || scopeRank(audience) < scopeRank(narrow) ? audience : narrow), undefined);

/**
 * This function joins the parts of a core and its add-ons into one input of a registry. The registry refuses a
 * kind, a relation kind or a facet that two parts declare. The audience is the narrowest audience of the parts.
 */
export const composeRegistryInput = (...parts: readonly RegistryInput[]): RegistryInput => ({
  kinds: parts.flatMap((part) => part.kinds),
  relations: parts.flatMap((part) => part.relations),
  facets: parts.flatMap((part) => part.facets ?? []),
  namedReferences: parts.flatMap((part) => part.namedReferences ?? []),
  deadlines: parts.flatMap((part) => part.deadlines ?? []),
  extensions: parts.flatMap((part) => part.extensions ?? []),
  ...(narrowestAudience(parts) === undefined ? {} : { audience: narrowestAudience(parts) as Scope }),
});

/**
 * This function adds the pair of ends of each extension to its relation kind. An end that the extension does not give
 * keeps the kinds of the relation kind. A pair that the relation kind already has is not added two times.
 */
const extend = (relations: Map<string, RelationKindDef>, extensions: readonly RelationExtension[]): void => {
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((kind) => b.includes(kind));
  for (const extension of extensions) {
    const relation = relations.get(extension.relation);
    if (relation === undefined) {
      throw new RegistryError(`an extension names unknown relation kind ${extension.relation}`);
    }
    if (extension.from === undefined && extension.to === undefined) continue;
    const pair: RelationEnds = { from: [...new Set(extension.from ?? relation.from)], to: [...new Set(extension.to ?? relation.to)] };
    if (endsOf(relation).some((known) => same(known.from, pair.from) && same(known.to, pair.to))) continue;
    relations.set(relation.name, { ...relation, ends: [...(relation.ends ?? []), pair] });
  }
};

/**
 * A registry of kinds, relation kinds and facets. It checks itself when it is made, and it checks each entity and
 * each edge.
 */
export class Registry {
  readonly kinds: ReadonlyMap<string, KindDef>;
  readonly relations: ReadonlyMap<string, RelationKindDef>;
  readonly facets: ReadonlyMap<string, FacetDef>;
  readonly namedReferences: readonly NamedReference[];
  readonly deadlines: readonly Deadline[];
  /** The widest audience of the records, or `undefined` when each scope is correct. */
  readonly audience: Scope | undefined;
  readonly rootKind: string;

  private readonly schemaCache = new Map<string, z.ZodType>();
  private readonly closureCache = new Map<string, ReadonlySet<string>>();

  /** @throws RegistryError when the parts of the registry are not correct */
  constructor(input: RegistryInput) {
    const kinds = new Map<string, KindDef>();
    for (const kind of input.kinds) {
      if (!NAME_PATTERN.test(kind.name)) {
        throw new RegistryError(`invalid kind name: ${kind.name}`);
      }
      if (kinds.has(kind.name)) {
        throw new RegistryError(`duplicate kind: ${kind.name}`);
      }
      kinds.set(kind.name, kind);
    }

    const facets = new Map<string, FacetDef>();
    for (const facet of input.facets ?? []) {
      // toGraph makes an entity id of each facet name, so a facet name has the form of an id part
      if (!NAME_PATTERN.test(facet.name)) {
        throw new RegistryError(`invalid facet name: ${facet.name}`);
      }
      if (facets.has(facet.name)) {
        throw new RegistryError(`duplicate facet: ${facet.name}`);
      }
      facets.set(facet.name, facet);
    }

    // Each relation kind is also a kind: its instances are entities, and its qualifiers are their attributes
    const relations = new Map<string, RelationKindDef>();
    for (const relation of input.relations) {
      if (!NAME_PATTERN.test(relation.name)) {
        throw new RegistryError(`invalid relation kind name: ${relation.name}`);
      }
      if (relations.has(relation.name)) {
        throw new RegistryError(`duplicate relation kind: ${relation.name}`);
      }
      if (kinds.has(relation.name)) {
        throw new RegistryError(`relation kind ${relation.name} collides with a kind`);
      }
      const qualifiers = Object.keys(relation.qualifiers ?? {});
      for (const [role, def] of Object.entries(relation.roles ?? {})) {
        if (!NAME_PATTERN.test(role)) {
          throw new RegistryError(`relation kind ${relation.name}: invalid role name ${role}`);
        }
        if (qualifiers.includes(role)) {
          throw new RegistryError(`relation kind ${relation.name}: ${role} is both a role and a qualifier`);
        }
        if (def.kinds.length === 0) {
          throw new RegistryError(`relation kind ${relation.name}: role ${role} names no kind`);
        }
      }
      relations.set(relation.name, relation);
    }
    extend(relations, input.extensions ?? []);
    // A relation can fill an end or a role, so the check of the names waits for each relation kind
    for (const relation of relations.values()) {
      const known = (name: string): boolean => kinds.has(name) || relations.has(name);
      for (const kindName of [...kindsAt(relation, "from"), ...kindsAt(relation, "to")]) {
        if (!known(kindName)) {
          throw new RegistryError(`relation kind ${relation.name} references unknown kind ${kindName}`);
        }
      }
      for (const [role, def] of Object.entries(relation.roles ?? {})) {
        for (const kindName of def.kinds) {
          if (!known(kindName)) {
            throw new RegistryError(`relation kind ${relation.name}: role ${role} references unknown kind ${kindName}`);
          }
        }
      }
    }
    if (relations.size > 0 && !kinds.has(RELATION_ROOT)) {
      throw new RegistryError(`relation kinds need the ${RELATION_ROOT} kind to descend from`);
    }
    for (const relation of relations.values()) {
      if (relation.parent !== undefined && !relations.has(relation.parent)) {
        throw new RegistryError(`relation kind ${relation.name} narrows ${relation.parent}, which is not a relation kind`);
      }
    }
    for (const relation of relations.values()) {
      // The attributes of its instances: its qualifiers, and its roles
      const roles = Object.fromEntries(
        Object.entries(relation.roles ?? {}).map(([role, def]) => [
          role,
          def.many === true ? z.array(entityIdSchema).min(1).optional() : entityIdSchema.optional(),
        ]),
      );
      // A narrower relation kind is a subkind of the kind that it narrows
      kinds.set(relation.name, {
        name: relation.name,
        parent: relation.parent ?? RELATION_ROOT,
        mode: "relation",
        description: relation.description,
        attributes: { ...(relation.qualifiers ?? {}), ...roles },
      });
    }

    const roots: string[] = [];
    for (const kind of kinds.values()) {
      if (kind.parent === null) {
        roots.push(kind.name);
      } else if (!kinds.has(kind.parent)) {
        throw new RegistryError(`kind ${kind.name} has unknown parent ${kind.parent}`);
      }
      for (const facet of kind.facets ?? []) {
        if (!facets.has(facet)) {
          throw new RegistryError(`kind ${kind.name} declares unknown facet ${facet}`);
        }
      }
    }
    const root = roots[0];
    if (root === undefined || roots.length !== 1) {
      throw new RegistryError(`expected exactly one root kind, found: ${roots.join(", ")}`);
    }
    for (const kind of kinds.values()) {
      const seen = new Set<string>([kind.name]);
      let current = kind.parent;
      while (current !== null) {
        if (seen.has(current)) {
          throw new RegistryError(`kind cycle through ${current}`);
        }
        seen.add(current);
        current = kinds.get(current)?.parent ?? null;
      }
    }

    for (const reference of input.namedReferences ?? []) {
      if (!relations.has(reference.relation)) {
        throw new RegistryError(`named reference ${reference.attribute} draws unknown relation kind ${reference.relation}`);
      }
      if (!kinds.has(reference.toKind)) {
        throw new RegistryError(`named reference ${reference.attribute} names unknown kind ${reference.toKind}`);
      }
    }

    this.kinds = kinds;
    this.relations = this.inherit(relations);
    this.facets = facets;
    // A qualifier or a role with the name of an attribute of each relation (name, from, to) replaces it with no error
    if (relations.size > 0) {
      const inherited = this.effectiveShape(RELATION_ROOT);
      for (const relation of relations.values()) {
        for (const [what, names] of [
          ["qualifier", Object.keys(relation.qualifiers ?? {})],
          ["role", Object.keys(relation.roles ?? {})],
        ] as const) {
          for (const name of names) {
            if (name in inherited) {
              throw new RegistryError(
                `relation kind ${relation.name} declares ${what} ${name}, which every relation instance already has`,
              );
            }
          }
        }
      }
    }
    for (const kind of kinds.values()) {
      const shape = this.effectiveShape(kind.name);
      for (const requirement of kind.requirements ?? []) {
        const names = [...Object.keys(requirement.when), ...requirement.then];
        if (Object.keys(requirement.when).length === 0 || requirement.then.length === 0) {
          throw new RegistryError(`kind ${kind.name}: a requirement needs a when and a then`);
        }
        for (const name of names) {
          if (!(name in shape)) {
            throw new RegistryError(`kind ${kind.name}: a requirement names unknown attribute ${name}`);
          }
        }
      }
    }
    for (const deadline of input.deadlines ?? []) {
      if (!kinds.has(deadline.kind)) {
        throw new RegistryError(`deadline ${deadline.attribute} is on unknown kind ${deadline.kind}`);
      }
      // A time after a check counts calendar days, so it is a whole number of days
      if (deadline.after !== undefined) {
        const why = whyNotConvertible(deadline.after.unit, "d");
        const days = why === undefined ? valueIn(deadline.after, "d") : Number.NaN;
        if (!Number.isInteger(days)) {
          throw new RegistryError(
            `deadline ${deadline.attribute} on ${deadline.kind}: after must be whole days${why === undefined ? "" : ` (${why})`}`,
          );
        }
      }
    }
    if (input.audience !== undefined) {
      for (const kind of kinds.values()) {
        if (kind.defaultScope !== undefined && !visibleTo(kind.defaultScope, input.audience)) {
          throw new RegistryError(`kind ${kind.name}: its default scope ${kind.defaultScope} is above the audience ${input.audience}`);
        }
      }
    }
    this.namedReferences = input.namedReferences ?? [];
    this.deadlines = input.deadlines ?? [];
    this.audience = input.audience;
    this.rootKind = root;
  }

  /** This method refuses a scope that the audience of the registry does not see. */
  private checkScope(label: string, scope: unknown): void {
    if (this.audience !== undefined && typeof scope === "string" && !visibleTo(scope as Scope, this.audience)) {
      throw new RegistryError(`${label}: the scope ${scope} is above the audience ${this.audience} of the registry`);
    }
  }

  /**
   * This method gives each relation kind with the parts that it gets from the kinds that it narrows. A child makes
   * the ends of its parent narrower, and it adds qualifiers and roles. It does not declare a part of its parent again.
   * It gets the key, the symmetry and the transitivity of its parent when it does not declare them.
   */
  private inherit(declared: ReadonlyMap<string, RelationKindDef>): Map<string, RelationKindDef> {
    const merged = new Map<string, RelationKindDef>();
    const resolve = (name: string): RelationKindDef => {
      const done = merged.get(name);
      if (done !== undefined) return done;
      const own = declared.get(name);
      if (own === undefined) throw new RegistryError(`unknown relation kind: ${name}`);
      let effective = own;
      if (own.parent !== undefined) {
        const parent = resolve(own.parent);
        const fits = (kind: string, allowed: readonly string[]): boolean => allowed.some((wider) => this.isSubkindOf(kind, wider));
        for (const end of ["from", "to"] as const) {
          const theirs = kindsAt(parent, end);
          for (const kind of kindsAt(own, end)) {
            if (!fits(kind, theirs)) {
              throw new RegistryError(`relation kind ${name}: ${end} kind ${kind} is wider than ${own.parent} allows (${theirs.join("|")})`);
            }
          }
        }
        // Each pair of the child is in one pair of its parent, for each kind of the two ends
        for (const pair of endsOf(own)) {
          for (const from of pair.from) {
            for (const to of pair.to) {
              if (!endsOf(parent).some((wider) => fits(from, wider.from) && fits(to, wider.to))) {
                throw new RegistryError(`relation kind ${name}: the pair ${from} to ${to} is wider than ${own.parent} allows`);
              }
            }
          }
        }
        const fields = [...Object.keys(parent.qualifiers ?? {}), ...Object.keys(parent.roles ?? {})];
        for (const field of [...Object.keys(own.qualifiers ?? {}), ...Object.keys(own.roles ?? {})]) {
          if (fields.includes(field)) {
            throw new RegistryError(`relation kind ${name} redeclares ${field}, which it has from ${own.parent}`);
          }
        }
        const qualifiers = { ...(parent.qualifiers ?? {}), ...(own.qualifiers ?? {}) };
        const roles = { ...(parent.roles ?? {}), ...(own.roles ?? {}) };
        const key = own.key ?? parent.key;
        const symmetric = own.symmetric ?? parent.symmetric;
        const transitive = own.transitive ?? parent.transitive;
        effective = {
          ...own,
          ...(Object.keys(qualifiers).length > 0 ? { qualifiers } : {}),
          ...(Object.keys(roles).length > 0 ? { roles } : {}),
          ...(key !== undefined ? { key } : {}),
          ...(symmetric !== undefined ? { symmetric } : {}),
          ...(transitive !== undefined ? { transitive } : {}),
        };
      }
      // A key part is a part that a relation has one of: an end, a role with one filler, a qualifier
      const key = effective.key ?? ENDS_KEY;
      if (key.length === 0 || new Set(key).size !== key.length) {
        throw new RegistryError(`relation kind ${name}: a key names each part once`);
      }
      for (const part of key) {
        const role = effective.roles?.[part];
        const keyable =
          part === "from" ||
          part === "to" ||
          Object.keys(effective.qualifiers ?? {}).includes(part) ||
          (role !== undefined && role.many !== true);
        if (!keyable) {
          throw new RegistryError(`relation kind ${name}: key part ${part} is not an end, a single role or a qualifier`);
        }
      }
      merged.set(name, effective);
      return effective;
    };
    for (const name of declared.keys()) resolve(name);
    return merged;
  }

  /**
   * This method gives the kinds from the root to the kind, in that order.
   *
   * @throws RegistryError when a kind is not known
   */
  ancestry(kindName: string): readonly KindDef[] {
    const chain: KindDef[] = [];
    let current: string | null = kindName;
    while (current !== null) {
      const kind = this.kinds.get(current);
      if (kind === undefined) {
        throw new RegistryError(`unknown kind: ${current}`);
      }
      chain.unshift(kind);
      current = kind.parent;
    }
    return chain;
  }

  /** This method tells if a kind is the ancestor kind or a subkind of it. */
  isSubkindOf(kindName: string, ancestorName: string): boolean {
    return this.ancestry(kindName).some((kind) => kind.name === ancestorName);
  }

  /**
   * This method gives the kind and each of its subkinds.
   *
   * @throws RegistryError when the kind is not known
   */
  subkindClosure(kindName: string): ReadonlySet<string> {
    const cached = this.closureCache.get(kindName);
    if (cached !== undefined) return cached;
    if (!this.kinds.has(kindName)) {
      throw new RegistryError(`unknown kind: ${kindName}`);
    }
    const closure = new Set<string>();
    for (const kind of this.kinds.keys()) {
      if (this.isSubkindOf(kind, kindName)) {
        closure.add(kind);
      }
    }
    this.closureCache.set(kindName, closure);
    return closure;
  }

  /** This method gives the ladder of a kind: its own ladder, or the ladder of the nearest kind above it. */
  ladderOf(kindName: string): string | undefined {
    const chain = this.ancestry(kindName);
    for (let at = chain.length - 1; at >= 0; at -= 1) {
      const ladder = chain[at]?.ladder;
      if (ladder !== undefined) return ladder;
    }
    return undefined;
  }

  /** This method gives the type of option of a kind: its own type, or the type of the nearest kind above it. */
  optionOf(kindName: string): string | undefined {
    const chain = this.ancestry(kindName);
    for (let at = chain.length - 1; at >= 0; at -= 1) {
      const option = chain[at]?.option;
      if (option !== undefined) return option;
    }
    return undefined;
  }

  /** This method gives each attribute of a kind: the attributes of its ancestors and their facets, then its own. */
  effectiveShape(kindName: string): AttrShape {
    const shape: Record<string, z.ZodType> = {};
    for (const kind of this.ancestry(kindName)) {
      for (const facetName of kind.facets ?? []) {
        const facet = this.facets.get(facetName);
        if (facet !== undefined) {
          Object.assign(shape, facet.attributes);
        }
      }
      Object.assign(shape, kind.attributes);
    }
    return shape;
  }

  /** This method gives the requirements of a kind: the requirements of its ancestors, then its own. */
  effectiveRequirements(kindName: string): readonly Requirement[] {
    return this.ancestry(kindName).flatMap((kind) => kind.requirements ?? []);
  }

  /** This method gives the strict schema of the attributes of a kind, with the check of its requirements. */
  effectiveSchema(kindName: string): z.ZodType {
    const cached = this.schemaCache.get(kindName);
    if (cached !== undefined) return cached;
    const requirements = this.effectiveRequirements(kindName);
    const object = z.strictObject(this.effectiveShape(kindName));
    const schema =
      requirements.length === 0
        ? object
        : object.superRefine((attrs: Record<string, unknown>, context) => {
            for (const requirement of requirements) {
              if (!Object.entries(requirement.when).every(([name, value]) => attrs[name] === value)) continue;
              for (const name of requirement.then) {
                if (attrs[name] === undefined) {
                  context.addIssue({ code: "custom", path: [name], message: `required: ${requirement.description}` });
                }
              }
            }
          });
    this.schemaCache.set(kindName, schema);
    return schema;
  }

  /**
   * This method checks an entity and gives it with its parsed attributes. An entity with no scope gets the default
   * scope of its kind.
   *
   * @throws RegistryError when the entity is not correct
   */
  validateEntity(raw: unknown): Entity {
    const parsed = entitySchema.safeParse(raw);
    if (!parsed.success) {
      throw new RegistryError("invalid entity", zodIssues("entity", parsed.error));
    }
    const entity = parsed.data;
    if (!this.kinds.has(entity.kind)) {
      throw new RegistryError(`entity ${entity.id} has unknown kind ${entity.kind}`);
    }
    const attrs = this.effectiveSchema(entity.kind).safeParse(entity.attrs);
    if (!attrs.success) {
      throw new RegistryError(`invalid attrs for ${entity.id}`, zodIssues(entity.id, attrs.error));
    }
    // The id of a relation instance comes from its kind and its ends, and only a relation instance has such an id
    const relation = this.relations.get(entity.kind);
    if (relation !== undefined) {
      const data = attrs.data as Record<string, unknown> & { from: string; to: string };
      const roles = Object.fromEntries(
        Object.keys(relation.roles ?? {})
          .filter((role) => data[role] !== undefined)
          .map((role) => [role, data[role] as string | readonly string[]]),
      );
      const id = this.relationIdOf({ type: entity.kind, from: data.from, to: data.to, roles, qualifiers: data });
      if (entity.id !== id) {
        throw new RegistryError(`${entity.id}: a ${entity.kind} from ${data.from} to ${data.to} is ${id}`);
      }
    } else if (isRelationId(entity.id)) {
      throw new RegistryError(`${entity.id}: rel. ids belong to relation instances, not a ${entity.kind}`);
    }
    const defaultScope = this.kinds.get(entity.kind)?.defaultScope;
    const envelope =
      defaultScope !== undefined && entity.envelope["scope"] === undefined
        ? { ...entity.envelope, scope: defaultScope }
        : entity.envelope;
    this.checkScope(entity.id, envelope["scope"]);
    return { ...entity, envelope, attrs: attrs.data as Record<string, unknown> };
  }

  /**
   * This method gives the id of a relation from the key of its kind. A symmetric kind sorts its two ends, so the two
   * orders give the same id. A key with only the two ends gives the id of `relationId`.
   *
   * @throws RegistryError when the relation kind is not known
   */
  relationIdOf(edge: RelationLike): string {
    const relation = this.relations.get(edge.type);
    if (relation === undefined) throw new RegistryError(`unknown relation kind: ${edge.type}`);
    const symmetric = relation.symmetric === true;
    const [a, b] = symmetric && edge.to < edge.from ? [edge.to, edge.from] : [edge.from, edge.to];
    const parts: Array<readonly [string, unknown]> = [];
    for (const part of relation.key ?? ENDS_KEY) {
      const value =
        part === "from"
          ? a
          : part === "to"
            ? b
            : relation.roles?.[part] !== undefined
              ? edge.roles?.[part]
              : edge.qualifiers?.[part];
      if (value !== undefined) parts.push([part, value]);
    }
    const ends = parts.length === 2 && parts[0]?.[0] === "from" && parts[1]?.[0] === "to";
    return ends ? relationId(edge.type, edge.from, edge.to, symmetric) : keyedRelationId(edge.type, parts);
  }

  /**
   * This method checks an edge: its kind, the kinds of its ends and its role fillers, and its qualifiers. It gives
   * the edge with its id.
   *
   * @param kindOf - This function gives the kind of an entity id, or `undefined` for an id with no entity.
   * @throws RegistryError when the edge is not correct
   */
  validateEdge(raw: unknown, kindOf: (id: string) => string | undefined): Edge {
    const parsed = edgeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new RegistryError("invalid edge", zodIssues("edge", parsed.error));
    }
    const input = parsed.data;
    const relation = this.relations.get(input.type);
    if (relation === undefined) {
      throw new RegistryError(`unknown relation kind: ${input.type}`);
    }
    const label = `${input.from} -${input.type}-> ${input.to}`;
    if (relation.abstract === true) {
      const narrower = [...this.relations.values()]
        .filter((candidate) => candidate.parent === input.type)
        .map((candidate) => candidate.name)
        .sort();
      throw new RegistryError(
        `${label}: ${input.type} is abstract, a family with no instances of its own: say which, ${narrower.join(" or ")}`,
      );
    }
    const fits = (kind: string, allowed: readonly string[]): boolean => allowed.some((ancestor) => this.isSubkindOf(kind, ancestor));
    const check = (part: string, endId: string, allowed: readonly string[]): string => {
      const kind = kindOf(endId);
      if (kind === undefined) {
        throw new RegistryError(`${label}: ${part} entity ${endId} not found`);
      }
      if (allowed.length === 0) {
        throw new RegistryError(`${label}: ${input.type} allows no ${part} kind yet: an add-on extends it`);
      }
      if (!fits(kind, allowed)) {
        throw new RegistryError(`${label}: ${part} kind ${kind} not allowed (expected ${allowed.join("|")})`);
      }
      return kind;
    };
    const [fromKind, toKind] = [check("from", input.from, kindsAt(relation, "from")), check("to", input.to, kindsAt(relation, "to"))];
    const pairs = endsOf(relation);
    if (!pairs.some((pair) => fits(fromKind, pair.from) && fits(toKind, pair.to))) {
      const expected = pairs.map((pair) => `${pair.from.join("|")} to ${pair.to.join("|")}`).join(", or ");
      throw new RegistryError(`${label}: the pair ${fromKind} to ${toKind} is not allowed (expected ${expected})`);
    }
    this.checkScope(label, input.envelope.scope);
    const roles = input.roles ?? {};
    for (const [role, fillers] of Object.entries(roles)) {
      const def = relation.roles?.[role];
      if (def === undefined) {
        throw new RegistryError(`${label}: relation kind ${input.type} has no role ${role}`);
      }
      const many = def.many === true;
      if (many !== Array.isArray(fillers)) {
        throw new RegistryError(`${label}: role ${role} takes ${many ? "a list of entities" : "one entity"}`);
      }
      const list: readonly string[] = typeof fillers === "string" ? [fillers] : fillers;
      if (list.length === 0 || new Set(list).size !== list.length) {
        throw new RegistryError(`${label}: role ${role} lists each filler once, and at least one`);
      }
      for (const filler of list) check(`role ${role}`, filler, def.kinds);
    }
    let qualifiers = input.qualifiers;
    if (relation.qualifiers !== undefined) {
      const checked = z.strictObject(relation.qualifiers).safeParse(input.qualifiers);
      if (!checked.success) {
        throw new RegistryError(`invalid qualifiers for ${label}`, zodIssues(label, checked.error));
      }
      qualifiers = checked.data as Record<string, unknown>;
    } else if (Object.keys(input.qualifiers).length > 0) {
      throw new RegistryError(`${label}: relation kind ${input.type} declares no qualifiers`);
    }
    // The registry calculates the id. An id that is not the id of the key is an edit by hand
    const hasRoles = Object.keys(roles).length > 0;
    const id = this.relationIdOf({ ...input, roles, qualifiers });
    if (input.id !== undefined && input.id !== id) {
      throw new RegistryError(`${label}: id ${input.id} is not this relation's (${id})`);
    }
    return {
      id,
      from: input.from,
      type: input.type,
      to: input.to,
      ...(hasRoles ? { roles } : {}),
      qualifiers,
      envelope: input.envelope,
    };
  }

  /**
   * This method gives the registry as data: an entity for each kind and each facet. Each parent gives an edge
   * `subkind-of`, and each facet of a kind gives an edge `has-facet`.
   */
  toGraph(): { entities: Entity[]; edges: EdgeInput[] } {
    const entities: Entity[] = [];
    const edges: EdgeInput[] = [];
    for (const facet of this.facets.values()) {
      entities.push({
        id: `ontology.facet.${facet.name}`,
        kind: "facet",
        attrs: { name: facet.name, description: facet.description },
        envelope: {},
      });
    }
    for (const kind of this.kinds.values()) {
      const relation = this.relations.get(kind.name);
      entities.push({
        id: `ontology.kind.${kind.name}`,
        kind: "kind",
        attrs: {
          name: kind.name,
          mode: kind.mode,
          description: kind.description,
          ...(relation !== undefined
            ? {
                from_kinds: [...kindsAt(relation, "from")],
                to_kinds: [...kindsAt(relation, "to")],
                ...(relation.ends !== undefined ? { ends: endsOf(relation).map((pair) => ({ from: [...pair.from], to: [...pair.to] })) } : {}),
                ...(relation.symmetric === true ? { symmetric: true } : {}),
                ...(relation.transitive === true ? { transitive: true } : {}),
                ...(relation.roles !== undefined ? { roles: Object.keys(relation.roles) } : {}),
                ...(relation.key !== undefined ? { key: [...relation.key] } : {}),
              }
            : {}),
        },
        envelope: {},
      });
      if (kind.parent !== null) {
        edges.push({
          from: `ontology.kind.${kind.name}`,
          type: "subkind-of",
          to: `ontology.kind.${kind.parent}`,
          qualifiers: {},
          envelope: {},
        });
      }
      for (const facetName of kind.facets ?? []) {
        edges.push({
          from: `ontology.kind.${kind.name}`,
          type: "has-facet",
          to: `ontology.facet.${facetName}`,
          qualifiers: {},
          envelope: {},
        });
      }
    }
    return { entities, edges };
  }
}
