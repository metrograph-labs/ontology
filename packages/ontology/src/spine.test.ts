import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { RegistryInput } from "./registry.ts";
import { Registry, RegistryError, composeRegistryInput, endsOf, kindsAt } from "./registry.ts";
import { SPINE, spineRegistry } from "./spine.ts";

// An add-on with a kind of particular: it adds its kind to the ends of the classification and of `about`
const shelf: RegistryInput = {
  kinds: [{ name: "book", parent: "entity", mode: "continuant", description: "A book.", attributes: {} }],
  relations: [{ name: "cites", description: "A book cites a claim.", from: ["book"], to: ["claim"] }],
  extensions: [
    { relation: "classified-as", from: ["book"] },
    { relation: "instance-of", from: ["book"] },
    { relation: "about", from: ["book", "book"] },
  ],
};

const kindOf = (id: string): string | undefined =>
  id.startsWith("lib.book.") ? "book" : id.startsWith("lib.concept.") ? "concept" : id.startsWith("lib.claim.") ? "claim" : undefined;

describe("the spine", () => {
  it("is a correct registry with no add-on", () => {
    const registry = spineRegistry();
    expect(registry.rootKind).toBe("entity");
    expect([...registry.relations.keys()].sort()).toEqual([
      "about",
      "classified-as",
      "has-facet",
      "instance-of",
      "subclass-of",
      "subkind-of",
    ]);
    // A claim has the attributes of its two facets
    expect(Object.keys(registry.effectiveShape("claim"))).toEqual(
      expect.arrayContaining(["statement", "verdict", "conditions", "evidence_grade", "quantity", "statistic"]),
    );
  });

  it("checks a claim with conditions, an amount and a statistic", () => {
    const claim = spineRegistry().validateEntity({
      id: "lib.claim.timeout",
      kind: "claim",
      attrs: {
        name: "The default time-out",
        statement: "The default time-out is 60 s.",
        verdict: "supported",
        conditions: [{ of: "lib.system.kernel", versions: ">=5.4" }, { architecture: "x86_64" }],
        quantity: { value: 60, unit: "s" },
        statistic: "exact",
      },
    });
    expect(claim.attrs["verdict"]).toBe("supported");
    expect(() =>
      spineRegistry().validateEntity({
        id: "lib.claim.bad",
        kind: "claim",
        attrs: { name: "x", statement: "x", conditions: [{ of: "lib.system.kernel", versions: ">=6 <5" }] },
      }),
    ).toThrow(/allows no version at all/);
  });

  it("classifies no particular with the spine alone, and says that an add-on extends the relation", () => {
    const concepts = (id: string): string | undefined => (id.startsWith("lib.") ? "concept" : undefined);
    expect(() =>
      spineRegistry().validateEdge({ from: "lib.concept.a", type: "instance-of", to: "lib.concept.b" }, concepts),
    ).toThrow(/instance-of allows no from kind yet: an add-on extends it/);
    const edge = spineRegistry().validateEdge(
      { from: "lib.concept.a", type: "subclass-of", to: "lib.concept.b" },
      concepts,
    );
    expect(edge.type).toBe("subclass-of");
  });
});

describe("add-ons on the spine", () => {
  it("adds the kinds of an extension to the ends of a relation kind, each kind one time", () => {
    const registry = spineRegistry(shelf);
    const about = registry.relations.get("about");
    expect(about?.ends).toEqual([{ from: ["book"], to: ["entity"] }]);
    expect(about === undefined ? [] : kindsAt(about, "from")).toEqual(["claim", "book"]);
    const instanceOf = registry.relations.get("instance-of");
    // The declared pair of instance-of has no kind at the start, so it relates nothing
    expect(instanceOf === undefined ? [] : endsOf(instanceOf)).toEqual([{ from: ["book"], to: ["concept"] }]);
    const edge = registry.validateEdge({ from: "lib.book.a", type: "instance-of", to: "lib.concept.novel" }, kindOf);
    expect(edge.to).toBe("lib.concept.novel");
    expect(registry.validateEdge({ from: "lib.book.a", type: "cites", to: "lib.claim.c" }, kindOf).type).toBe("cites");
  });

  it("refuses an extension of a relation kind that no part declares", () => {
    expect(() => spineRegistry({ kinds: [], relations: [], extensions: [{ relation: "ghost", from: ["claim"] }] })).toThrow(
      /an extension names unknown relation kind ghost/,
    );
  });

  it("refuses an extension that makes a narrower relation kind wider than its parent", () => {
    const wider: RegistryInput = { ...shelf, extensions: [{ relation: "instance-of", from: ["book"] }] };
    expect(() => spineRegistry(wider)).toThrow(/from kind book is wider than classified-as allows/);
  });

  it("refuses an extension that names an unknown kind", () => {
    expect(() => spineRegistry({ kinds: [], relations: [], extensions: [{ relation: "about", from: ["ghost"] }] })).toThrow(
      /relation kind about references unknown kind ghost/,
    );
  });

  it("joins the parts of each input, and the registry refuses a kind that two parts declare", () => {
    const joined = composeRegistryInput(SPINE, shelf);
    expect(joined.kinds.map((kind) => kind.name)).toContain("book");
    expect(joined.extensions).toHaveLength(3);
    expect(() => new Registry(composeRegistryInput(SPINE, shelf, shelf))).toThrow(RegistryError);
    expect(() => new Registry(composeRegistryInput(SPINE, { kinds: [], relations: [], facets: SPINE.facets ?? [] }))).toThrow(
      /duplicate facet: evidenced/,
    );
  });

  it("keeps the qualifiers of a relation kind when an extension widens it", () => {
    const rated: RegistryInput = {
      kinds: [{ name: "book", parent: "entity", mode: "continuant", description: "", attributes: {} }],
      relations: [
        { name: "rates", description: "", from: ["claim"], to: ["entity"], qualifiers: { stars: z.number().int() } },
      ],
      extensions: [{ relation: "rates", from: ["book"] }],
    };
    const registry = spineRegistry(rated);
    expect(registry.relations.get("rates")?.qualifiers).toHaveProperty("stars");
    const rates = registry.relations.get("rates");
    expect(rates?.from).toEqual(["claim"]);
    expect(rates?.ends).toEqual([{ from: ["book"], to: ["entity"] }]);
    expect(rates === undefined ? [] : kindsAt(rates, "from")).toEqual(["claim", "book"]);
  });

  // The probe of the class of an extension that widens each end alone: the kinds of an add-on got each end of the core
  it("relates the kinds of an add-on only with the ends of its extension", () => {
    const library: RegistryInput = {
      kinds: [
        { name: "book", parent: "entity", mode: "continuant", description: "", attributes: {} },
        { name: "topic", parent: "entity", mode: "abstract", description: "", attributes: {} },
      ],
      relations: [],
      extensions: [
        { relation: "about", from: ["book"], to: ["topic"] },
        { relation: "about", from: ["book", "book"], to: ["topic"] },
      ],
    };
    const registry = spineRegistry(library);
    expect(registry.relations.get("about")?.ends).toEqual([{ from: ["book"], to: ["topic"] }]);
    const kindOf = (id: string): string | undefined => id.split(".")[1];
    const about = (from: string, to: string) => () => registry.validateEdge({ from, type: "about", to }, kindOf);
    expect(about("lib.book.a", "lib.topic.b")).not.toThrow();
    expect(about("lib.claim.a", "lib.book.b")).not.toThrow();
    expect(about("lib.book.a", "lib.book.b")).toThrow(/the pair book to book is not allowed \(expected claim to entity, or book to topic\)/);
    expect(about("lib.topic.a", "lib.book.b")).toThrow(/from kind topic not allowed/);
  });
});
