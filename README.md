# ontology

A grammar of kinds and relations, a registry, claims under conditions, and the SQLite, DuckDB and JSON Schema of the kinds.

| Package | What it has |
| --- | --- |
| [`@mark1russell7/ontology`](packages/ontology) | The grammar, the registry, the spine, the claims under conditions, the codegen and the drift test. |
| [`@mark1russell7/work-items`](packages/work-items) | The engine of a backlog: items from any store, with their readiness, progress, forecast and impact on other work. |

The core names no topic. Each topic is an add-on with its kinds. Amounts with units come from [`@mark1russell7/quantity`](https://www.npmjs.com/package/@mark1russell7/quantity).

## Work on the repository

You need Node.js 22.18 or later and pnpm 12.

```sh
corepack enable
pnpm install
pnpm typecheck
pnpm test
pnpm lint:ste
pnpm check:conventions
```

`RELEASING.md` tells how a release works. The prose of this repository is in ASD-STE100 Simplified Technical English.

## License

MIT
