// Bundles the extension into dist/ for Load unpacked, and as the zip the web app serves for download.
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { zipSync } from "fflate";

const here = import.meta.dir;
const dist = join(here, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
const built = await Bun.build({ entrypoints: [join(here, "src/background.ts"), join(here, "src/popup.ts")], outdir: dist, target: "browser", format: "esm" });
if (!built.success) throw new AggregateError(built.logs, "The extension did not build.");
for (const f of ["manifest.json", "icons", "popup.html", "popup.css"]) await cp(join(here, f), join(dist, f), { recursive: true });

const files: Record<string, Uint8Array> = {};
for await (const f of new Bun.Glob("**/*").scan(dist)) files[`cortex-extension/${f}`] = await Bun.file(join(dist, f)).bytes();
await Bun.write(join(here, "../web/public/cortex-extension.zip"), zipSync(files));
console.log(`extension: ${Object.keys(files).length} files`);
