import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "../../src/cli/index.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  // The engine is bundled in; these stay real dependencies.
  external: ["playwright", "turndown"],
  banner: { js: "#!/usr/bin/env node" },
});
