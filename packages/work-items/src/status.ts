/**
 * The status words of the items: the six statuses, the words of each one, and the reader of a word.
 *
 * - A store can have words of its own. Each reader takes a word list, and `statusWords` adds words to the default list.
 * - This module imports nothing and uses no API of Node or of a browser. Thus a page can load it alone.
 */

/** The six statuses of an item, the same for each tracker. */
export type Status = "active" | "waiting" | "blocked" | "later" | "done" | "dropped";

/** The words of each status. The first word of each list is the canonical word. */
export type StatusWords = Readonly<Record<Status, readonly string[]>>;

/** The statuses, in the order of a roadmap. */
export const STATUSES: readonly Status[] = ["active", "waiting", "blocked", "later", "done", "dropped"];

/**
 * The words of the trackers for each status. The first word of each list is the canonical word.
 * `waiting` is a wait on a person. `later` also holds the items that are ready, next or tabled.
 */
export const STATUS_WORDS: StatusWords = {
  active: ["active", "in-progress", "progress", "doing", "working", "started", "running", "wip"],
  waiting: ["waiting", "you", "ask", "review"],
  blocked: ["blocked", "stalled"],
  later: ["later", "next", "todo", "ready", "open", "planned", "tabled", "parked", "someday", "deferred", "backlog", "queued", "new", "idea"],
  done: ["done", "shipped", "closed", "merged", "complete", "completed", "finished", "released"],
  dropped: ["dropped", "cancelled", "canceled", "wontfix", "abandoned", "superseded", "obsolete", "retired", "rejected"],
};

/** This function gives a word list with more words at the end of some statuses. A store that has words of its own gives them here. */
export function statusWords(more: Partial<StatusWords>, base: StatusWords = STATUS_WORDS): StatusWords {
  const out = { ...base };
  for (const status of STATUSES) out[status] = [...new Set([...base[status], ...(more[status] ?? []).map(wordKey)])];
  return out;
}

/** This function gives the key of a status word: lower case, with a hyphen for each space or underscore. */
export function wordKey(word: unknown): string {
  return (typeof word === "string" ? word.trim() : "").toLowerCase().replace(/[\s_]+/g, "-");
}

/** This function gives the status of a status word, or null for a word that is not in the list. */
export function statusOfWord(word: unknown, words: StatusWords = STATUS_WORDS): Status | null {
  const key = wordKey(word);
  for (const status of STATUSES) if (words[status].includes(key)) return status;
  return null;
}

/** This function gives the six-word status of a status word. An unknown word gives `later`. */
export function normalizeStatus(word: unknown, words: StatusWords = STATUS_WORDS): Status {
  return statusOfWord(word, words) ?? "later";
}
