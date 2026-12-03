---
"@mark1russell7/ontology": minor
---

The registry keeps more rules of a strict add-on. Records that were correct can become incorrect, so this release is a MINOR before 1.0.

- The check of `valid_from` and `valid_to` compares the two instants, with the nanoseconds and the offsets. It does not compare their texts.
- A time of an envelope has at most 9 digits after the point of a second.
- Each id of `source_ids` in an envelope is an entity id.
- A registry input can give an `audience`. The registry refuses a record, an edge or a default scope above it. `composeRegistryInput` gives the narrowest audience of the parts.
- An extension adds one pair of ends to a relation kind, not more kinds to each end alone. The new field `ends` of a relation kind holds the pairs. `endsOf` and `kindsAt` read them.
- The DuckDB view of a kind has no column of an attribute that refuses each value (`z.never()`). A kind gives that schema to an attribute of its parent that it does not have.
