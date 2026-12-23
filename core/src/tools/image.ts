// Images a vision model can view: PNG, JPEG, WebP and GIF read through the box and scaled with Bun.Image so the longest side fits.
import { posix } from "node:path";
import type { Box } from "../ports/box.ts";
import type { ChatMessage, ImagePart } from "../ports/model.ts";

export const isImageName = (name: string) => /\.(png|jpe?g|webp|gif)$/i.test(name);

/** An image no longer attached: the history names it, and reading it shows it again. */
export const shownImage = (path: string) => `[image: ${path}, no longer attached. Read it to view it again.]`;

/** A rough token figure per image, for the context estimate. */
export const IMAGE_TOKENS = 1600;

const LONGEST = 1568;
// The file is held in core before decoding; 64 MB covers a 50 MP phone photo with room.
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
// Checked from the header before decoding, against images that unpack to gigabytes; a 50 MP photo is 8160×6144.
const MAX_PIXELS = 64_000_000;
// A scaled image above this is sent as a JPEG.
const MAX_SENT_BYTES = 4 * 1024 * 1024;
const LABELS: Record<string, string> = { png: "PNG", jpeg: "JPEG", webp: "WebP", gif: "GIF" };

class NotImage extends Error {}

/** A viewable image's bytes and size; `path` is relative to the workspace. */
async function readImage(box: Box, path: string, s: { size: number }) {
  if (s.size > MAX_SOURCE_BYTES) throw new Error(`it is larger than ${MAX_SOURCE_BYTES / 1024 ** 2} MB`);
  const bytes = await (await box.raw(path)).bytes();
  const meta = await new Bun.Image(bytes, { maxPixels: MAX_PIXELS }).metadata().catch((e) => {
    throw (e as { code?: string }).code === "ERR_IMAGE_TOO_MANY_PIXELS" ? new Error("it has too many pixels") : new NotImage();
  });
  if (!LABELS[meta.format]) throw new NotImage();
  return { bytes, meta };
}

/** "An image (PNG, 1200×800).", or null when the file is not an image a model can be shown. */
export async function describeImage(box: Box, path: string): Promise<string | null> {
  try {
    const { meta } = await readImage(box, path, await box.fs({ op: "stat", cwd: ".", path }));
    return `An image (${LABELS[meta.format]}, ${meta.width}×${meta.height}).`;
  } catch (e) {
    if (e instanceof NotImage) return null;
    throw new Error(`${path.split("/").at(-1)} cannot be viewed: ${e instanceof Error ? e.message : String(e)}.`);
  }
}

type Sent = { mime: string; data: Uint8Array };

// An attached image goes with every step, and scaling a photo takes seconds, so the latest scaled ones are kept.
const SCALED_KEPT = 12;
const scaledBy = new WeakMap<Box, Map<string, Sent>>();

/** The bytes to send: PNG and JPEG as they are when they fit, anything else scaled and re-encoded (GIF has no encoder; WebP is not read everywhere). */
export async function imageData(box: Box, path: string): Promise<Sent> {
  const s = await box.fs({ op: "stat", cwd: ".", path });
  const cache = scaledBy.get(box) ?? new Map<string, Sent>();
  scaledBy.set(box, cache);
  const key = `${s.path}:${s.size}:${s.mtime}`;
  const hit = cache.get(key);
  if (hit) {
    // Back to the end, so the one unused longest leaves first.
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const { bytes, meta } = await readImage(box, path, s);
  const small = Math.max(meta.width, meta.height) <= LONGEST && bytes.length <= MAX_SENT_BYTES;
  if (small && (meta.format === "png" || meta.format === "jpeg")) return { mime: `image/${meta.format}`, data: bytes };
  const sent = await scaled(bytes, meta.format);
  cache.set(key, sent);
  if (cache.size > SCALED_KEPT) cache.delete(cache.keys().next().value!);
  return sent;
}

async function scaled(bytes: Uint8Array, format: string): Promise<Sent> {
  const fit = () => new Bun.Image(bytes, { maxPixels: MAX_PIXELS }).resize(LONGEST, LONGEST, { fit: "inside", withoutEnlargement: true });
  if (format !== "jpeg") {
    const png = await fit().png().bytes();
    if (png.length <= MAX_SENT_BYTES) return { mime: "image/png", data: png };
  }
  return { mime: "image/jpeg", data: await fit().jpeg({ quality: 85 }).bytes() };
}

const unviewable = (name: string) => `[image: ${name}. Not shown: this model cannot view images. Say so, and that choosing a vision model for the task lets it be looked at.]`;

/** Reads in the images messages name, relative to `cwd`. Without vision, or when a file cannot be read, the message says so instead. Never throws. */
export function withImages(messages: ChatMessage[], o: { box: Box; cwd: string; vision: boolean }): Promise<ChatMessage[]> {
  return Promise.all(
    messages.map(async (m): Promise<ChatMessage> => {
      if (m.role !== "user" || !m.images?.length) return m;
      const notes: string[] = [];
      const images: ImagePart[] = [];
      for (const i of m.images) {
        if (!o.vision) {
          notes.push(unviewable(i.name));
          continue;
        }
        try {
          images.push({ ...i, ...(await imageData(o.box, posix.join(o.cwd, i.path))) });
        } catch (e) {
          notes.push(`[image: ${i.name} could not be read: ${e instanceof NotImage ? "not a PNG, JPEG, WebP or GIF" : e instanceof Error ? e.message : String(e)}.]`);
        }
      }
      const text = [m.text, ...notes].join("\n");
      return images.length ? { role: "user", text, images } : { role: "user", text };
    }),
  );
}
