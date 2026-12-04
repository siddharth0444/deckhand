// Builds Deckhand.app, a Mac app you can double-click, and installs it in
// ~/Applications so it shows up in Launchpad and Spotlight.
//
//   npm run app                 build and install
//   npm run app -- --no-install build only (into apps/desktop/release)
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packager } from "@electron/packager";

const BUNDLE_ID = "com.siddharth0444.deckhand";
const desktop = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(await readFile(path.join(desktop, "package.json"), "utf8"));
const electronVersion = JSON.parse(await readFile(path.join(desktop, "../../node_modules/electron/package.json"), "utf8")).version;

// 1. Bundle the app. Everything except Electron itself ends up in out/.
execFileSync(process.execPath, ["build.mjs"], { cwd: desktop, stdio: "inherit" });

// 2. Stage just the bundle, with a minimal package.json, so the app carries no node_modules.
const stage = await mkdtemp(path.join(os.tmpdir(), "deckhand-app-"));
for (const file of await readdir(path.join(desktop, "out"))) {
  if (!file.endsWith(".map")) await cp(path.join(desktop, "out", file), path.join(stage, file));
}
await writeFile(
  path.join(stage, "package.json"),
  JSON.stringify({ name: "deckhand", productName: "Deckhand", version: pkg.version, description: pkg.description, main: "main.cjs" }, null, 2),
);

// 3. Wrap it in Electron.
const [appPath] = await packager({
  dir: stage,
  out: path.join(desktop, "release"),
  name: "Deckhand",
  platform: "darwin",
  arch: process.arch,
  electronVersion,
  icon: path.join(desktop, "assets/icon.icns"),
  appBundleId: BUNDLE_ID,
  appCategoryType: "public.app-category.productivity",
  appVersion: pkg.version,
  asar: true,
  overwrite: true,
  quiet: true,
  extendInfo: {
    NSLocalNetworkUsageDescription: "Deckhand talks to your iPhone over your Wi-Fi.",
  },
});
await rm(stage, { recursive: true, force: true });

const app = path.join(appPath, "Deckhand.app");
// An ad-hoc signature, so Apple Silicon Macs will run the app. (Not notarized:
// fine for your own Mac, but a download for other people would need a Developer ID.)
execFileSync("codesign", ["--force", "--deep", "--sign", "-", app]);
console.log(`Built ${path.relative(process.cwd(), app)}`);

// 4. Install into ~/Applications, replacing an older Deckhand but nothing else.
if (!process.argv.includes("--no-install")) {
  const target = path.join(os.homedir(), "Applications", "Deckhand.app");
  if (existsSync(target)) {
    const id = execFileSync("defaults", ["read", path.join(target, "Contents/Info"), "CFBundleIdentifier"]).toString().trim();
    if (id !== BUNDLE_ID) throw new Error(`${target} is a different app (${id}); not replacing it.`);
    await rm(target, { recursive: true, force: true });
  }
  execFileSync("ditto", [app, target]);
  console.log(`Installed ${target}`);
}
