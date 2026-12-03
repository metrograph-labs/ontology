import { instantNanos, instantText } from "@mark1russell7/algebra/clock";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { RelationKindDef, Requirement } from "./grammar.ts";
import { relationId } from "./grammar.ts";
import { composeRegistryInput, endsOf, kindsAt, Registry, RegistryError } from "./registry.ts";
import { spineRegistry } from "./spine.ts";

const tiny = () =>
  new Registry({
    kinds: [
      {
        name: "entity",
        parent: null,
        mode: "abstract",
        description: "root",
        attributes: { name: z.string() },
      },
      { name: "agent", parent: "entity", mode: "continuant", description: "", attributes: {} },
      {
        name: "person",
        parent: "agent",
        mode: "continuant",
        description: "",
        attributes: { age: z.number().optional() },
      },
      { name: "place", parent: "entity", mode: "continuant", description: "", attributes: {} },
      {
        name: "relation",
        parent: "entity",
        mode: "relation",
        description: "",
        attributes: { from: z.string(), to: z.string() },
      },
    ],
    relations: [
      {
        name: "located-in",
        description: "",
        from: ["agent"],
        to: ["place"],
        qualifiers: { relation: z.enum(["residence"]).optional() },
      },
      { name: "knows", description: "", from: ["agent"], to: ["agent"], symmetric: true },
    ],
  });

describe("Registry construction", () => {
  it("rejects duplicate kinds, unknown parents, cycles, and multiple roots", () => {
    const entity = {
      name: "entity",
      parent: null,
      mode: "abstract",
      description: "",
      attributes: {},
    } as const;
    expect(() => new Registry({ kinds: [entity, entity], relations: [] })).toThrow(RegistryError);
    expect(
      () =>
        new Registry({
          kinds: [
            entity,
            { name: "a", parent: "ghost", mode: "abstract", description: "", attributes: {} },
          ],
          relations: [],
        }),
    ).toThrow(/unknown parent/);
    expect(
      () =>
        new Registry({
          kinds: [
            { name: "a", parent: "b", mode: "abstract", description: "", attributes: {} },
            { name: "b", parent: "a", mode: "abstract", description: "", attributes: {} },
          ],
          relations: [],
        }),
    ).toThrow(/root|cycle/);
    expect(
      () =>
        new Registry({
          kinds: [
            entity,
            { name: "other", parent: null, mode: "abstract", description: "", attributes: {} },
          ],
          relations: [],
        }),
    ).toThrow(/exactly one root/);
  });

  it("rejects relation kinds referencing unknown kinds", () => {
    expect(
      () =>
        new Registry({
          kinds: [
            { name: "entity", parent: null, mode: "abstract", description: "", attributes: {} },
          ],
          relations: [{ name: "x", description: "", from: ["ghost"], to: ["entity"] }],
        }),
    ).toThrow(/unknown kind/);
  });

  it("makes every relation kind a kind under relation, and needs that kind to exist", () => {
    const registry = tiny();
    expect(registry.kinds.get("located-in")).toMatchObject({
      parent: "relation",
      mode: "relation",
    });
    // its instances have their ends and its qualifiers, beside a name like any entity
    expect(Object.keys(registry.effectiveShape("located-in")).sort()).toEqual([
      "from",
      "name",
      "relation",
      "to",
    ]);
    expect(
      () =>
        new Registry({
          kinds: [{ name: "entity", parent: null, mode: "top", description: "", attributes: {} }],
          relations: [{ name: "x", description: "", from: ["entity"], to: ["entity"] }],
        }),
    ).toThrow(/need the relation kind/);
  });

  it("refuses a qualifier named like what every relation instance already has", () => {
    const kinds = tiny().kinds;
    expect(
      () =>
        new Registry({
          kinds: ["entity", "agent", "relation"].map((name) => kinds.get(name)!),
          relations: [
            {
              name: "met",
              description: "",
              from: ["agent"],
              to: ["agent"],
              qualifiers: { from: z.string() },
            },
          ],
        }),
    ).toThrow(/qualifier from, which every relation instance already has/);
  });
});

describe("taxonomy queries", () => {
  it("computes ancestry, subkind checks, and closures", () => {
    const registry = tiny();
    expect(registry.ancestry("person").map((k) => k.name)).toEqual(["entity", "agent", "person"]);
    expect(registry.isSubkindOf("person", "agent")).toBe(true);
    expect(registry.isSubkindOf("agent", "person")).toBe(false);
    expect([...registry.subkindClosure("agent")].sort()).toEqual(["agent", "person"]);
  });

  it("merges attribute shapes down the ancestry", () => {
    const registry = tiny();
    const parsed = registry.effectiveSchema("person").safeParse({ name: "Ada", age: 30 });
    expect(parsed.success).toBe(true);
    const missingName = registry.effectiveSchema("person").safeParse({ age: 30 });
    expect(missingName.success).toBe(false);
  });
});

describe("entity validation", () => {
  it("accepts valid entities and rejects unknown kinds, bad attrs, unknown keys", () => {
    const registry = tiny();
    const entity = registry.validateEntity({
      id: "self.person.ada",
      kind: "person",
      attrs: { name: "Ada" },
    });
    expect(entity.envelope).toEqual({});
    expect(() =>
      registry.validateEntity({ id: "self.ghost.x", kind: "ghost", attrs: { name: "x" } }),
    ).toThrow(/unknown kind/);
    expect(() =>
      registry.validateEntity({ id: "self.person.bad", kind: "person", attrs: { name: 1 } }),
    ).toThrow(RegistryError);
    expect(() =>
      registry.validateEntity({
        id: "self.person.bad",
        kind: "person",
        attrs: { name: "x", mystery: true },
      }),
    ).toThrow(RegistryError);
  });

  it("applies the default scope of a kind when the entity has no scope, and keeps a scope that it has", () => {
    const kinds = tiny().kinds;
    const registry = new Registry({
      kinds: [
        ...["entity", "agent", "place", "relation"].map((name) => kinds.get(name)!),
        { name: "account", parent: "entity", mode: "continuant", description: "", attributes: {}, defaultScope: "private" },
      ],
      relations: [],
    });
    const unscoped = registry.validateEntity({ id: "self.account.x", kind: "account", attrs: { name: "X" }, envelope: {} });
    expect(unscoped.envelope["scope"]).toBe("private");
    const explicit = registry.validateEntity({
      id: "self.account.y",
      kind: "account",
      attrs: { name: "Y" },
      envelope: { scope: "public" },
    });
    expect(explicit.envelope["scope"]).toBe("public");
    // A kind with no default scope gives no scope
    const place = registry.validateEntity({ id: "self.place.z", kind: "place", attrs: { name: "Z" }, envelope: {} });
    expect(place.envelope["scope"]).toBeUndefined();
  });
});

describe("requirements", () => {
  const planned = {
    description: "a planned function has a size",
    when: { state: "planned" },
    then: ["size"],
  };
  const withRule = () =>
    new Registry({
      kinds: [
        { name: "entity", parent: null, mode: "top", description: "", attributes: {} },
        {
          name: "function",
          parent: "entity",
          mode: "information",
          description: "",
          attributes: { state: z.enum(["planned", "shipped"]), size: z.string().optional() },
          requirements: [planned],
        },
        { name: "helper", parent: "function", mode: "information", description: "", attributes: {} },
      ],
      relations: [],
    });

  it("checks the attributes of a rule when its condition holds, also in a subkind", () => {
    const registry = withRule();
    const entity = (kind: string, attrs: Record<string, unknown>) => () =>
      registry.validateEntity({ id: `x.${kind}.one`, kind, attrs });
    expect(entity("function", { state: "planned", size: "S" })).not.toThrow();
    expect(entity("function", { state: "shipped" })).not.toThrow();
    expect(entity("function", { state: "planned" })).toThrow(/size: required: a planned function has a size/);
    expect(entity("helper", { state: "planned" })).toThrow(/a planned function has a size/);
    expect(registry.effectiveRequirements("helper")).toEqual([planned]);
  });

  it("refuses a rule that names an attribute the kind does not have, or has no condition", () => {
    const kind = (requirements: readonly Requirement[]) => () =>
      new Registry({
        kinds: [
          { name: "entity", parent: null, mode: "top", description: "", attributes: { state: z.string() } },
          { name: "thing", parent: "entity", mode: "continuant", description: "", attributes: {}, requirements },
        ],
        relations: [],
      });
    expect(kind([{ description: "", when: { state: "x" }, then: ["ghost"] }])).toThrow(/unknown attribute ghost/);
    expect(kind([{ description: "", when: {}, then: ["state"] }])).toThrow(/needs a when and a then/);
    expect(kind([{ description: "", when: { state: "x" }, then: ["state"] }])).not.toThrow();
  });
});

describe("edge validation", () => {
  it("enforces domain, range, and qualifier schemas", () => {
    const registry = tiny();
    const kinds = new Map([
      ["self.person.ada", "person"],
      ["self.place.home", "place"],
    ]);
    const kindOf = (id: string) => kinds.get(id);
    const edge = registry.validateEdge(
      {
        from: "self.person.ada",
        type: "located-in",
        to: "self.place.home",
        qualifiers: { relation: "residence" },
      },
      kindOf,
    );
    expect(edge.qualifiers["relation"]).toBe("residence");
    expect(edge.id).toBe(relationId("located-in", "self.person.ada", "self.place.home"));
    expect(() =>
      registry.validateEdge(
        { from: "self.place.home", type: "located-in", to: "self.person.ada" },
        kindOf,
      ),
    ).toThrow(/not allowed/);
    expect(() =>
      registry.validateEdge(
        { from: "self.person.ada", type: "located-in", to: "self.place.ghost" },
        kindOf,
      ),
    ).toThrow(/not found/);
    expect(() =>
      registry.validateEdge(
        {
          from: "self.person.ada",
          type: "located-in",
          to: "self.place.home",
          qualifiers: { relation: "wrong" },
        },
        kindOf,
      ),
    ).toThrow(RegistryError);
  });
});

describe("relation identity", () => {
  const registry = tiny();
  const kinds = new Map([
    ["self.person.ada", "person"],
    ["self.person.ben", "person"],
    ["self.place.home", "place"],
  ]);
  const kindOf = (id: string): string | undefined => kinds.get(id);

  it("derives an id from the kind and ends, the same wherever the relation is written", () => {
    const id = registry.relationIdOf({
      type: "located-in",
      from: "self.person.ada",
      to: "self.place.home",
    });
    expect(id).toMatch(/^rel\.located-in\.[0-9a-f]{16}$/);
    expect(id).toBe(relationId("located-in", "self.person.ada", "self.place.home"));
    // a directed kind: the other way round is another relation
    expect(
      registry.relationIdOf({
        type: "located-in",
        from: "self.place.home",
        to: "self.person.ada",
      }),
    ).not.toBe(id);
  });

  it("gives a symmetric kind one id per pair, whichever way round", () => {
    const ab = registry.validateEdge(
      { from: "self.person.ada", type: "knows", to: "self.person.ben" },
      kindOf,
    );
    const ba = registry.validateEdge(
      { from: "self.person.ben", type: "knows", to: "self.person.ada" },
      kindOf,
    );
    expect(ab.id).toBe(ba.id);
  });

  it("accepts an id that is the relation's own and refuses any other", () => {
    const edge = { from: "self.person.ada", type: "located-in", to: "self.place.home" };
    const id = registry.relationIdOf({ type: edge.type, from: edge.from, to: edge.to });
    expect(registry.validateEdge({ ...edge, id }, kindOf).id).toBe(id);
    expect(() =>
      registry.validateEdge({ ...edge, id: "rel.located-in.0000000000000000" }, kindOf),
    ).toThrow(/is not this relation's/);
  });

  it("validates a relation instance as an entity, and keeps rel. ids to relations", () => {
    const id = registry.relationIdOf({
      type: "located-in",
      from: "self.person.ada",
      to: "self.place.home",
    });
    const relation = registry.validateEntity({
      id,
      kind: "located-in",
      attrs: {
        name: "Ada located-in home",
        from: "self.person.ada",
        to: "self.place.home",
        relation: "residence",
      },
    });
    expect(relation.attrs["relation"]).toBe("residence");
    // its id must be the one its ends derive
    expect(() =>
      registry.validateEntity({
        id: registry.relationIdOf({
          type: "located-in",
          from: "self.person.ben",
          to: "self.place.home",
        }),
        kind: "located-in",
        attrs: { name: "x", from: "self.person.ada", to: "self.place.home" },
      }),
    ).toThrow(/is rel\.located-in\./);
    // and nothing else may take a relation's id
    expect(() => registry.validateEntity({ id, kind: "place", attrs: { name: "x" } })).toThrow(
      /rel\. ids belong to relation instances/,
    );
  });
});

describe("roles and keys", () => {
  const ADA = "self.person.ada";
  const BEN = "self.person.ben";
  const HOME = "self.place.home";
  const base = tiny();
  const kindsOf = (...names: string[]) => names.map((name) => base.kinds.get(name)!);
  const visited = {
    name: "visited",
    description: "",
    from: ["agent"],
    to: ["place"],
    qualifiers: { when: z.string().optional() },
    roles: { companion: { description: "who came along", kinds: ["agent"], many: true } },
  };
  // a place is home FOR someone, so whom it is for tells two of them apart
  const homeOf = {
    name: "home-of",
    description: "",
    from: ["place"],
    to: ["agent"],
    roles: { for: { description: "whose home", kinds: ["agent"] } },
    key: ["from", "to", "for"],
  };
  const registry = new Registry({
    kinds: kindsOf("entity", "agent", "person", "place", "relation"),
    relations: [visited, homeOf],
  });
  const kinds = new Map([
    [ADA, "person"],
    [BEN, "person"],
    [HOME, "place"],
  ]);
  const kindOf = (id: string): string | undefined => kinds.get(id);

  it("checks a role's fillers the way it checks the ends, and keeps them out of qualifiers", () => {
    expect(Object.keys(registry.effectiveShape("visited"))).toContain("companion");
    const edge = registry.validateEdge(
      { from: ADA, type: "visited", to: HOME, roles: { companion: [BEN] } },
      kindOf,
    );
    expect(edge.roles).toEqual({ companion: [BEN] });
    expect(edge.qualifiers).toEqual({});
    const visit = (roles: Record<string, unknown>) => () =>
      registry.validateEdge({ from: ADA, type: "visited", to: HOME, roles }, kindOf);
    expect(visit({ chaperone: [BEN] })).toThrow(/has no role chaperone/);
    expect(visit({ companion: ["self.person.nobody"] })).toThrow(
      /role companion entity self\.person\.nobody not found/,
    );
    expect(visit({ companion: [HOME] })).toThrow(/role companion kind place not allowed/);
    expect(visit({ companion: BEN })).toThrow(/role companion takes a list of entities/);
    expect(visit({ companion: [BEN, BEN] })).toThrow(/lists each filler once/);
    expect(() =>
      registry.validateEdge(
        { from: HOME, type: "home-of", to: ADA, roles: { for: [ADA] } },
        kindOf,
      ),
    ).toThrow(/role for takes one entity/);
    // an edge with no roles says so by having none
    expect(
      registry.validateEdge({ from: ADA, type: "visited", to: HOME }, kindOf),
    ).not.toHaveProperty("roles");
  });

  it("identifies a relation by its kind's key, and keeps every id a two-ended key gave", () => {
    const home = (roles?: Record<string, string>) =>
      registry.validateEdge({ from: HOME, type: "home-of", to: ADA, roles }, kindOf).id;
    // home for Ada and home for Ben are two facts
    expect(home({ for: ADA })).not.toBe(home({ for: BEN }));
    // with nothing to add to its ends, it is the relation it was before keys
    expect(home()).toBe(relationId("home-of", HOME, ADA));
    // a role outside the key describes a relation without making it another
    const visit = (companion: string[]) =>
      registry.validateEdge({ from: ADA, type: "visited", to: HOME, roles: { companion } }, kindOf)
        .id;
    expect(visit([BEN])).toBe(visit([ADA, BEN]));
    expect(visit([BEN])).toBe(relationId("visited", ADA, HOME));
  });

  it("refuses a key a list could fill and a role named like something it already has", () => {
    const declare = (relation: Record<string, unknown>) => () =>
      new Registry({
        kinds: kindsOf("entity", "agent", "person", "place", "relation"),
        relations: [{ name: "met", description: "", from: ["agent"], to: ["agent"], ...relation }],
      });
    const many = { companion: { description: "", kinds: ["agent"], many: true } };
    expect(declare({ roles: many, key: ["from", "companion"] })).toThrow(
      /key part companion is not an end, a single role or a qualifier/,
    );
    expect(
      declare({
        qualifiers: { companion: z.string().optional() },
        roles: { companion: { description: "", kinds: ["agent"] } },
      }),
    ).toThrow(/companion is both a role and a qualifier/);
    expect(declare({ roles: { to: { description: "", kinds: ["agent"] } } })).toThrow(
      /declares role to, which every relation instance already has/,
    );
    expect(declare({ roles: { with: { description: "", kinds: ["ghost"] } } })).toThrow(
      /role with references unknown kind ghost/,
    );
  });

  it("validates a relation entity whose id its key draws from a role", () => {
    const id = registry.relationIdOf({
      type: "home-of",
      from: HOME,
      to: ADA,
      roles: { for: ADA },
    });
    const attrs = { name: "home home-of Ada", from: HOME, to: ADA, for: ADA };
    expect(registry.validateEntity({ id, kind: "home-of", attrs }).id).toBe(id);
    expect(() =>
      registry.validateEntity({ id, kind: "home-of", attrs: { ...attrs, for: BEN } }),
    ).toThrow(/is rel\.home-of\./);
  });
});

describe("relations that narrow relations", () => {
  const kinds = tiny().kinds;
  const base = ["entity", "agent", "person", "place", "relation"].map((name) => kinds.get(name)!);
  const at = {
    name: "at",
    description: "",
    from: ["agent"],
    to: ["place"],
    qualifiers: { when: z.string().optional() },
    roles: { with: { description: "", kinds: ["agent"], many: true } },
  };
  const declare = (child: Record<string, unknown>) =>
    new Registry({
      kinds: base,
      relations: [
        at,
        { name: "home", description: "", parent: "at", from: ["person"], to: ["place"], ...child },
      ],
    });

  it("is a subkind of what it narrows, and has its qualifiers, roles and key", () => {
    const registry = declare({ key: ["from"] });
    expect(registry.kinds.get("home")?.parent).toBe("at");
    expect(registry.subkindClosure("at").has("home")).toBe(true);
    const home = registry.relations.get("home");
    expect(Object.keys(home?.qualifiers ?? {})).toEqual(["when"]);
    expect(Object.keys(home?.roles ?? {})).toEqual(["with"]);
    expect(home?.key).toEqual(["from"]);
    // what it inherits validates like what it declares
    const kindOf = (id: string): string | undefined =>
      id === "self.person.ada" ? "person" : id === "self.place.home" ? "place" : undefined;
    const edge = registry.validateEdge(
      {
        from: "self.person.ada",
        type: "home",
        to: "self.place.home",
        roles: { with: ["self.person.ada"] },
        qualifiers: { when: "2026-10-07" },
      },
      kindOf,
    );
    expect(edge.qualifiers).toEqual({ when: "2026-10-07" });
    // and its instances' attributes include its parent's, down the kind ancestry
    expect(Object.keys(registry.effectiveShape("home"))).toEqual(
      expect.arrayContaining(["when", "with", "from", "to"]),
    );
  });

  it("may narrow its parent's ends and never widen them, or say again what it inherits", () => {
    expect(() => declare({ from: ["place"] })).toThrow(/from kind place is wider than at allows/);
    // Each kind of the pair fits an end of the parent, but the pair fits no pair of the parent
    const paired = { ...at, ends: [{ from: ["place"], to: ["agent"] }] };
    const child = (ends: Pick<RelationKindDef, "from" | "to" | "ends">) =>
      new Registry({ kinds: base, relations: [paired, { name: "home", description: "", parent: "at", ...ends }] });
    expect(() => child({ from: ["person", "place"], to: ["place"] })).toThrow(/the pair place to place is wider than at allows/);
    expect(child({ from: ["person"], to: ["place"], ends: [{ from: ["place"], to: ["person"] }] }).relations.get("home")?.ends).toHaveLength(1);
    expect(() => declare({ qualifiers: { when: z.string() } })).toThrow(
      /home redeclares when, which it has from at/,
    );
    expect(() => declare({ parent: "person" })).toThrow(
      /narrows person, which is not a relation kind/,
    );
  });

  it("names a family that has no instances of its own, and says which kinds do", () => {
    const registry = new Registry({
      kinds: base,
      relations: [
        { ...at, abstract: true },
        { name: "home", description: "", parent: "at", from: ["person"], to: ["place"] },
        { name: "visiting", description: "", parent: "at", from: ["agent"], to: ["place"] },
      ],
    });
    const kindOf = (id: string): string | undefined =>
      id === "self.person.ada" ? "person" : id === "self.place.home" ? "place" : undefined;
    const write = (type: string) =>
      registry.validateEdge({ from: "self.person.ada", type, to: "self.place.home" }, kindOf);
    expect(() => write("at")).toThrow(
      /at is abstract, a family with no instances of its own: say which, home or visiting/,
    );
    expect(write("home").type).toBe("home");
    // a reader asking for the family still finds its members
    expect([...registry.subkindClosure("at")].sort()).toEqual(["at", "home", "visiting"]);
  });

  it("lets an end or a role be a relation, declared before or after it", () => {
    const registry = new Registry({
      kinds: base,
      relations: [
        // the end it names comes later in the list: ends are checked once every relation is known
        { name: "witnessed", description: "", from: ["agent"], to: ["at"] },
        at,
      ],
    });
    expect(registry.relations.get("witnessed")?.to).toEqual(["at"]);
    expect(
      () =>
        new Registry({
          kinds: base,
          relations: [{ name: "witnessed", description: "", from: ["agent"], to: ["ghost"] }],
        }),
    ).toThrow(/relation kind witnessed references unknown kind ghost/);
  });
});

describe("taxonomy-as-data projection", () => {
  it("projects the spine registry into entities and edges that validate against itself", () => {
    const registry = spineRegistry();
    const graph = registry.toGraph();
    // a relation kind is a kind, so it is one of the kinds' entities
    expect(graph.entities.length).toBe(registry.kinds.size + registry.facets.size);
    const kindOf = (id: string) => graph.entities.find((e) => e.id === id)?.kind;
    for (const entity of graph.entities) {
      expect(() => registry.validateEntity(entity)).not.toThrow();
    }
    for (const edge of graph.edges) {
      expect(() => registry.validateEdge(edge, kindOf)).not.toThrow();
    }
    const root = graph.edges.filter((e) => e.to === "ontology.kind.entity");
    expect(root.map((edge) => edge.from).sort()).toEqual(
      ["claim", "concept", "facet", "kind", "relation"].map((name) => `ontology.kind.${name}`),
    );
  });

  it("gives the pairs of ends of a relation kind, and the kinds of each end over all pairs", () => {
    const registry = spineRegistry({ kinds: [], relations: [], extensions: [{ relation: "about", from: ["concept"], to: ["claim"] }] });
    const graph = registry.toGraph();
    const about = graph.entities.find((entity) => entity.id === "ontology.kind.about");
    // The kinds of an end are the union over the pairs, so the projection gives each pair, the declared pair first
    expect(about?.attrs).toMatchObject({
      from_kinds: ["claim", "concept"],
      to_kinds: ["entity", "claim"],
      ends: [{ from: ["claim"], to: ["entity"] }, { from: ["concept"], to: ["claim"] }],
    });
    expect(() => registry.validateEntity(about)).not.toThrow();
    expect(graph.entities.find((entity) => entity.id === "ontology.kind.has-facet")?.attrs).not.toHaveProperty("ends");
  });
});

describe("the envelope of a record", () => {
  const registry = tiny();
  const entity = (envelope: Record<string, unknown>) => ({ id: "self.place.home", kind: "place", attrs: { name: "Home" }, envelope });

  it("orders valid_from and valid_to as instants, not as texts", () => {
    // The text of valid_from comes after the text of valid_to, but its instant is one hour before
    expect(() => registry.validateEntity(entity({ valid_from: "2026-01-01T01:00:00+02:00", valid_to: "2026-01-01T00:00:00Z" }))).not.toThrow();
    expect(() => registry.validateEntity(entity({ valid_from: "2026-01-01T00:00:00Z", valid_to: "2026-01-01T01:00:00+02:00" }))).toThrow(
      /valid_from must not be after valid_to/,
    );
    // The two instants are in one millisecond
    expect(() => registry.validateEntity(entity({ valid_from: "2026-01-01T00:00:00.0001Z", valid_to: "2026-01-01T00:00:00.00005Z" }))).toThrow(
      /valid_from must not be after valid_to/,
    );
    expect(() => registry.validateEntity(entity({ valid_from: "2026-01-01T00:00:00.000000001Z", valid_to: "2026-01-01T00:00:00.000000001Z" }))).not.toThrow();
  });

  // The probe of the class of a time order that is not the order of instants: an order of texts, or of milliseconds
  it("orders each pair of times as their instants, in each offset and with each fraction", () => {
    const SECOND = 1_000_000_000n;
    const offsets = [-14 * 60, -9 * 60 - 30, -60, 0, 60, 5 * 60 + 45, 12 * 60 + 45, 14 * 60];
    // At the start of a year, a step of one nanosecond goes back over a second, a day and a year.
    // In the middle of a millisecond, a small step stays in the same millisecond
    const starts = [instantNanos("2026-01-01T00:00:00Z") ?? 0n, instantNanos("2026-07-01T12:00:00.123456789Z") ?? 0n];
    const steps = [-3600n * SECOND, -1_000_000n, -50_000n, -1n, 0n, 1n, 50_000n, 1_000_000n, 3600n * SECOND];
    const verdict = (envelope: Record<string, unknown>): string => {
      try {
        registry.validateEntity(entity(envelope));
        return "kept";
      } catch (error) {
        return /valid_from must not be after valid_to/.test(String(error)) ? "out of order" : String(error);
      }
    };
    const wrong: string[] = [];
    for (const from of starts) {
      for (const step of steps) {
        for (const fromOffset of offsets) {
          for (const toOffset of offsets) {
            const envelope = { valid_from: instantText(from, fromOffset), valid_to: instantText(from + step, toOffset), observed_at: instantText(from + step, fromOffset) };
            const found = verdict(envelope);
            if (found !== (step >= 0n ? "kept" : "out of order")) wrong.push(`${String(envelope.valid_from)} to ${String(envelope.valid_to)}: ${found}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("keeps at most 9 digits after the point of a second", () => {
    expect(() => registry.validateEntity(entity({ observed_at: "2026-01-01T00:00:00.123456789Z" }))).not.toThrow();
    expect(() => registry.validateEntity(entity({ observed_at: "2026-01-01T00:00:00.1234567890Z" }))).toThrow(/at most 9 digits/);
    expect(() => registry.validateEntity(entity({ recorded_at: "2026-01-01T00:00:00.1234567890+05:00" }))).toThrow(/at most 9 digits/);
  });

  it("takes only entity ids as source ids", () => {
    expect(registry.validateEntity(entity({ source_ids: ["lib.source.a"] })).envelope["source_ids"]).toEqual(["lib.source.a"]);
    for (const bad of [["x"], ["lib.source.a", "Not An Id"], [""]]) {
      expect(() => registry.validateEntity(entity({ source_ids: bad }))).toThrow(RegistryError);
    }
  });
});

describe("the audience of a registry", () => {
  const kinds = tiny().kinds;
  const base = ["entity", "agent", "person", "place", "relation"].map((name) => kinds.get(name)!);
  const relations = [{ name: "at", description: "", from: ["agent"], to: ["place"] }];
  const open = new Registry({ kinds: base, relations, audience: "public" });
  const kindOf = (id: string) => (id.startsWith("self.person.") ? "person" : "place");

  it("refuses a record and an edge with a scope above its audience", () => {
    const place = (scope?: string) => ({ id: "self.place.home", kind: "place", attrs: { name: "Home" }, envelope: scope === undefined ? {} : { scope } });
    expect(open.validateEntity(place("public")).envelope["scope"]).toBe("public");
    expect(open.validateEntity(place()).envelope["scope"]).toBeUndefined();
    for (const scope of ["shared", "private", "intimate"]) {
      expect(() => open.validateEntity(place(scope))).toThrow(new RegExp(`the scope ${scope} is above the audience public`));
      expect(() => open.validateEdge({ from: "self.person.ada", type: "at", to: "self.place.home", envelope: { scope } }, kindOf)).toThrow(
        /is above the audience public/,
      );
    }
    expect(new Registry({ kinds: base, relations, audience: "private" }).validateEntity(place("private")).envelope["scope"]).toBe("private");
    expect(new Registry({ kinds: base, relations }).validateEntity(place("intimate")).envelope["scope"]).toBe("intimate");
  });

  it("refuses a kind whose default scope is above its audience", () => {
    const account = { name: "account", parent: "entity", mode: "continuant" as const, description: "", attributes: {}, defaultScope: "private" as const };
    expect(() => new Registry({ kinds: [...base, account], relations, audience: "shared" })).toThrow(
      /kind account: its default scope private is above the audience shared/,
    );
  });

  it("gets the narrowest audience of the parts that give one", () => {
    const part = (audience?: "public" | "shared" | "private") => ({ kinds: [], relations: [], ...(audience === undefined ? {} : { audience }) });
    expect(composeRegistryInput(part("private"), part(), part("public"), part("shared")).audience).toBe("public");
    expect(composeRegistryInput(part(), part()).audience).toBeUndefined();
    expect("audience" in composeRegistryInput(part())).toBe(false);
  });
});

describe("the pairs of ends of a relation kind", () => {
  it("gives the declared pair first, then each pair of ends, and each kind of an end once", () => {
    const relation = { name: "at", description: "", from: ["agent"], to: ["place"], ends: [{ from: ["place"], to: ["agent", "place"] }] };
    expect(endsOf(relation)).toEqual([{ from: ["agent"], to: ["place"] }, { from: ["place"], to: ["agent", "place"] }]);
    expect(kindsAt(relation, "from")).toEqual(["agent", "place"]);
    expect(kindsAt(relation, "to")).toEqual(["place", "agent"]);
  });
});
