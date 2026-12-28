# @mark1russell7/ontology

A grammar of kinds and relations, a registry that checks records, claims under conditions, and the stores of the kinds.

- **Kinds.** A kind has one parent, a mode, attributes as `zod` schemas, and facets. A facet is a set of attributes that kinds share with no common parent.
- **Relation kinds.** A relation kind tells the kinds at its two ends. It can have qualifiers, roles and a key. A relation can narrow a wider relation. Each relation instance has an id from its kind and its key.
- **Claims under conditions.** A claim has a statement, a verdict, evidence and an amount. Its conditions tell where it holds: versions of a system, an architecture, a provider or a population.
- **Codegen.** The kinds give the SQLite tables, the DuckDB tables with one view for each kind, and the JSON Schema of each kind.
- **Drift test.** `staleGenerated` finds each generated file that is not the same as a new generation.

The core names no topic. Each topic is an add-on: a set of kinds, relation kinds and facets on the spine.

## Install

```sh
pnpm add @mark1russell7/ontology zod @mark1russell7/quantity
```

`zod` and `@mark1russell7/quantity` are peer dependencies. The schemas of your add-on and the registry must use the same copy of each.

## The spine

The spine is the general part of each registry:

| Part | Names |
| --- | --- |
| Kinds | `entity` (the root), `concept`, `claim`, `facet`, `kind`, `relation` |
| Facets | `evidenced` (a grade, an agreement score, sources), `quantified` (an amount and its statistic) |
| Relation kinds | `has-facet`, `subkind-of`, `about`, `classified-as`, `instance-of`, `subclass-of` |

`instance-of` names no kind of particular. An add-on adds a pair of ends to it with an extension.

The attribute `name` of `entity` is optional. `nameOf(entity)` gives the name, or the id when the entity has no name.

## Make a registry with an add-on

```ts
import type { RegistryInput } from "@mark1russell7/ontology";
import { spineRegistry } from "@mark1russell7/ontology";
import { z } from "zod";

const library: RegistryInput = {
  kinds: [
    { name: "book", parent: "entity", mode: "continuant", description: "A book.", attributes: { pages: z.number().int() } },
  ],
  relations: [{ name: "cites", description: "A book cites a claim.", from: ["book"], to: ["claim"] }],
  // Each extension adds one pair of ends to a relation kind of the spine
  extensions: [
    { relation: "classified-as", from: ["book"] },
    { relation: "instance-of", from: ["book"] },
    { relation: "about", from: ["book"], to: ["concept"] },
  ],
  // The registry refuses a record with a scope above this audience
  audience: "public",
};

const registry = spineRegistry(library);

registry.validateEntity({ id: "lib.book.dune", kind: "book", attrs: { name: "Dune", pages: 412 } });
```

`spineRegistry(...addOns)` joins the spine and the add-ons with `composeRegistryInput`. The registry refuses a kind, a relation kind or a facet that two parts declare. The audience of the registry is the narrowest audience of its parts.

An extension adds one pair of ends: its `from` kinds with its `to` kinds. An end that the extension does not give keeps the kinds of the relation kind. Thus a book is about a concept, but a book is not about a book. An edge is correct when its ends fit one pair. `endsOf(relation)` gives the pairs, and `kindsAt(relation, end)` gives the kinds of one end over all pairs. Each pair of a narrower relation kind must fit a pair of its parent, so an add-on extends the parent too.

## The add-on of datastores

The entry `@mark1russell7/ontology/datastore` has the grammar of a catalog. A catalog tells which tables, columns and links one datastore has. It also has the namespaces and the containers of each other shape, for example a document collection or a graph.

```ts
import { spineRegistry } from "@mark1russell7/ontology";
import { DATASTORE, datastoreRecordJsonSchemas } from "@mark1russell7/ontology/datastore";

const registry = spineRegistry(DATASTORE);
const { tables, columns, containers } = datastoreRecordJsonSchemas(); // the JSON Schema of each record of a catalog
```

| Part | Names |
| --- | --- |
| Kinds of tables | `store`, `table`, `view` (a subkind of `table`), `column`, `link`, `index` |
| Kinds of the other shapes | `namespace`, `container`, `field`, `key`, `rule`, `container-relation`, `feature` |
| Relation kinds of tables | `holds-table`, `holds-link`, `has-column`, `has-index`, `indexes-column`, `joins-table`, `refers-through`, `owns-join-table`, `reads-record` |
| Relation kinds of the other shapes | `holds-namespace`, `holds-container`, `holds-relation`, `holds-feature`, `in-namespace`, `has-field`, `has-key`, `has-rule`, `indexes-field`, `holds-value-of`, `checks-value-of`, `joins-container`, `joins-through`, `has-type`, `feature-of` |

- The id of a catalog record is the last part of the entity id, so a kind has no attribute `id`.
- The field `kind` of a record gets the name of its kind: `table_kind`, `field_kind`, `index_kind` or `feature_kind`.
- A record of the collection `relations` has the kind `container-relation`, because the spine has a kind `relation`.
- The kind `store` adds no attributes, because no record of a catalog holds a store.
- The records and their checks are in [`@procedures/datastore`](https://github.com/mark1russell7/client/tree/main/packages/datastore). A drift test compares each collection of a catalog, and it fails when a field is in only one of the two.

## Rules across attributes

A kind can have requirements: when each attribute of `when` has its value, each attribute of `then` has a value. A subkind gets the requirements of its parent.

```ts
const task = {
  name: "task",
  parent: "entity",
  mode: "occurrent",
  description: "A task.",
  attributes: { state: z.enum(["planned", "done"]), due: z.string().optional() },
  requirements: [{ description: "a planned task has a due date", when: { state: "planned" }, then: ["due"] }],
};
```

The registry refuses a requirement that names an attribute that the kind does not have. The JSON Schema of the kind shows each requirement as `if` and `then` in `allOf`.

## Check entities and edges

- `validateEntity(raw)` checks the attributes of the kind, its ancestors and their facets. It gives the default scope of the kind to an entity with no scope.
- The envelope of an entity or an edge has times of RFC 3339 with at most 9 digits after the point of a second. The instant of `valid_from` is not after the instant of `valid_to`. The check compares instants, not texts, thus `01:00+02:00` comes before `00:00Z`. Each source id is an entity id.
- With an audience, the registry refuses an entity or an edge with a scope above it, and a kind with such a default scope.
- `validateEdge(raw, kindOf)` checks the kinds of the ends and of the role fillers, and the qualifiers. It gives the edge with its id.
- `relationIdOf(edge)` gives the id of a relation from the key of its kind. A symmetric kind gives one id for the two orders.
- `toGraph()` gives the registry as data: an entity for each kind and facet, and the edges between them.

## Claims under conditions

```ts
import { rangeMeets } from "@mark1russell7/ontology";

rangeMeets(">=2.6.12", "6.6"); // "all": the range allows each 6.6 release
rangeMeets("=6.6.87.2", "6.6"); // "some": the range allows one 6.6 release
rangeMeets(">=6.15", "6.6"); // "none"
```

A condition is `{ of, versions }`, `{ on }`, `{ architecture }` or `{ population }`. `conditionSchema` refuses a range with no version in it.

## Generate the stores

```ts
import { generateAll } from "@mark1russell7/ontology";
import { staleGenerated, writeGenerated } from "@mark1russell7/ontology/node";

const files = generateAll(registry, { header: "-- Generated by pnpm generate. Do not edit by hand." });
await writeGenerated(registry, "generated");
const stale = await staleGenerated(registry, "generated"); // [] when the files are current
```

| File | Contents |
| --- | --- |
| `duckdb.sql` | The tables `entities` and `edges`, and a view `v_<kind>` with a column for each attribute that can have a value. A quantity gives a number column and a unit column. The envelope columns are `envelope_scope`, `envelope_valid_from`, `envelope_valid_to` and `envelope_observed_at`. |
| `sqlite.sql` | The tables `entities` and `edges`, with JSON attributes. |
| `registry.json` | Each kind and each relation kind, with the JSON Schema of its attributes and qualifiers. |
| `jsonschema.json` | The JSON Schemas of an entity, an edge and the full attributes of each kind. |

Put `staleGenerated` in a test, so that CI fails when a kind changes and the generated files do not.

## License

MIT
