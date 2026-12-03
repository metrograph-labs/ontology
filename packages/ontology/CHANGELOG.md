# @mark1russell7/ontology

## 0.2.0

### Minor Changes

- 2e850c5: A kind can have requirements: rules across its attributes, as data. The JSON Schema of a kind shows each requirement as `if` and `then`. The attribute `name` of `entity` is now optional. The DuckDB view of a kind names its envelope columns `envelope_scope`, `envelope_valid_from`, `envelope_valid_to` and `envelope_observed_at`, so an attribute of an add-on can have the name `scope`. This change of the view columns is a break for a query of a view.
