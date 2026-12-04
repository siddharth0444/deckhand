// Bundles the Electron main process, the preload script and the window's
// script into out/. Each bundle includes the workspace packages' TypeScript.
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const common = { bundle: true, sourcemap: true, logLevel: "warning" };

await mkdir(here("out"), { recursive: true });
await Promise.all([
  build({
    ...common,
    entryPoints: [here("src/main/main.ts")],
    outfile: here("out/main.cjs"),
    platform: "node",
    format: "cjs",
    target: "node20",
    // ws can use these optional native add-ons, but works without them.
    external: ["electron", "bufferutil", "utf-8-validate"],
  }),
  build({
    ...common,
    entryPoints: [here("src/main/preload.ts")],
    outfile: here("out/preload.cjs"),
    platform: "node",
    format: "cjs",
    external: ["electron"],
  }),
  build({
    ...common,
    entryPoints: [here("src/renderer/renderer.ts")],
    outfile: here("out/renderer.js"),
    platform: "browser",
    format: "iife",
    target: "chrome120",
  }),
  copyFile(here("src/renderer/index.html"), here("out/index.html")),
  copyFile(here("src/renderer/styles.css"), here("out/styles.css")),
]);
