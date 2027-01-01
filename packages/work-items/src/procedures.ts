/**
 * The entry `/procedures`: the questions about a backlog as procedures over one store. An import registers nothing.
 *
 * The peer packages of this entry are optional. Thus a page that uses only the pure functions does not install them.
 */
import { createProcedure, defineModule, type AnyProcedure, type Effects, type ProcedureModule } from "@procedures/client";
import { buildBacklog, type AreaLabel, type Backlog } from "./backlog.ts";
import { workFlow, type WorkFlow } from "./flow.ts";
import { IMPACT_RESOURCES, impactProblems } from "./impact-fields.ts";
import { buildImpactGraph, epicsAbove, impactRecords, type ImpactGraphInput, type ImpactRecord } from "./impact-graph.ts";
import { edgeKey, impactModel, type ImpactModel } from "./impact-model.ts";
import { isOpen, readItem } from "./item.ts";
import { lostLinks } from "./links.ts";
import { donePartsProblem } from "./parts.ts";
import { levelOf, mergesOf, workRefOf } from "./refs.ts";
import { blockedByProblems, COUNT_ONLY_RULES, dependencyCycles, documentProblems, workFieldProblems, workIssues } from "./rules.ts";
import {
  checkInput, checkOutput, forecastInput, forecastOutput, impactInput, impactOutput, itemListInput, itemListOutput, progressInput, progressOutput, rankInput, rankOutput, treeInput, treeOutput,
  type CheckInput, type CheckOutput, type CheckProblem, type ForecastInput, type ImpactInput, type ImpactOutput, type ItemListInput, type ItemListOutput, type ProgressInput, type ProgressOutput, type RankInput, type RankOutput, type SavedHours, type TreeInput, type TreeOutput,
} from "./schema.ts";
import type { StatusWords } from "./status.ts";
import { readRecords, requireReadable, WorkItemsError, type ItemStore, type StoreRecords } from "./store.ts";
import { log, observed, observedRead, WORK_ITEMS_ATTRIBUTES } from "./telemetry.ts";
import { PRODUCT_GOALS, workTree } from "./tree.ts";

export type {
  CheckInput, CheckOutput, CheckProblem, FactorChange, ForecastInput, ImpactInput, ImpactOutput, ItemListInput, ItemListOutput, ItemRow, ProgressInput, ProgressOutput, RankInput, RankOutput, SavedHours, TreeInput, TreeOutput,
} from "./schema.ts";
export { STORE_READ_SPAN, WORK_ITEMS_ATTRIBUTES, WORK_ITEMS_DURATION, WORK_ITEMS_FAILURE, WORK_ITEMS_SCOPE } from "./telemetry.ts";

/** The settings of the program for the procedures. */
export interface WorkItemsSettings {
  /** The store of the items. It gives only the trackers that the caller can read. */
  readonly store: ItemStore;
  /** The clock. The default is the clock of the computer. */
  readonly now?: () => Date;
  /** The local day of a time, `YYYY-MM-DD`. The default is the day in UTC. */
  readonly dayOf?: (now: Date) => string;
  /** The status words of the store. The default is `STATUS_WORDS`. */
  readonly words?: StatusWords;
  /** The labels of the areas of a tracker, in their order. */
  readonly areas?: (tracker: string) => Readonly<Record<string, AreaLabel>>;
  /** The tracker of the product goals. The default is `PRODUCT_GOALS`. */
  readonly goalTracker?: string;
  /** The seed of the draws of the forecast. The default is `FORECAST_SEED`. */
  readonly seed?: number;
  /** The queues, the resources and the hours of the impact. */
  readonly impact?: Omit<ImpactGraphInput, "records">;
}

/**
 * This function gives the procedures of a store.
 *
 * - `work.items.list` gives the items with their score and their readiness, the highest score first.
 * - `work.items.progress` gives the counts, the areas and the done items of each day of one tracker.
 * - `work.items.tree` gives the goals, the epics, the items and the subtasks, with their roll-ups.
 * - `work.items.forecast` gives the done, made and open work of each day, and the band of days to the end of the open work.
 * - `work.items.impact` gives the hours that one item or epic saves in other open items.
 * - `work.items.rank` gives the open items that save the most hours.
 * - `work.items.check` gives the problems of the documents and of their links.
 */
export function createWorkItemsProcedures(settings: WorkItemsSettings): AnyProcedure[] {
  const { store } = settings;
  // A store that does not name its resources gives effects with an unknown read. No procedure writes.
  const effects: Effects = { ...(store.reads === undefined ? {} : { reads: store.reads }), writes: [] };
  const words = settings.words === undefined ? {} : { words: settings.words };
  const resources = settings.impact?.resourceShares === undefined ? IMPACT_RESOURCES : Object.keys(settings.impact.resourceShares);
  const goalTracker = settings.goalTracker ?? PRODUCT_GOALS;
  const clock = (): { readonly now: number; readonly today: string } => {
    const now = (settings.now ?? (() => new Date()))();
    return { now: now.getTime(), today: (settings.dayOf ?? ((time: Date) => time.toISOString().slice(0, 10)))(now) };
  };
  // A document that the store cannot read stops an answer that needs its tracker. `needs` has these trackers. With undefined, it is each tracker of the read, and an empty list is none.
  const read = async (trackers?: readonly string[], needs: readonly string[] | undefined = trackers, collections: readonly string[] = ["items"]): Promise<StoreRecords> => {
    const records = await observedRead(async () => requireReadable(await readRecords(store, trackers, settings.words, "give"), needs, collections), ({ sources }) => ({
      [WORK_ITEMS_ATTRIBUTES.trackers]: sources.length,
      [WORK_ITEMS_ATTRIBUTES.items]: sources.reduce((sum, source) => sum + source.items.length, 0),
    }));
    if (records.unreadable.length > 0) log.warn("The store has documents that it cannot read.", { [WORK_ITEMS_ATTRIBUTES.unreadable]: records.unreadable.length });
    return records;
  };
  // The backlog of each tracker. A dependency can name an item of another tracker, so the read also has these trackers.
  const backlogs = async (trackers?: readonly string[]): Promise<{ readonly tracker: string; readonly backlog: Backlog }[]> => {
    const records = await read(trackers);
    const named = new Set(records.sources.flatMap(({ tracker, items }) => items.flatMap((item) => item.deps.flatMap((dep) => workRefOf(dep, tracker)?.tracker ?? []))));
    const more = [...named].some((tracker) => !records.docs.has(tracker)) ? (await store.trackers()).filter((tracker) => named.has(tracker) && !records.docs.has(tracker)) : [];
    const sources = [...records.sources, ...(more.length === 0 ? [] : (await read(more, [])).sources)];
    const merges = mergesOf(sources);
    const open = new Map<string, boolean>(sources.flatMap(({ tracker, items }) => items.map((item) => [`${tracker}/${item.id}`, isOpen(merges.closed(tracker, item).status)] as const)));
    const settled = new Map([...open.keys()].map((key) => [key, open.get(merges.standing(key)) === false]));
    const time = clock();
    return [...records.docs].map(([tracker, docs]) => ({ tracker, backlog: buildBacklog({ docs, tracker, settled, ...time, ...words, areas: settings.areas?.(tracker) ?? {} }) }));
  };
  const impact = async (): Promise<{ readonly records: ReadonlyMap<string, ImpactRecord>; readonly model: ImpactModel }> => {
    const records = impactRecords((await read()).sources, resources);
    return { records: new Map(records.map((record) => [record.ref, record])), model: impactModel(buildImpactGraph({ ...settings.impact, records })) };
  };
  const meta = <A extends readonly string[]>(description: string, args: A): { description: string; args: A; shorts: Record<string, never>; output: "json"; effects: Effects } =>
    ({ description, args, shorts: {}, output: "json", effects });

  const list = createProcedure()
    .path(["work", "items", "list"])
    .input(itemListInput)
    .output(itemListOutput)
    .meta(meta("List the items of a backlog with their score and their readiness, the highest score first", []))
    .handler((input: ItemListInput): Promise<ItemListOutput> => observed("work.items.list", async () => {
      const rows = (await backlogs(input.trackers)).flatMap(({ tracker, backlog }) => backlog.items.map((item) => ({ tracker, item })));
      const keep = rows.filter(({ item }) =>
        (input.area === undefined || item.area === input.area) &&
        (input.status === undefined || (input.status === "ready" ? item.ready : input.status === "open" ? isOpen(item.status) : item.status === input.status)));
      // The sort is stable, so items with one score keep the order of their tracker.
      keep.sort((a, b) => b.item.score - a.item.score);
      return {
        total: keep.length,
        items: keep.slice(0, input.limit ?? 200).map(({ tracker, item }) => ({
          ref: `${tracker}/${item.id}`, title: item.title, status: item.status, level: levelOf(item), area: item.area, priority: item.priority, size: item.size,
          score: item.score, ready: item.ready, stale: item.stale, unblocks: item.unblocks, openDeps: item.openDeps, outside: item.outside,
        })),
      };
    }))
    .build();

  const progress = createProcedure()
    .path(["work", "items", "progress"])
    .input(progressInput)
    .output(progressOutput)
    .meta(meta("Give the progress of one tracker: the counts, the areas, the done items of each day, the next items and the longest chain", ["tracker"]))
    .handler(({ tracker }: ProgressInput): Promise<ProgressOutput> => observed("work.items.progress", async () => {
      const { backlog } = (await backlogs([tracker]))[0]!;
      const { today, counts, areas, undated } = backlog;
      const counted = counts.total - counts.dropped;
      return {
        tracker, today, counts, doneShare: counted > 0 ? counts.done / counted : 0, areas, progress: backlog.progress, undated,
        next: backlog.next.map((item) => item.id), longest: backlog.longest.map((item) => item.id),
      };
    }))
    .build();

  const tree = createProcedure()
    .path(["work", "items", "tree"])
    .input(treeInput)
    .output(treeOutput)
    .meta(meta("Give the tree of the work: the goals, the epics, the items and the subtasks, with their gauges and points", []))
    .handler((input: TreeInput): Promise<TreeOutput> => observed("work.items.tree", async () => {
      // A link can name a record of another tracker, so the tree reads the whole store.
      const { sources, goals, unreadable } = withTrackers(await read(undefined, input.trackers, ["items", "goals"]), input.trackers);
      const wanted = input.goal?.trim();
      if (wanted !== undefined && !goals.some(({ tracker, goal }) => `${tracker}/${goal.id}` === wanted || (tracker === goalTracker && goal.id === wanted))) throw new WorkItemsError("GOAL_UNKNOWN", `The store has no goal ${JSON.stringify(wanted)}.`);
      const tree = workTree({
        sources, goals, goalTracker,
        ...(input.trackers === undefined ? {} : { trackers: input.trackers }),
        ...(input.goal === undefined ? {} : { goal: input.goal }),
        ...(input.closed === undefined ? {} : { closed: input.closed }),
      });
      return { ...tree, unreadable: unreadable.filter(({ doc }) => !doc.startsWith("ideas/")) };
    }))
    .build();

  const forecast = createProcedure()
    .path(["work", "items", "forecast"])
    .input(forecastInput)
    .output(forecastOutput)
    .meta(meta("Give the done, made and open work of each day, and the days to the end of the open work with an 80% band", []))
    .handler((filters: ForecastInput): Promise<WorkFlow> => observed("work.items.forecast", async () =>
      workFlow({ sources: (await read(filters.trackers)).sources, today: clock().today, filters, ...(settings.seed === undefined ? {} : { seed: settings.seed }) })))
    .build();

  const impactOf = createProcedure()
    .path(["work", "items", "impact"])
    .input(impactInput)
    .output(impactOutput)
    .meta(meta("Give the hours that one open item or epic saves in the other open items, also with other factors", ["ref"]))
    .handler((input: ImpactInput): Promise<ImpactOutput> => observed("work.items.impact", async () => {
      const { records, model } = await impact();
      const record = records.get(input.ref);
      if (record === undefined) throw new WorkItemsError("ITEM_UNKNOWN", `The store has no item ${JSON.stringify(input.ref)}.`);
      const links = new Set(model.graph.edges.map(edgeKey));
      const lost = input.factors?.find((change) => !links.has(edgeKey(change)));
      if (lost !== undefined) throw new WorkItemsError("LINK_UNKNOWN", `The open items have no link from ${JSON.stringify(lost.from)} to ${JSON.stringify(lost.to)}, so its factor has no effect.`);
      const factors = new Map((input.factors ?? []).map((change) => [edgeKey(change), change.factor]));
      const titled = (rows: readonly { readonly ref: string; readonly direct: number; readonly total: number }[]): SavedHours[] =>
        rows.map(({ ref, direct, total }) => ({ ref, title: records.get(ref)?.title ?? ref, direct, total }));
      const base = { ref: record.ref, title: record.title, level: record.level };
      if (record.level === "epic") {
        // An epic can hold an epic, so its items are the items at each depth below it.
        const above = epicsAbove([...records.values()]);
        const { direct, total, together, tasks } = model.effectOfSet(model.graph.items.filter((item) => above(item.ref).includes(record.ref)).map((item) => item.ref), factors);
        return { ...base, direct, total, together, targets: [], tasks: titled(tasks), links: [] };
      }
      const { direct, total, targets } = model.effectOf(record.ref, factors);
      const own = model.linksOf(record.ref, factors).map((link) => ({ to: link.to, factor: link.factor, why: link.why, targets: link.targets, hours: link.hours, saved: link.saved }));
      return { ...base, direct, total, together: total, targets: titled(targets), tasks: [], links: own };
    }))
    .build();

  const rank = createProcedure()
    .path(["work", "items", "rank"])
    .input(rankInput)
    .output(rankOutput)
    .meta(meta("List the open items that save the most hours in the other open items", []))
    .handler((input: RankInput): Promise<RankOutput> => observed("work.items.rank", async () => {
      const { model } = await impact();
      const from = new Set(model.graph.edges.map((edge) => edge.from));
      const rows = model.graph.items.filter((item) => from.has(item.ref)).map(({ ref, title }): SavedHours => {
        const { direct, total } = model.effectOf(ref);
        return { ref, title, direct, total };
      }).filter((row) => row.total > 0).sort((a, b) => b.total - a.total);
      return { total: rows.length, items: rows.slice(0, input.limit ?? 20) };
    }))
    .build();

  const check = createProcedure()
    .path(["work", "items", "check"])
    .input(checkInput)
    .output(checkOutput)
    .meta(meta("Give the problems of the items and of their links: bad fields, refs that name nothing, and cycles", []))
    .handler((input: CheckInput): Promise<CheckOutput> => observed("work.items.check", async () => {
      const records = withTrackers(await read(undefined, []), input.trackers);
      const found = problemsOf(records, settings.words, resources, goalTracker);
      const wanted = ({ tracker }: CheckProblem): boolean => input.trackers?.includes(tracker) ?? true;
      const errors = found.errors.filter(wanted);
      const all = found.warnings.filter(wanted);
      const isCounted = ({ rule }: CheckProblem): boolean => rule !== null && COUNT_ONLY_RULES.has(rule);
      const warnings = all.filter((problem) => !isCounted(problem));
      const counted: Record<string, number> = {};
      for (const { rule } of all.filter(isCounted)) counted[rule!] = (counted[rule!] ?? 0) + 1;
      // A broken store is a fact for the program, also when the caller does not read the answer.
      if (errors.length > 0) log.warn("The check of the items found errors.", { [WORK_ITEMS_ATTRIBUTES.errors]: errors.length, [WORK_ITEMS_ATTRIBUTES.warnings]: warnings.length });
      const most = input.limit ?? 200;
      return { errorCount: errors.length, warningCount: warnings.length, counted, errors: errors.slice(0, most), warnings: warnings.slice(0, most) };
    }, ({ errorCount, warningCount }) => ({ [WORK_ITEMS_ATTRIBUTES.errors]: errorCount, [WORK_ITEMS_ATTRIBUTES.warnings]: warningCount })))
    .build();

  return [list, progress, tree, forecast, impactOf, rank, check];
}

/** This function gives the records of the whole store when they have each wanted tracker. A name that the store does not have gives an error. */
function withTrackers(records: StoreRecords, wanted: readonly string[] | undefined): StoreRecords {
  const missing = wanted?.find((tracker) => !records.docs.has(tracker));
  if (missing !== undefined) throw new WorkItemsError("TRACKER_UNKNOWN", `The store has no tracker ${JSON.stringify(missing)}.`);
  return records;
}

/** This function gives the problems of each document, and the problems that read more than one document. */
function problemsOf(records: StoreRecords, words: StatusWords | undefined, resources: readonly string[], goalTracker: string): { readonly errors: CheckProblem[]; readonly warnings: CheckProblem[] } {
  const errors: CheckProblem[] = [];
  const warnings: CheckProblem[] = [];
  for (const { tracker, doc, message } of records.unreadable) errors.push({ tracker, doc, field: "", rule: null, message });
  for (const [tracker, docs] of records.docs) {
    const add = (id: string, field: string, rule: string | null, message: string): void => { errors.push({ tracker, doc: `items/${id}`, field, rule, message }); };
    const ids = new Map<string, string>();
    for (const { id, data } of docs) {
      // The id of an item comes from its field `id`, or else from the document. The views read only the first item of an id.
      const own = readItem({ id, data }).id;
      const first = ids.get(own);
      if (first === undefined) ids.set(own, id);
      else add(id, "id", "D5", `The id ${JSON.stringify(own)} is also the id of the document ${first}, so no view shows this document.`);
      for (const { level, field, message, rule } of [...documentProblems(data, words), ...workFieldProblems(data, words)]) (level === "error" ? errors : warnings).push({ tracker, doc: `items/${id}`, field, rule, message });
      for (const message of blockedByProblems(data, words)) add(id, "blockedBy", null, message);
      for (const message of impactProblems(data, resources)) add(id, "speeds", "I1", message);
      const parts = donePartsProblem(data, words);
      if (parts !== null) add(id, "parts", null, parts);
    }
  }
  // A cycle can go across trackers. Each tracker of the cycle gets the problem one time.
  for (const cycle of dependencyCycles(records.sources)) {
    for (const tracker of new Set(cycle.map((key) => key.slice(0, key.indexOf("/"))))) {
      const shown = (key: string): string => (key.startsWith(`${tracker}/`) ? key.slice(tracker.length + 1) : key);
      const first = cycle.find((key) => key.startsWith(`${tracker}/`))!;
      errors.push({ tracker, doc: `items/${shown(first)}`, field: "deps", rule: null, message: `The dependencies make a cycle: ${cycle.map(shown).join(" -> ")}.` });
    }
  }
  const links = workIssues(records.sources, true);
  const row = ({ tracker, doc, field, rule, message }: CheckProblem): CheckProblem => ({ tracker, doc, field, rule, message });
  return { errors: [...errors, ...links.errors.map(row)], warnings: [...warnings, ...links.warnings.map(row), ...lostLinks(records, { goalTracker, resources }).map(row)] };
}

/** This function gives the module of the procedures of a store, for `createRegistry()`. */
export function createWorkItemsModule(settings: WorkItemsSettings): ProcedureModule {
  return defineModule("@mark1russell7/work-items", createWorkItemsProcedures(settings));
}
