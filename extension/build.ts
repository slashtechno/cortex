// Bundles the extension into dist/, which the live test loads, and as the zip the web app serves for download.
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { zipSync } from "fflate";

const here = import.meta.dir;
const dist = join(here, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
// A script Chrome puts in a page cannot be a module.
for (const [format, names] of [
  ["esm", ["background", "popup"]],
  ["iife", ["page", "marksPage"]],
] as const) {
  const built = await Bun.build({ entrypoints: names.map((n) => join(here, `src/${n}.ts`)), outdir: dist, target: "browser", format });
  if (!built.success) throw new AggregateError(built.logs, "The extension did not build.");
}
for (const f of ["manifest.json", "icons", "popup.html", "popup.css"]) await cp(join(here, f), join(dist, f), { recursive: true });

// Chrome installs a zip dropped on chrome://extensions only with the manifest at its top; the manifest's key keeps the ID, so a new copy replaces the old.
const files: Record<string, Uint8Array> = {};
for await (const f of new Bun.Glob("**/*").scan(dist)) files[f] = await Bun.file(join(dist, f)).bytes();
await Bun.write(join(here, "../web/public/cortex-extension.zip"), zipSync(files));
console.log(`extension: ${Object.keys(files).length} files`);
