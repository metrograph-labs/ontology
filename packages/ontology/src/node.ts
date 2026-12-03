import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GenerateOptions } from "./codegen/header.ts";
import { generateAll } from "./generate.ts";
import type { Registry } from "./registry.ts";

/** This function writes each generated file of a registry into a folder, and gives the names of the files. */
export const writeGenerated = async (
  registry: Registry,
  dir: string,
  options?: GenerateOptions,
): Promise<readonly string[]> => {
  await mkdir(dir, { recursive: true });
  const files = generateAll(registry, options);
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content, "utf8");
  }
  return Object.keys(files);
};

/**
 * This function gives the names of the generated files in a folder that are not the same as a new generation. A
 * missing file is in the list. The check ignores the difference between CRLF and LF.
 */
export const staleGenerated = async (
  registry: Registry,
  dir: string,
  options?: GenerateOptions,
): Promise<readonly string[]> => {
  const stale: string[] = [];
  for (const [name, expected] of Object.entries(generateAll(registry, options))) {
    const onDisk = await readFile(join(dir, name), "utf8").catch(() => undefined);
    if (onDisk?.replaceAll("\r\n", "\n") !== expected) stale.push(name);
  }
  return stale;
};
