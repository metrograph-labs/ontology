/** The inputs and the outputs of the procedures `work.items.*`, as zod schemas. This module is internal: the entry `/procedures` exports its types. */
import { z } from "zod";
import { FLOW_MAX_DAYS, WORK_FLOW_FILTERS, type FlowForecast, type WorkFlow, type WorkFlowFilters } from "./flow.ts";
import { IMPACT_FACTOR_MAX } from "./impact-fields.ts";
import { PRIORITIES, SIZES, type PartState, type Priority, type Size } from "./item.ts";
import { LAYERS, WORK_LEVELS, type WorkLevel } from "./refs.ts";
import { STATUSES, type Status } from "./status.ts";
import type { WorkLinkSet, WorkNode, WorkTree } from "./tree.ts";
import type { AreaStat, ProgressPoint, StatusCounts } from "./backlog.ts";

const name = z.string().min(1).max(200);
const names = z.array(name).min(1).max(200);
const day = z.string().describe("A day, YYYY-MM-DD");
const status = z.enum(STATUSES);
const limit = (most: number): z.ZodOptional<z.ZodNumber> => z.number().int().min(1).max(most).optional();

/** The input of `work.items.list`. */
export interface ItemListInput {
  readonly trackers?: readonly string[] | undefined;
  readonly status?: Status | "open" | "ready" | undefined;
  readonly area?: string | undefined;
  readonly limit?: number | undefined;
}

export const itemListInput: z.ZodType<ItemListInput> = z.object({
  trackers: names.optional().describe("The trackers. The default is each tracker of the store"),
  status: z.enum([...STATUSES, "open", "ready"]).optional().describe("Only the items with this status. open: not done and not dropped. ready: a person can start it now"),
  area: name.optional().describe("Only the items of this area"),
  limit: limit(5000).describe("The most items of the answer. The default is 200"),
}).strict();

/** One row of `work.items.list`. */
export interface ItemRow {
  readonly ref: string;
  readonly title: string;
  readonly status: Status;
  readonly level: WorkLevel;
  readonly area: string;
  readonly priority: Priority | null;
  readonly size: Size | null;
  readonly score: number;
  readonly ready: boolean;
  readonly stale: boolean;
  /** The count of the open items that wait for this item. */
  readonly unblocks: number;
  /** The open records that the item waits for: an id of its own tracker, or `<tracker>/<id>`. They hold the flag `ready`. */
  readonly openDeps: readonly string[];
  /** The dependencies that name no known record. The flag `ready` does not read them. */
  readonly outside: readonly string[];
}

/** The output of `work.items.list`. `total` is the count of the items that pass the filter. */
export interface ItemListOutput {
  readonly total: number;
  readonly items: readonly ItemRow[];
}

export const itemListOutput: z.ZodType<ItemListOutput> = z.object({
  total: z.number(),
  items: z.array(z.object({
    ref: z.string(), title: z.string(), status, level: z.enum(WORK_LEVELS), area: z.string(), priority: z.enum(PRIORITIES).nullable(), size: z.enum(SIZES).nullable(),
    score: z.number(), ready: z.boolean(), stale: z.boolean(), unblocks: z.number(), openDeps: z.array(z.string()), outside: z.array(z.string()),
  })),
});

/** The input of `work.items.progress`. */
export interface ProgressInput {
  readonly tracker: string;
}

export const progressInput: z.ZodType<ProgressInput> = z.object({ tracker: name.describe("The tracker") }).strict();

/** The output of `work.items.progress`. */
export interface ProgressOutput {
  readonly tracker: string;
  readonly today: string;
  readonly counts: StatusCounts;
  /** The share of the items that are done, from 0 to 1, with no dropped item. */
  readonly doneShare: number;
  readonly areas: readonly AreaStat[];
  readonly progress: readonly ProgressPoint[];
  readonly undated: number;
  /** The ids of the ready items, the highest score first. */
  readonly next: readonly string[];
  /** The ids of the longest chain of open items, the first step first. */
  readonly longest: readonly string[];
}

const counts: z.ZodType<StatusCounts> = z.object({
  active: z.number(), waiting: z.number(), blocked: z.number(), later: z.number(), done: z.number(), dropped: z.number(), ready: z.number(), total: z.number(),
});

export const progressOutput: z.ZodType<ProgressOutput> = z.object({
  tracker: z.string(), today: day, counts, doneShare: z.number(),
  areas: z.array(z.object({ key: z.string(), label: z.string(), what: z.string(), counts, doneShare: z.number(), workLeft: z.number() })),
  progress: z.array(z.object({ day, done: z.number(), scope: z.number() })),
  undated: z.number(), next: z.array(z.string()), longest: z.array(z.string()),
});

/** The input of `work.items.tree`. */
export interface TreeInput {
  readonly trackers?: readonly string[] | undefined;
  readonly goal?: string | undefined;
  readonly closed?: boolean | undefined;
}

export const treeInput: z.ZodType<TreeInput> = z.object({
  trackers: names.optional().describe("Only the records of these trackers"),
  goal: name.optional().describe("Only this goal: its id, or <tracker>/<id>"),
  closed: z.boolean().optional().describe("Also show the closed records with no parent"),
}).strict();

const linkSet: z.ZodType<WorkLinkSet> = z.object({ blocks: z.array(z.string()), partOf: z.array(z.string()), relates: z.array(z.string()), replacedBy: z.array(z.string()) });
const PART_STATES = ["done", "active", "left", "dropped"] as const satisfies readonly PartState[];

const node: z.ZodType<WorkNode> = z.object({
  key: z.string(),
  level: z.enum(["product", "goal", "part", "epic", "item", "subtask", "none"]),
  tracker: z.string().nullable(), id: z.string(), title: z.string(),
  status: z.union([status, z.enum(PART_STATES)]).nullable(),
  gauge: z.object({ done: z.number(), total: z.number(), unit: z.enum(["subtasks", "items"]), share: z.number() }).nullable(),
  points: z.number().nullable(),
  sum: z.object({ total: z.number(), done: z.number(), share: z.number(), unpointed: z.number() }).nullable(),
  layer: z.enum(LAYERS).nullable(), size: z.enum(SIZES).nullable(),
  links: z.object({ out: linkSet, back: linkSet }).exactOptional(),
  replacedBy: z.object({ ends: z.array(z.string()), missing: z.array(z.string()), cycle: z.boolean() }).exactOptional(),
  get children(): z.ZodType<readonly WorkNode[]> { return z.array(node); },
});

/** The output of `work.items.tree`: the tree, and the documents of other trackers that the store cannot read. A link to such a document has no place in the tree. */
export interface TreeOutput extends WorkTree {
  readonly unreadable: readonly { readonly tracker: string; readonly doc: string; readonly message: string }[];
}

export const treeOutput: z.ZodType<TreeOutput> = z.object({
  unreadable: z.array(z.object({ tracker: z.string(), doc: z.string(), message: z.string() })),
  roots: z.array(node),
  counts: z.object({ goals: z.number(), epics: z.number(), items: z.number(), noParent: z.number(), closedNoParent: z.number() }),
});

/** The input of `work.items.forecast`: the filters of the flow. */
export type ForecastInput = WorkFlowFilters;

export const forecastInput: z.ZodType<ForecastInput> = WORK_FLOW_FILTERS;

const count = z.object({ items: z.number(), points: z.number() });
const group = z.object({ name: z.string(), items: z.number(), points: z.number() });
const forecast: z.ZodType<FlowForecast> = z.object({
  kind: z.enum(["band", "late", "none", "short", "empty"]), open: z.number(), done: z.number(), made: z.number(),
  low: z.number().nullable(), high: z.number().nullable(), lowDay: day.nullable(), highDay: day.nullable(),
});

export const forecastOutput: z.ZodType<WorkFlow> = z.object({
  from: day, to: day,
  days: z.array(z.object({ day, done: count, made: count, open: count, velocity: z.number() })).max(FLOW_MAX_DAYS),
  openBy: z.object({ area: z.array(group), layer: z.array(group) }),
  totals: z.object({ done: count, made: count, open: count }),
  forecast: z.object({ items: forecast, points: forecast }),
  pointed: z.number(), unpointed: z.number(), undated: z.number(),
});

/** One changed factor of a link, for a question "what if". */
export interface FactorChange {
  readonly from: string;
  readonly to: string;
  readonly factor: number;
}

/** The input of `work.items.impact`. */
export interface ImpactInput {
  readonly ref: string;
  readonly factors?: readonly FactorChange[] | undefined;
}

export const impactInput: z.ZodType<ImpactInput> = z.object({
  ref: name.describe("The item or the epic, <tracker>/<id>"),
  factors: z.array(z.object({ from: name, to: name, factor: z.number().min(0).max(IMPACT_FACTOR_MAX) }).strict()).max(200).optional().describe("Other factors for some links. The store does not change"),
}).strict();

/** The saved hours of one record. */
export interface SavedHours {
  readonly ref: string;
  readonly title: string;
  readonly direct: number;
  readonly total: number;
}

/** The output of `work.items.impact`, in hours. */
export interface ImpactOutput {
  readonly ref: string;
  readonly title: string;
  readonly level: WorkLevel;
  /** The hours that the links save, and the hours after each later step. */
  readonly direct: number;
  readonly total: number;
  /** The total with no hour counted two times. For an item, it is the total. */
  readonly together: number;
  /** The open items that get faster, for an item. It is empty for an epic. */
  readonly targets: readonly SavedHours[];
  /** The effect of each open item of an epic. It is empty for an item. */
  readonly tasks: readonly SavedHours[];
  /** The links of an item, with the hours that each one saves alone. */
  readonly links: readonly { readonly to: string; readonly factor: number; readonly why: string; readonly targets: number; readonly hours: number; readonly saved: number }[];
}

const saved = z.object({ ref: z.string(), title: z.string(), direct: z.number(), total: z.number() });

export const impactOutput: z.ZodType<ImpactOutput> = z.object({
  ref: z.string(), title: z.string(), level: z.enum(WORK_LEVELS), direct: z.number(), total: z.number(), together: z.number(),
  targets: z.array(saved), tasks: z.array(saved),
  links: z.array(z.object({ to: z.string(), factor: z.number(), why: z.string(), targets: z.number(), hours: z.number(), saved: z.number() })),
});

/** The input of `work.items.rank`. */
export interface RankInput {
  readonly limit?: number | undefined;
}

export const rankInput: z.ZodType<RankInput> = z.object({ limit: limit(1000).describe("The most items of the answer. The default is 20") }).strict();

/** The output of `work.items.rank`: the open items that save the most hours. `total` is the count of the items that save time. */
export interface RankOutput {
  readonly total: number;
  readonly items: readonly SavedHours[];
}

export const rankOutput: z.ZodType<RankOutput> = z.object({ total: z.number(), items: z.array(saved) });

/** The input of `work.items.check`. */
export interface CheckInput {
  readonly trackers?: readonly string[] | undefined;
  readonly limit?: number | undefined;
}

export const checkInput: z.ZodType<CheckInput> = z.object({
  trackers: names.optional().describe("Only the problems of these trackers. The check still reads the whole store"),
  limit: limit(5000).describe("The most errors and the most warnings of the answer. The default is 200"),
}).strict();

/** One problem of a document. `rule` is null for a problem of a field that has no rule id. */
export interface CheckProblem {
  readonly tracker: string;
  readonly doc: string;
  readonly field: string;
  readonly rule: string | null;
  readonly message: string;
}

/**
 * The output of `work.items.check`. The counts have each problem, also the problems after the limit.
 * `counted` has the count of the problems of each rule of `COUNT_ONLY_RULES`. They are not in the warnings, so they do not hide another warning.
 */
export interface CheckOutput {
  readonly errorCount: number;
  readonly warningCount: number;
  readonly counted: Readonly<Record<string, number>>;
  readonly errors: readonly CheckProblem[];
  readonly warnings: readonly CheckProblem[];
}

const problem = z.object({ tracker: z.string(), doc: z.string(), field: z.string(), rule: z.string().nullable(), message: z.string() });

export const checkOutput: z.ZodType<CheckOutput> = z.object({ errorCount: z.number(), warningCount: z.number(), counted: z.record(z.string(), z.number()), errors: z.array(problem), warnings: z.array(problem) });
