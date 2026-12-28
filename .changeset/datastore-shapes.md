---
"@mark1russell7/ontology": minor
---

The add-on of datastores has each record of a catalog of `@procedures/datastore` 0.76.

- `datastoreRecordJsonSchemas()` gives the JSON Schema of 11 collections, not of 3. The new ones are `namespaces`, `containers`, `fields`, `keys`, `indexes`, `rules`, `relations` and `features`.
- The new kinds are `namespace`, `container`, `field`, `key`, `rule`, `container-relation` and `feature`, with 15 relation kinds.
- A table has the attribute `namespace`.

Breaking: the kind `index` now has the attributes of an index record. An index needs `container`, `name`, `fields` and `index_kind`. Before this change, it took no attributes.
