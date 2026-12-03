import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { staleGenerated, writeGenerated } from "./node.ts";
import { spineRegistry } from "./spine.ts";

const generated = fileURLToPath(new URL("../generated", import.meta.url));

describe("the drift test of the generated files", () => {
  it("finds the files of generated/ the same as a new generation of the spine (pnpm generate corrects them)", async () => {
    expect(await staleGenerated(spineRegistry(), generated)).toEqual([]);
  });

  it("finds a changed file and a missing file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ontology-drift-"));
    try {
      expect(await staleGenerated(spineRegistry(), dir)).toHaveLength(4);
      expect(await writeGenerated(spineRegistry(), dir)).toHaveLength(4);
      expect(await staleGenerated(spineRegistry(), dir)).toEqual([]);
      await writeFile(join(dir, "sqlite.sql"), "-- changed by hand\n", "utf8");
      expect(await staleGenerated(spineRegistry(), dir)).toEqual(["sqlite.sql"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
