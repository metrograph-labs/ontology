import { reportError } from "@mark1russell7/otel-ts/error";
import { diagnostics, type Diagnostics } from "@mark1russell7/otel-ts/log";
import { metrics, SpanKind, SpanStatusCode, trace, type Attributes } from "@opentelemetry/api";

// The telemetry of the procedures `work.items.*`, with the API of OpenTelemetry. The program registers the providers.
// With no provider, the API does nothing. No signal has a title or another text of an item.

/** The name of the tracer, the meter and the logger of the procedures `work.items.*`. */
export const WORK_ITEMS_SCOPE = "@mark1russell7/work-items";

/** The name of the histogram of the duration of each call, in seconds. Its count gives the rate and the errors. */
export const WORK_ITEMS_DURATION = "work.items.duration";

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
} as const;

/** The bucket boundaries of the histogram, in seconds. */
const BUCKETS = [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/** The logger of the package. */
export const log: Diagnostics = diagnostics(WORK_ITEMS_SCOPE);

/** This function gives the `error.type` of an error: its text code, else its name, else `_OTHER`. */
function errorTypeOf(error: unknown): string {
  const code = (error as { readonly code?: unknown } | null | undefined)?.code;
  if (typeof code === "string" && code !== "") return code;
  return error instanceof Error && error.name !== "" ? error.name : "_OTHER";
}

/** This function starts work in an active span with the attributes of its result. An error marks the span and goes to the caller. */
async function inSpan<T>(name: string, attributes: Attributes, run: () => Promise<T>, done: (value: T) => Attributes, failed: (error: unknown, type: string) => void): Promise<T> {
  return trace.getTracer(WORK_ITEMS_SCOPE).startActiveSpan(name, { kind: SpanKind.INTERNAL, attributes }, async (span) => {
    try {
      const value = await run();
      span.setAttributes(done(value));
      return value;
    } catch (error) {
      const type = errorTypeOf(error);
      span.setAttributes({ [WORK_ITEMS_ATTRIBUTES.errorType]: type });
      failed(error, type);
      throw error;
    } finally {
      span.end();
    }
  });
}

/** This function starts a call of a procedure in an active span, and records its duration. An error gives one error record with the trace link. */
export async function observed<T>(method: string, run: () => Promise<T>, done: (value: T) => Attributes = () => ({})): Promise<T> {
  const started = performance.now();
  const base: Attributes = { [WORK_ITEMS_ATTRIBUTES.method]: method };
  let point: Attributes = { ...base, [WORK_ITEMS_ATTRIBUTES.outcome]: "ok" };
  try {
    return await inSpan(method, base, run, (value) => ({ ...point, ...done(value) }), (error, type) => {
      point = { ...base, [WORK_ITEMS_ATTRIBUTES.outcome]: "error", [WORK_ITEMS_ATTRIBUTES.errorType]: type };
      trace.getActiveSpan()?.setAttributes(point);
      reportError(error, { logger: WORK_ITEMS_SCOPE, procedure: { name: method } });
    });
  } finally {
    metrics
      .getMeter(WORK_ITEMS_SCOPE)
      .createHistogram(WORK_ITEMS_DURATION, { unit: "s", description: "The duration of each call of a procedure work.items.*.", advice: { explicitBucketBoundaries: BUCKETS } })
      .record((performance.now() - started) / 1000, point);
  }
}

/** This function starts a read of the store in a span of its own. The span of the procedure has the error record, so this span only gets the class of the error. */
export function observedRead<T>(run: () => Promise<T>, done: (value: T) => Attributes): Promise<T> {
  return inSpan(STORE_READ_SPAN, {}, run, done, () => {
    trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR });
  });
}
