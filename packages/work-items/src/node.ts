/** The entry `/node`: a store over a folder of JSON files. Only this entry reads files. */
import { readdir, readFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import type { RawDoc } from "./item.ts";
import { WorkItemsError, type ItemStore, type TrackerDocs, type UnreadableDoc } from "./store.ts";

/** The options of `folderStore`. */
export interface FolderStoreOptions {
  /** The folder of the collections in the folder of a tracker, for example `db`. The default is the folder of the tracker. */
  readonly collections?: string;
}

/** This function gives the code of an error of the file system, for example `EACCES`. Its message has the full path, so no message of the store uses it. */
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException).code ?? "unknown");

/** This function gives the names in a folder, or null when there is no folder. Each other fault gives the error `STORE_UNREADABLE`. */
async function namesIn(root: string, folder: string): Promise<string[] | null> {
  try {
    return (await readdir(folder)).sort();
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new WorkItemsError("STORE_UNREADABLE", `The store cannot read the folder ${relative(root, folder) || "of the store"} (${code}).`);
  }
}

/** The documents of one collection, and the documents that the store cannot read. */
interface Collection {
  readonly docs: readonly RawDoc[];
  readonly unreadable: readonly UnreadableDoc[];
}

/**
 * This function reads the documents of a collection: one JSON file for each document. The id is the file name without `.json`.
 * A folder that the store cannot read gives one unreadable document with the name of the collection.
 */
async function docsIn(root: string, folder: string): Promise<Collection | null> {
  let names: string[] | null;
  try {
    names = await namesIn(root, folder);
  } catch (error) {
    return { docs: [], unreadable: [{ doc: basename(folder), message: (error as Error).message }] };
  }
  if (names === null) return null;
  const docs: RawDoc[] = [];
  const unreadable: UnreadableDoc[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const file = join(folder, name);
    const id = name.slice(0, -".json".length);
    const broken = (why: string): void => { unreadable.push({ doc: `${basename(folder)}/${id}`, message: `The document ${relative(root, file)} ${why}.` }); };
    let source: string;
    try {
      source = await readFile(file, "utf8");
    } catch (error) {
      // Another process can remove a file after the list. Then the store does not have the document.
      if (codeOf(error) !== "ENOENT") broken(`cannot be read (${codeOf(error)})`);
      continue;
    }
    try {
      docs.push({ id, data: JSON.parse(source) as unknown });
    } catch {
      broken("is not JSON");
    }
  }
  return { docs, unreadable };
}

/**
 * This function gives a store over the folder `root`. Each tracker is one folder with the collections `items`, `goals` and `ideas`.
 * A document is one JSON file. The store reads the files again at each call, so an answer has each change.
 * A file that is not JSON, or that the store cannot read, is in `unreadable`. It does not stop the read of the other files.
 * The text of an error has only the path in `root`, because a host can send the text to another computer.
 */
export function folderStore(root: string, options: FolderStoreOptions = {}): ItemStore {
  const at = (tracker: string, collection: string): string => join(root, tracker, options.collections ?? "", collection);
  const trackers = async (): Promise<readonly string[]> => {
    const names = await namesIn(root, root);
    if (names === null) throw new WorkItemsError("STORE_UNREADABLE", "The folder of the store does not exist.");
    const found: string[] = [];
    // A tracker with a closed folder is in the list. Its read names the folder, and the other trackers stay good.
    for (const name of names) if ((await namesIn(root, at(name, "items")).catch(() => [])) !== null) found.push(name);
    return found;
  };
  return {
    reads: ["fs"],
    trackers,
    async read(tracker): Promise<TrackerDocs | null> {
      // A name with a path in it is not the name of a folder in the root, so it is in no list.
      if (!((await namesIn(root, root)) ?? []).includes(tracker)) return null;
      const items = await docsIn(root, at(tracker, "items"));
      if (items === null) return null;
      const [goals, ideas] = [await docsIn(root, at(tracker, "goals")), await docsIn(root, at(tracker, "ideas"))];
      const unreadable = [items, goals, ideas].flatMap((collection) => collection?.unreadable ?? []);
      return { items: items.docs, goals: goals?.docs ?? [], ideas: [...(ideas?.docs ?? []).map((doc) => doc.id), ...(ideas?.unreadable ?? []).map(({ doc }) => doc.slice(doc.indexOf("/") + 1))], ...(unreadable.length === 0 ? {} : { unreadable }) };
    },
  };
}
