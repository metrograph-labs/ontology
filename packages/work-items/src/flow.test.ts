/** The tests of the flow of the work: the days with no work, the sum of the days against the sum of the items, the filters, and the forecast with its band or with no end. */
import { random, seedsFrom } from "@mark1russell7/rigor-generators";
import * as statistics from "@mark1russell7/rigor-statistics";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { forecastOf, workFlow, WORK_FLOW_FILTERS } from "./flow.ts";
import { readItem } from "./item.ts";
import type { WorkSource } from "./rules.ts";

// The real statistics, with a count of the bootstrap calls.
vi.mock("@mark1russell7/rigor-statistics", async (original) => {
  const real = await original<typeof statistics>();
  return { ...real, bootstrapMovingBlock: vi.fn(real.bootstrapMovingBlock) };
});

const seed = (base: number): number => seedsFrom(process.env["SEED"], [base])[0]!;
const TODAY = "2026-12-18";

const make = (id: string, data: Record<string, unknown>) => readItem({ id, data: { title: `Item ${id}`, status: "later", area: "core", size: "S", created: "2026-12-01", ...data } });
const source = (tracker: string, ...items: ReturnType<typeof make>[]): WorkSource => ({ tracker, items });

const SOURCES: WorkSource[] = [
  source("t1",
    make("A", { status: "done", points: 3, layer: "ui", shipped: "2026-12-10" }),
    make("B", { status: "done", points: 5, layer: "data", shipped: "2026-12-10", area: "pages" }),
    make("C", { status: "done", points: 2, layer: "ui", shipped: "2026-12-14", created: "2026-12-12" }),
    make("D", { status: "active", points: 8, layer: "ui", created: "2026-12-15" }),
    make("E", { status: "later", created: "2026-12-16" }),
    make("X", { status: "dropped", points: 13, created: "2026-12-02", updated: "2026-12-05" }),
    make("EP", { status: "active", level: "epic", points: 13 }),
  ),
  source("t2", make("F", { status: "later", points: 1, layer: "ops", area: "other", created: "2026-12-17" })),
];

describe("the days of the flow", () => {
  const flow = workFlow({ sources: SOURCES, today: TODAY, filters: { days: 10 } });

  it("gives one row for each day, and 0 for a day with no work", () => {
    expect(flow.days.map((day) => day.day)).toEqual(Array.from({ length: 10 }, (_, i) => `2026-12-${String(9 + i).padStart(2, "0")}`));
    const quiet = flow.days.find((day) => day.day === "2026-12-11")!;
    expect(quiet.done).toEqual({ items: 0, points: 0 });
    expect(quiet.made).toEqual({ items: 0, points: 0 });
    expect(flow.days.find((day) => day.day === "2026-12-10")!.done).toEqual({ items: 2, points: 8 });
  });

  it("gives the points of a day that are equal to the points of the items with that done date", () => {
    for (const day of flow.days) {
      const items = SOURCES.flatMap((one) => one.items).filter((item) => item.status === "done" && item.shipped === day.day && item.extra["level"] !== "epic");
      expect(day.done.points).toBe(items.reduce((sum, item) => sum + (item.extra["points"] as number), 0));
      expect(day.done.items).toBe(items.length);
    }
    expect(flow.totals.done).toEqual({ items: 3, points: 10 });
  });

  it("counts an epic in no day, a dropped item as closed and never as done, and an item with no points as 0", () => {
    expect(flow.totals.made.items).toBe(4);
    expect(flow.totals.done.points).toBe(10);
    // The dropped item was made on 12-02 and dropped on 12-05, so the window of 12-09 to 12-18 does not see it.
    expect(flow.days.every((day) => day.open.points < 13 + 8 + 1 + 5)).toBe(true);
    expect(flow.unpointed).toBe(1);
    // At the end: D (8), E (0) and F (1) are open.
    expect(flow.days.at(-1)!.open).toEqual({ items: 3, points: 9 });
    expect(flow.totals.open).toEqual({ items: 3, points: 9 });
  });

  it("gives the open points by area and by layer, and the made points of a day", () => {
    expect(flow.openBy.layer).toEqual([{ name: "ui", items: 1, points: 8 }, { name: "ops", items: 1, points: 1 }, { name: "none", items: 1, points: 0 }]);
    expect(flow.openBy.area.map((group) => group.name)).toEqual(["core", "other"]);
    expect(flow.days.find((day) => day.day === "2026-12-15")!.made).toEqual({ items: 1, points: 8 });
  });

  it("gives the velocity as a mean of 7 days, with a full window on the first day", () => {
    expect(flow.days.find((day) => day.day === "2026-12-10")!.velocity).toBeCloseTo(8 / 7, 2);
    expect(flow.days.find((day) => day.day === "2026-12-16")!.velocity).toBeCloseTo(10 / 7, 2);
    // On 12-17 the 8 points of 12-10 leave the window of 7 days.
    expect(flow.days.find((day) => day.day === "2026-12-17")!.velocity).toBeCloseTo(2 / 7, 2);
    // The first day of the read (12-09) has its full window, which starts 6 days before the read. The days before the read have no done item here.
    expect(flow.days[0]!.velocity).toBe(0);
  });

  it("keeps the filters of the view", () => {
    const ui = workFlow({ sources: SOURCES, today: TODAY, filters: { layers: ["ui"], days: 10 } });
    expect(ui.totals.done.points).toBe(5);
    expect(ui.openBy.layer).toEqual([{ name: "ui", items: 1, points: 8 }]);
    expect(workFlow({ sources: SOURCES, today: TODAY, filters: { trackers: ["t2"], days: 10 } }).totals.made.items).toBe(1);
    expect(workFlow({ sources: SOURCES, today: TODAY, filters: { areas: ["pages"], days: 10 } }).totals.done).toEqual({ items: 1, points: 5 });
  });

  it("refuses an empty list and a count of days over the limit", () => {
    expect(WORK_FLOW_FILTERS.safeParse({ areas: [] }).success).toBe(false);
    expect(WORK_FLOW_FILTERS.safeParse({ days: 400 }).success).toBe(false);
    expect(WORK_FLOW_FILTERS.safeParse({ days: 30, layers: ["ui"] }).success).toBe(true);
  });

  it("has a sum of the days that is the sum of the items, for any set of items", () => {
    const record = fc.record({ made: fc.integer({ min: 0, max: 29 }), span: fc.option(fc.integer({ min: 0, max: 29 }), { nil: null }), points: fc.constantFrom(1, 2, 3, 5, 8, 13) });
    fc.assert(
      fc.property(fc.array(record, { maxLength: 30 }), (rows) => {
        const day = (offset: number): string => new Date(Date.UTC(2026, 11, 1) + offset * 86_400_000).toISOString().slice(0, 10);
        const items = rows.map((row, i) => make(`P${i}`, row.span === null ? { created: day(row.made), points: row.points } : { status: "done", created: day(row.made), shipped: day(row.made + row.span), points: row.points }));
        const out = workFlow({ sources: [source("p", ...items)], today: day(29), filters: { days: 30 } });
        const inWindow = rows.filter((row) => row.span !== null && row.made + row.span <= 29);
        expect(out.totals.done.points).toBe(inWindow.reduce((sum, row) => sum + row.points, 0));
        expect(out.totals.made.points).toBe(rows.reduce((sum, row) => sum + row.points, 0));
        const open = rows.filter((row) => row.span === null).reduce((sum, row) => sum + row.points, 0);
        expect(out.totals.open.points).toBe(open + rows.filter((row) => row.span !== null && row.made + row.span > 29).reduce((sum, row) => sum + row.points, 0));
      }),
      { seed: seed(1) },
    );
  });
});

describe("the forecast", () => {
  const flat = (value: number, length = 28): number[] => new Array<number>(length).fill(value);

  it("shows a band with no width when each day has the same net pace", () => {
    const forecast = forecastOf(100, flat(5), flat(1), TODAY);
    expect(forecast).toMatchObject({ kind: "band", low: 25, high: 25, lowDay: "2027-01-12", highDay: "2027-01-12" });
  });

  it("shows a band with a width above 0 when the days are different, around the end at the mean pace", () => {
    const draws = random(seed(2));
    const done = flat(0).map(() => draws.int(4, 12));
    const made = flat(0).map(() => draws.int(0, 3));
    const forecast = forecastOf(300, done, made, TODAY);
    expect(forecast.kind).toBe("band");
    expect(forecast.high! - forecast.low!).toBeGreaterThan(0);
    const atMean = 300 / (forecast.done - forecast.made);
    expect(forecast.low!).toBeLessThan(atMean);
    expect(forecast.high!).toBeGreaterThan(atMean);
    expect(forecast.lowDay! < forecast.highDay!).toBe(true);
    // The seed of the draws is constant, so a second read gives the same band.
    expect(forecastOf(300, done, made, TODAY)).toEqual(forecast);
  });

  it("makes no draw when no draw can change the answer", () => {
    const draws = vi.mocked(statistics.bootstrapMovingBlock);
    draws.mockClear();
    forecastOf(100, flat(3), flat(3), TODAY);
    forecastOf(100, flat(3), flat(4), TODAY);
    expect(draws).not.toHaveBeenCalled();
    forecastOf(100, flat(4), flat(3), TODAY);
    expect(draws).toHaveBeenCalledTimes(1);
  });

  it("shows no date when the new work is as fast as the done work, and tells it", () => {
    const forecast = forecastOf(100, flat(3), flat(4), TODAY);
    expect(forecast).toMatchObject({ kind: "none", low: null, high: null, lowDay: null, highDay: null });
    expect(forecastOf(100, flat(3), flat(3), TODAY).kind).toBe("none");
  });

  it("shows only the low end when the interval of the net pace holds 0", () => {
    // The net pace is -1 for 21 days and 7 for 7 days: the mean is 1, and the days do not show that it stays above 0.
    const late = forecastOf(40, [...flat(0, 21), ...flat(8, 7)], flat(1), TODAY);
    expect(late).toMatchObject({ kind: "late", high: null, highDay: null });
    expect(late.low!).toBeGreaterThan(0);
    expect(late.low!).toBeLessThan(40);
  });

  it("gives no forecast when nothing is open, or when the read has fewer days than one week", () => {
    expect(forecastOf(0, flat(1), flat(1), TODAY).kind).toBe("empty");
    const short = forecastOf(10, flat(3, 6), flat(1, 6), TODAY);
    expect(short).toMatchObject({ kind: "short", low: null, high: null });
    expect(forecastOf(10, flat(3, 7), flat(1, 7), TODAY).kind).toBe("band");
    expect(workFlow({ sources: SOURCES, today: TODAY, filters: { days: 1 } }).forecast.points.kind).toBe("short");
  });

  it("gives the kind from the mean of the net pace, and ordered ends, for any days", () => {
    const day = fc.record({ done: fc.integer({ min: 0, max: 20 }), made: fc.integer({ min: 0, max: 20 }) });
    fc.assert(
      fc.property(fc.array(day, { minLength: 7, maxLength: 40 }), fc.integer({ min: 1, max: 5000 }), (days, open) => {
        const forecast = forecastOf(open, days.map((one) => one.done), days.map((one) => one.made), TODAY);
        const net = days.reduce((sum, one) => sum + one.done - one.made, 0);
        if (net <= 0) expect(forecast.kind).toBe("none");
        if (forecast.low !== null) expect(forecast.low).toBeGreaterThan(0);
        if (forecast.kind === "band") expect(forecast.high!).toBeGreaterThanOrEqual(forecast.low!);
        else expect(forecast.high).toBeNull();
        for (const text of [forecast.lowDay, forecast.highDay]) if (text !== null) expect(text).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }),
      { seed: seed(3) },
    );
  });

  it("gives no end when the read has no done work", () => {
    expect(workFlow({ sources: [source("t", make("A", { points: 3 }))], today: TODAY }).forecast.points.kind).toBe("none");
  });
});
