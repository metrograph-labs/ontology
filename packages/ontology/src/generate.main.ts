import { fileURLToPath } from "node:url";
import { writeGenerated } from "./node.ts";
import { spineRegistry } from "./spine.ts";

// This script writes the generated files of the spine into the folder generated/ of the package
const dir = fileURLToPath(new URL("../generated", import.meta.url));
for (const name of await writeGenerated(spineRegistry(), dir)) {
  process.stdout.write(`wrote generated/${name}\n`);
}
