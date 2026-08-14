// Regenerates every PNG/ICO icon asset in public/ from the two hand-authored
// SVG sources (icon.svg, icon-maskable.svg). Run after editing either SVG —
// `bun run generate-icons` — nothing downstream should be hand-edited.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";
import pngToIco from "png-to-ico";

const publicDir = fileURLToPath(new URL("../public", import.meta.url));
const icon = readFileSync(path.join(publicDir, "icon.svg"));
const iconMaskable = readFileSync(path.join(publicDir, "icon-maskable.svg"));

const render = (svg, size) => sharp(svg, { density: 384 }).resize(size, size).png();

async function main() {
  await Promise.all([
    render(icon, 192).toFile(path.join(publicDir, "icon-192.png")),
    render(icon, 512).toFile(path.join(publicDir, "icon-512.png")),
    render(iconMaskable, 512).toFile(path.join(publicDir, "icon-512-maskable.png")),
    render(icon, 180).toFile(path.join(publicDir, "apple-touch-icon.png")),
    render(icon, 32).toFile(path.join(publicDir, "favicon-32.png")),
    render(icon, 16).toFile(path.join(publicDir, "favicon-16.png")),
  ]);

  const ico = await pngToIco([
    path.join(publicDir, "favicon-16.png"),
    path.join(publicDir, "favicon-32.png"),
  ]);
  writeFileSync(path.join(publicDir, "favicon.ico"), ico);

  console.log("Generated icon-192.png, icon-512.png, icon-512-maskable.png, apple-touch-icon.png, favicon-{16,32}.png, favicon.ico");
}

main();
