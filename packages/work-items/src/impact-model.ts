/**
 * The impact of the open items on the other work, in hours. The calculation uses no API of Node, so a page can calculate a changed factor at once.
 *
 * - A link of `speeds` makes its target faster by a factor. It saves `hours x (1 - 1 / factor) x share` of the target. The share is the part of the hours that a group sets, for example 0.2 for the CI minutes.
 * - The direct effect has only the links of the item itself. The total effect also goes on from each target. A target that ends earlier starts its own help earlier.
 *   So it passes on its saved hours as a part of the horizon of 30 days, times the damping 0.85.
 * - Two links to one target do not save the same hour two times. The part that stays is the product of the parts that stay after each link, so no target saves more than its hours.
 * - A loop of links has an end: each step only goes up, and no part goes above 1. An item has no effect on itself.
 * - The effect of an epic is the sum of the effects of its tasks. `together` is the effect of all its tasks with no hour counted two times, so it is that sum or less.
 */

/** The days of the horizon. A target that ends this much earlier passes on the whole effect of its links. */
export const IMPACT_HORIZON_DAYS = 30;

/** The part of the gain that each later step of a path keeps. */
export const IMPACT_DAMPING = 0.85;

/** This function gives the part of the time that a factor saves, from 0 to 1. A factor of 1 or less saves nothing. */
export function savedPart(factor: number): number {
  return factor > 1 ? 1 - 1 / factor : 0;
}

/** One open item of the graph. */
export interface ImpactItem {
  readonly ref: string;
  readonly title: string;
  /** The hours of work that stay. */
  readonly hours: number;
  /** True when the hours come from the size, because the item has no estimate. */
  readonly assumed: boolean;
  /** The ref of its epic, or null. */
  readonly epic: string | null;
}

/** One link from an item to an item or a group. */
export interface ImpactEdge {
  readonly from: string;
  readonly to: string;
  readonly factor: number;
  /** The reason of the link, from the file of the item. */
  readonly why: string;
}

/** A group that a link names: an epic, an area, a queue or a resource. */
export interface ImpactGroup {
  /** The part of the hours of a member that the group sets, from 0 to 1. */
  readonly share: number;
  /** The refs of the members, or null for each item. */
  readonly members: readonly string[] | null;
}

/** The graph of the impact that one reader sees. */
export interface ImpactGraph {
  readonly items: readonly ImpactItem[];
  readonly edges: readonly ImpactEdge[];
  readonly groups: Readonly<Record<string, ImpactGroup>>;
  /** The titles of the epics by their refs. */
  readonly epics: Readonly<Record<string, string>>;
}

/** The key of a link. An item has one link for each target. */
export const edgeKey = ({ from, to }: Pick<ImpactEdge, "from" | "to">): string => `${from} ${to}`;

/** The hours that some items save in other items. */
export interface Effect {
  /** The hours that the links of the items save. */
  readonly direct: number;
  /** The hours after each step along the links. */
  readonly total: number;
  /** The saved hours of each target, the largest first. */
  readonly targets: readonly { readonly ref: string; readonly direct: number; readonly total: number }[];
}

/** One link of an item with its own hours. */
export interface EdgeEffect extends ImpactEdge {
  /** The count of the items that get faster. */
  readonly targets: number;
  /** The hours of the targets, times the share of the group. */
  readonly hours: number;
  /** The hours that this link saves alone. */
  readonly saved: number;
}

/** The effect of an epic or of another set of items. */
export interface SetEffect {
  /** The sum of the effects of each task. */
  readonly direct: number;
  readonly total: number;
  /** The total effect with no hour counted two times. */
  readonly together: number;
  readonly tasks: readonly { readonly ref: string; readonly direct: number; readonly total: number }[];
  /** The part of `total` that goes to the tasks of each epic, the largest first. The key "" has the tasks with no epic. */
  readonly epics: ReadonlyMap<string, number>;
}

/** The calculation over one graph. A caller keeps it, and gives the changed factors at each call. */
export interface ImpactModel<G extends ImpactGraph = ImpactGraph> {
  readonly graph: G;
  /** This function gives the effect of one item. */
  effectOf(ref: string, factors?: ReadonlyMap<string, number>): Effect;
  /** This function gives the links of an item with their hours. */
  linksOf(ref: string, factors?: ReadonlyMap<string, number>): readonly EdgeEffect[];
  /** This function gives the effect of a set of items, for example the tasks of an epic. */
  effectOfSet(refs: readonly string[], factors?: ReadonlyMap<string, number>): SetEffect;
  /** This function gives the hours that some items save in the tasks of each epic. The key "" has the tasks with no epic. */
  byEpic(effect: Effect): ReadonlyMap<string, number>;
}

/** The iteration stops when no part changes by more than this. */
const STILL = 1e-7;
const STEPS = 200;

/** The settings of the calculation. */
export interface ImpactOptions {
  /** The days of the horizon. The default is `IMPACT_HORIZON_DAYS`. */
  readonly horizonDays?: number;
  /** The part of the gain that each later step keeps, from 0 to 1. The default is `IMPACT_DAMPING`. */
  readonly damping?: number;
}

/** This function makes the calculation over a graph. The answer keeps the graph that the caller gives, with its own fields. */
export function impactModel<G extends ImpactGraph>(graph: G, options: ImpactOptions = {}): ImpactModel<G> {
  const horizonHours = (options.horizonDays ?? IMPACT_HORIZON_DAYS) * 24;
  const damping = options.damping ?? IMPACT_DAMPING;
  const at = new Map(graph.items.map((item, i) => [item.ref, i]));
  const all = graph.items.map((_, i) => i);
  const groups = new Map(Object.entries(graph.groups).map(([id, group]) => [id, { share: group.share, members: group.members === null ? all : group.members.flatMap((ref) => at.get(ref) ?? []) }]));
  const targetOf = (to: string): { readonly share: number; readonly members: readonly number[] } | undefined => {
    const item = at.get(to);
    return item === undefined ? groups.get(to) : { share: 1, members: [item] };
  };
  // A link with no known source or target saves nothing. The links to one target have the same number of it.
  const targets: { readonly share: number; readonly members: readonly number[]; readonly has: ReadonlySet<number> }[] = [];
  const numbers = new Map<string, number>();
  const edges = graph.edges.flatMap((edge) => {
    const [from, target] = [at.get(edge.from), targetOf(edge.to)];
    if (from === undefined || target === undefined) return [];
    const to = numbers.get(edge.to) ?? targets.push({ ...target, has: new Set(target.members) }) - 1;
    numbers.set(edge.to, to);
    return [{ edge, key: edgeKey(edge), from, to, target: targets[to]!, loops: targets[to]!.has.has(from) }];
  });
  const sources = new Set(edges.map((one) => one.from));
  const spans = graph.items.map((item) => damping * Math.min(1, item.hours / horizonHours));

  /** This function gives the saved part of each item after the first step and after the last step. The items `from` have the weight 1. */
  const reach = (from: ReadonlySet<number>, factors: ReadonlyMap<string, number> | undefined): readonly [first: Float64Array, last: Float64Array] => {
    const weight = new Float64Array(graph.items.length);
    for (const i of from) weight[i] = 1;
    const parts = edges.map((one) => savedPart(factors?.get(one.key) ?? one.edge.factor) * one.target.share);
    let first: Float64Array | undefined;
    let last = new Float64Array(graph.items.length);
    for (let step = 0; step < STEPS; step += 1) {
      // The log of the part that stays. A sum of logs is the product of the parts.
      const stays = new Float64Array(graph.items.length);
      const whole = new Float64Array(targets.length);
      edges.forEach((one, i) => {
        if (weight[one.from] === 0 || parts[i] === 0) return;
        const log = Math.log1p(-parts[i]! * weight[one.from]!);
        whole[one.to]! += log;
        // An item does not make itself faster through its own group.
        if (one.loops) stays[one.from]! -= log;
      });
      targets.forEach((target, i) => {
        if (whole[i] !== 0) for (const member of target.members) stays[member]! += whole[i]!;
      });
      let change = 0;
      const next = stays.map((log, i) => {
        const saved = log < 0 ? -Math.expm1(log) : 0;
        change = Math.max(change, Math.abs(saved - last[i]!));
        return saved;
      });
      last = next;
      first ??= next;
      for (const i of sources) if (!from.has(i)) weight[i] = spans[i]! * next[i]!;
      if (change < STILL) break;
    }
    return [first ?? last, last];
  };
  /** This function gives the saved hours of each item for one item, or undefined for an item with no link. */
  const hoursOf = (own: number | undefined, factors: ReadonlyMap<string, number> | undefined): readonly [direct: Float64Array, total: Float64Array] | undefined => {
    if (own === undefined || !sources.has(own)) return undefined;
    const parts = reach(new Set([own]), factors);
    // An item has no effect on itself, also not through a loop.
    for (const part of parts) part[own] = 0;
    const [direct, total] = parts.map((part) => part.map((saved, i) => saved * graph.items[i]!.hours));
    return [direct!, total!];
  };

  const effect = (ref: string, factors?: ReadonlyMap<string, number>): Effect => {
    const hours = hoursOf(at.get(ref), factors);
    if (hours === undefined) return { direct: 0, total: 0, targets: [] };
    const [direct, total] = hours;
    const list = graph.items.flatMap((item, i) => (total[i]! > 0 ? [{ ref: item.ref, direct: direct[i]!, total: total[i]! }] : []));
    return { direct: sumBy(list, (one) => one.direct), total: sumBy(list, (one) => one.total), targets: list.sort((a, b) => b.total - a.total) };
  };
  /** This function gives the sum of the hours of each epic, the largest first. */
  const epicsOf = (hours: readonly (readonly [ref: string, hours: number])[]): ReadonlyMap<string, number> => {
    const out = new Map<string, number>();
    for (const [ref, saved] of hours) {
      const epic = graph.items[at.get(ref)!]!.epic ?? "";
      if (saved > 0) out.set(epic, (out.get(epic) ?? 0) + saved);
    }
    return new Map([...out].sort(([, a], [, b]) => b - a));
  };
  return {
    graph,
    effectOf: effect,
    linksOf: (ref, factors) =>
      edges.filter((one) => one.edge.from === ref).map(({ edge, key, from, target }) => {
        const factor = factors?.get(key) ?? edge.factor;
        const members = target.members.filter((member) => member !== from);
        const hours = target.share * sumBy(members, (member) => graph.items[member]!.hours);
        return { ...edge, factor, targets: members.length, hours, saved: hours * savedPart(factor) };
      }).sort((a, b) => b.saved - a.saved),
    effectOfSet(refs, factors) {
      const own = refs.flatMap((ref) => at.get(ref) ?? []);
      const sums = new Float64Array(graph.items.length);
      const tasks = own.map((i) => {
        const [direct, total] = hoursOf(i, factors) ?? [];
        total?.forEach((hours, target) => (sums[target]! += hours));
        return { ref: graph.items[i]!.ref, direct: direct?.reduce((a, b) => a + b, 0) ?? 0, total: total?.reduce((a, b) => a + b, 0) ?? 0 };
      }).sort((a, b) => b.total - a.total);
      const [, last] = reach(new Set(own.filter((i) => sources.has(i))), factors);
      return {
        direct: sumBy(tasks, (one) => one.direct),
        total: sumBy(tasks, (one) => one.total),
        // A loop can bring a task back to itself. The sum of the tasks does not have these hours, so no target has more than its sum.
        together: sumBy(graph.items, (item, i) => Math.min(sums[i]!, item.hours * last[i]!)),
        tasks,
        epics: epicsOf(graph.items.map((item, i) => [item.ref, sums[i]!])),
      };
    },
    byEpic: (of) => epicsOf(of.targets.map((one) => [one.ref, one.total])),
  };
}

/** This function gives the sum over the values, with one number for each value. */
function sumBy<T>(values: readonly T[], of: (value: T, index: number) => number): number {
  return values.reduce((sum, value, i) => sum + of(value, i), 0);
}
