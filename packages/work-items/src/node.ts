/** The entry `/node`: a store over a folder of JSON files. Only this entry reads files. */
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { RawDoc } from "./item.ts";
import { WorkItemsError, type ItemStore, type TrackerDocs } from "./store.ts";

/** The options of `folderStore`. */
export interface FolderStoreOptions {
  /** The folder of the collections in the folder of a tracker, for example `db`. The default is the folder of the tracker. */
  readonly collections?: string;
}

/** This function gives the names in a folder, or null when there is no folder. Each other error goes to the caller. */
async function namesIn(folder: string): Promise<string[] | null> {
  try {
    return (await readdir(folder)).sort();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/** This function reads the documents of a collection: one JSON file for each document. The id is the file name without `.json`. */
async function docsIn(root: string, folder: string): Promise<RawDoc[] | null> {
  const names = await namesIn(folder);
  if (names === null) return null;
  const docs: RawDoc[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = join(folder, name);
    const source = await readFile(file, "utf8");
    try {
      docs.push({ id: name.slice(0, -".json".length), data: JSON.parse(source) as unknown });
    } catch (cause) {
      throw new WorkItemsError("STORE_UNREADABLE", `The document ${relative(root, file)} is not JSON.`, { cause });
    }
  }
  return docs;
}

/**
 * This function gives a store over the folder `root`. Each tracker is one folder with the collections `items`, `goals` and `ideas`.
 * A document is one JSON file. The store reads the files again at each call, so an answer has each change.
 * The text of an error has only the path in `root`, because a host can send the text to another computer.
 */
export function folderStore(root: string, options: FolderStoreOptions = {}): ItemStore {
  const at = (tracker: string, collection: string): string => join(root, tracker, options.collections ?? "", collection);
  const trackers = async (): Promise<readonly string[]> => {
    const names = await namesIn(root);
    if (names === null) throw new WorkItemsError("STORE_UNREADABLE", "The folder of the store does not exist.");
    const found: string[] = [];
    for (const name of names) if ((await namesIn(at(name, "items"))) !== null) found.push(name);
    return found;
  };
  return {
    reads: ["fs"],
    trackers,
    async read(tracker): Promise<TrackerDocs | null> {
      // A name with a path in it is not the name of a folder in the root, so it is in no list.
      if (!((await namesIn(root)) ?? []).includes(tracker)) return null;
      const items = await docsIn(root, at(tracker, "items"));
      if (items === null) return null;
      return { items, goals: (await docsIn(root, at(tracker, "goals"))) ?? [], ideas: ((await docsIn(root, at(tracker, "ideas"))) ?? []).map((doc) => doc.id) };
    },
  };
}
