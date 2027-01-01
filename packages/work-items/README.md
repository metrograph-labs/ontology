# @mark1russell7/work-items

The engine of a backlog. It reads work items from any store, and gives their readiness, their progress, a forecast and their impact on other work.

- **Items.** One reader gives the canonical item of each document. A field with no name in the model stays in `extra`.
- **Backlog.** The open dependencies, the score, the ready items, the areas, the progress of each day and the longest chain of open items.
- **Tree.** The goals, their parts, the epics, the items and the subtasks, with a gauge and the points of each level. An epic can be in an epic.
- **Merges.** An epic that joined another epic names it in `mergedInto`. The backlog closes it, and its links lead to the epic that stands. The tree and the impact give its children to that epic.
- **Flow.** The done, made and open work of each day, and the days to the end of the open work with an 80% band.
- **Impact.** The hours that one item saves in the other open items. No hour counts two times, and a loop of links ends.
- **Rules.** The problems of the documents and of their links. Each problem names its rule, for example `W2`.

The package names no app, no person and no store. The words of the statuses, the areas, the queues and the resources are input data.

## Install

```sh
pnpm add @mark1russell7/work-items zod
```

The entry `/procedures` also needs these peer packages:

```sh
pnpm add @procedures/client @opentelemetry/api @mark1russell7/otel-ts
```

## The entries

| Entry | What it has |
| --- | --- |
| `/items` | The item, its readers, the status words, the parts, the refs and the rules. |
| `/status` | The status words only. It imports nothing. |
| `/backlog` | `buildBacklog`: one tracker with its calculated values. |
| `/tree` | `workTree`: the goals, the epics, the items and the subtasks. |
| `/flow` | `workFlow` and `forecastOf`. |
| `/impact` | `buildImpactGraph` and `impactModel`. |
| `/node` | `folderStore`: a store over JSON files. Only this entry reads files. |
| `/procedures` | `createWorkItemsModule`: the questions about a backlog as procedures. |

The root entry has the pure functions and the interface of a store. It works in a browser.

## A document

A tracker is a set of item documents. Each document is one JSON record with an id. Only `title` and `status` are necessary. A document with no status and the field `done: true` is done.

```json
{
  "title": "The view of the week",
  "status": "active",
  "area": "web",
  "priority": "P1",
  "size": "S",
  "points": 2,
  "parent": "E1",
  "deps": ["A"],
  "created": "2026-12-01",
  "speeds": [{ "to": "site/B", "factor": 1.5, "why": "The view has the data of B." }]
}
```

## Read a backlog

```ts
import { buildBacklog, buildImpactGraph, impactModel, impactRecords, memoryStore, readRecords, workFlow } from "@mark1russell7/work-items";

const store = memoryStore({
  site: {
    items: [
      { id: "A", data: { title: "The data", status: "done", points: 3, created: "2026-12-01", shipped: "2026-12-10" } },
      { id: "B", data: { title: "The view", status: "later", size: "S", points: 2, deps: ["A"], created: "2026-12-08", estimateHours: 4 } },
      { id: "C", data: { title: "The tests", status: "active", created: "2026-12-09", speeds: [{ to: "site/B", factor: 2, why: "Faster checks." }] } },
    ],
  },
});

const today = "2026-12-18";
const { sources, docs } = await readRecords(store);

const backlog = buildBacklog({ docs: docs.get("site") ?? [], today });
backlog.next.map((item) => item.id); // ["B"]

const flow = workFlow({ sources, today });
flow.totals.open; // { items: 2, points: 2 }

const model = impactModel(buildImpactGraph({ records: impactRecords(sources) }));
model.effectOf("site/C").total; // 2, the half of the 4 hours of B
```

## A store of your own

A store has two functions. Each one can give its answer at once or as a promise.

```ts
import type { ItemStore } from "@mark1russell7/work-items";

const store: ItemStore = {
  reads: ["network"],
  trackers: () => database.names(),
  read: async (tracker) => ({ items: await database.items(tracker) }),
};
```

`read` gives null for a tracker that the caller cannot read. When the caller names the tracker, the answer is the error `TRACKER_UNKNOWN`, not an empty tracker. When the caller does not name it, the tracker counts as a document that the store cannot read.

A document that the store cannot read goes in the list `unreadable` of the answer of `read`. An answer that needs its tracker is then the error `STORE_UNREADABLE`. `work.items.tree` reads the whole store, so its output `unreadable` names each such document of the other trackers. `work.items.check` reports each such document, and still checks the others.

## Links across trackers

A dependency, a parent or a merge can name a record of another tracker. `workStates` reads all the trackers one time, and each backlog uses it:

```ts
import { buildBacklog, workStates } from "@mark1russell7/work-items";

const states = workStates(sources);
const backlog = buildBacklog({ docs, tracker: "site", states, today });
```

Without `states`, the backlog knows its own tracker only. The procedures always give it.

## Procedures

`createWorkItemsModule({ store })` gives the module for `createRegistry()` of `@procedures/client`. Thus one call works in process, over HTTP, over WebSocket, in a CLI and as an MCP tool.

| Procedure | Answer |
| --- | --- |
| `work.items.list` | The items with their score and their readiness, the highest score first. |
| `work.items.progress` | The counts, the areas and the done items of each day of one tracker. |
| `work.items.tree` | The goals, the epics, the items and the subtasks, with their gauges. |
| `work.items.forecast` | The work of each day, and the days to the end of the open work. |
| `work.items.impact` | The hours that one item or epic saves, also with other factors. |
| `work.items.rank` | The open items that save the most hours. |
| `work.items.check` | The problems of the documents and of their links. `counted` has the rules that only count. |

Each procedure only reads. The settings give the clock, the local day, the status words, the labels of the areas, and the queues and resources of the impact.

## Telemetry

The procedures use the API of OpenTelemetry. The program registers the providers.

- Each call has a span with the name of the procedure. The read of the store has the span `work.items.store.read` under it.
- The histogram `work.items.duration` has the duration of each call in seconds, with `rpc.method` and `work.items.outcome`. Its count gives the rate and the errors.
- A failed call and a failed read of the store each give one error record, `work.items.failure`. The record has the class of the error and the link to its trace. A check that finds errors gives a warning with the counts.

No signal has the title or another text of an item, and no signal has the message of an error.

## What it does not do

The forecast is a flat count: the open work divided by the net pace of the last days. A simulation of the backlog with its dependencies is the work of [`@mark1russell7/scheduler`](https://github.com/mark1russell7/scheduler).

## License

MIT
