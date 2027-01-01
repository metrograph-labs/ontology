import { diagnostics, type Diagnostics } from "@mark1russell7/otel-ts/log";
import type { Attributes } from "@opentelemetry/api";
import { createProcedureTelemetry } from "@procedures/client/observed";

// The telemetry of the procedures `work.items.*`, with the API of OpenTelemetry. The program registers the providers.
// With no provider, the API does nothing. No signal has a title or another text of an item, and no signal has the message of an error.

/** The name of the tracer, the meter and the logger of the procedures `work.items.*`. */
export const WORK_ITEMS_SCOPE = "@mark1russell7/work-items";

/** The name of the histogram of the duration of each call, in seconds. Its count gives the rate and the errors. */
export const WORK_ITEMS_DURATION = "work.items.duration";

/** The event name of the log record of a failed call or a failed read. */
export const WORK_ITEMS_FAILURE = "work.items.failure";

/** The name of the span of a read of the store. */
export const STORE_READ_SPAN = "work.items.store.read";

/** The names of the attributes. `rpc.method` and `error.type` are names of the semantic conventions. */
export const WORK_ITEMS_ATTRIBUTES = {
  /** The name of the procedure, for example `work.items.progress`. */
  method: "rpc.method",
  /** The class of the failure: the code or the name of the error. */
  errorType: "error.type",
  /** The outcome of a call: `ok` or `error`. */
  outcome: "work.items.outcome",
  /** The count of the trackers and the count of the items of a read. Only the span has them. */
  trackers: "work.items.trackers",
  items: "work.items.items",
  /** The counts of the problems of a check. The span and the log record have them. */
  errors: "work.items.errors",
  warnings: "work.items.warnings",
  /** The count of the documents that the store cannot read. Only the log record has it. */
  unreadable: "work.items.unreadable",
} as const;

/** The bucket boundaries of the histogram, in seconds. */
const BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/** The logger of the package. */
export const log: Diagnostics = diagnostics(WORK_ITEMS_SCOPE);

const telemetry = createProcedureTelemetry<"ok">({
  scope: WORK_ITEMS_SCOPE,
  durationMetric: WORK_ITEMS_DURATION,
  durationDescription: "The duration of each call of a procedure work.items.*.",
  buckets: BUCKETS,
  failureEvent: WORK_ITEMS_FAILURE,
  failureBody: (method, type) => `The procedure ${method} failed: ${type}.`,
  outcomeAttribute: WORK_ITEMS_ATTRIBUTES.outcome,
});

/** This function starts a call of a procedure in an active span, and records its duration. An error gives an error record with the trace link. */
export function observed<T>(method: string, run: () => Promise<T>, done: (value: T) => Attributes = () => ({})): Promise<T> {
  return telemetry.observed(method, run, (value) => ({ outcome: "ok", spanAttributes: done(value) }));
}

/** This function starts a read of the store in a span of its own. The span gets the attributes of the result. */
export function observedRead<T>(run: () => Promise<T>, done: (value: T) => Attributes): Promise<T> {
  return telemetry.observedPart({ name: STORE_READ_SPAN, words: "The read of the store failed" }, async (span) => {
    const value = await run();
    span.setAttributes(done(value));
    return value;
  });
}
