/**
 * Wrapper around `lms dev` that temporarily renames `manifest.json` to use a
 * `-dev` suffix on the plugin name, so the dev build shows up alongside (rather
 * than overriding) the Hub-installed release in LM Studio's plugin list.
 * The original manifest is restored when `lms dev` exits or is interrupted.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const MANIFEST = "manifest.json";
const DEV_SUFFIX = "-dev";

const original = readFileSync(MANIFEST, "utf8");
const manifest: { name: string } & Record<string, unknown> = JSON.parse(original);

if (manifest.name.endsWith(DEV_SUFFIX)) {
  console.error(
    `manifest.json is already in the dev state (name="${manifest.name}").\n` +
      "An earlier dev session probably crashed before restoring. Run\n" +
      "  git checkout manifest.json\n" +
      "and try again.",
  );
  process.exit(1);
}

const devManifest = { ...manifest, name: manifest.name + DEV_SUFFIX };
writeFileSync(MANIFEST, JSON.stringify(devManifest, null, 2) + "\n");
console.log(`> manifest.json: name → "${devManifest.name}" (will restore on exit)`);

let restored = false;
const restore = () => {
  if (restored) return;
  restored = true;
  writeFileSync(MANIFEST, original);
};
process.on("exit", restore);
process.on("SIGINT", () => {
  restore();
  process.exit(130);
});
process.on("SIGTERM", () => {
  restore();
  process.exit(143);
});

const child = spawn("lms", ["dev"], { stdio: "inherit" });
child.on("exit", (code) => {
  restore();
  process.exit(code ?? 0);
});
