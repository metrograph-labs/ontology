import { defineConfig } from "tsdown";

// The build of the package for npm: ES modules and their declarations in build/. The workspace uses the source.
export default defineConfig({
  entry: ["src/index.ts", "src/status.ts", "src/items.ts", "src/backlog.ts", "src/tree.ts", "src/flow.ts", "src/impact.ts", "src/node.ts", "src/procedures.ts"],
  outDir: "build",
  format: "esm",
  platform: "neutral",
  // Only the entry `/node` imports modules of Node. A page can load each other entry.
  deps: { neverBundle: [/^node:/] },
  fixedExtension: false,
  // One output file for each source file. Thus a page that imports one entry loads only the modules of that entry.
  unbundle: true,
  // A declaration map points at src/, and the package does not contain src/. Thus the build makes no declaration maps.
  dts: { sourcemap: false },
  sourcemap: true,
  publint: true,
});
