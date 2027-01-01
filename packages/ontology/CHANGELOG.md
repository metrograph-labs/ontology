# @mark1russell7/ontology

## 0.4.1

### Patch Changes

- Release the files that the current dependencies build. The shipped files differed from npm at the same version, and no code of the package changed (a dependency or tool update).

## 0.4.0

### Minor Changes

- b6cc042: The add-on of datastores has each record of a catalog of `@procedures/datastore` 0.76.
  
  - `datastoreRecordJsonSchemas()` gives the JSON Schema of 11 collections, not of 3. The new ones are `namespaces`, `containers`, `fields`, `keys`, `indexes`, `rules`, `relations` and `features`.
  - The new kinds are `namespace`, `container`, `field`, `key`, `rule`, `container-relation` and `feature`, with 15 relation kinds.
  - A table has the attribute `namespace`.
  
  Breaking: the kind `index` now has the attributes of an index record. An index needs `container`, `name`, `fields` and `index_kind`. Before this change, it took no attributes.

## 0.3.3

### Patch Changes

- 86b0764: The new entry `@mark1russell7/ontology/datastore` has the add-on of datastores: the kinds `store`, `table`, `column`, `link`, `view` and `index`, their relation kinds, and the JSON Schema of the records of a catalog.

## 0.3.2

### Patch Changes

- 896a51e: The package comes from a build with newer versions of the build tools. Its API does not change.

## 0.3.1

### Patch Changes

- Release the files that the current dependencies build. The shipped files differed from npm at the same version, and no code of the package changed (a dependency or tool update).

## 0.3.0

### Minor Changes

- db8c81a: The registry keeps more rules of a strict add-on. Records that were correct can become incorrect, so this release is a MINOR before 1.0.
  
  - The check of `valid_from` and `valid_to` compares the two instants, with the nanoseconds and the offsets. It does not compare their texts.
  - A time of an envelope has at most 9 digits after the point of a second.
  - Each id of `source_ids` in an envelope is an entity id.
  - A registry input can give an `audience`. The registry refuses a record, an edge or a default scope above it. `composeRegistryInput` gives the narrowest audience of the parts.
  - An extension adds one pair of ends to a relation kind, not more kinds to each end alone. The new field `ends` of a relation kind holds the pairs. `endsOf` and `kindsAt` read them.
  - The DuckDB view of a kind has no column of an attribute that refuses each value (`z.never()`). A kind gives that schema to an attribute of its parent that it does not have.

## 0.2.0

### Minor Changes

- 2e850c5: A kind can have requirements: rules across its attributes, as data. The JSON Schema of a kind shows each requirement as `if` and `then`. The attribute `name` of `entity` is now optional. The DuckDB view of a kind names its envelope columns `envelope_scope`, `envelope_valid_from`, `envelope_valid_to` and `envelope_observed_at`, so an attribute of an add-on can have the name `scope`. This change of the view columns is a break for a query of a view.
