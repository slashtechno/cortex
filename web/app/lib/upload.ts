import { formatBytes, MAX_UPLOAD_BYTES, type FileScope } from "@cortex/shared";
import { api, extractError } from "./api.ts";

export type UploadTarget = { base: "sessions" | "projects"; id: string };

/** Throws before anything is sent when a file is over the cap; a batch with one is refused whole. */
export function assertUploadable(files: File[]): void {
  const tooLarge = files.find((f) => f.size > MAX_UPLOAD_BYTES);
  if (tooLarge) throw new Error(`"${tooLarge.name}" is larger than ${formatBytes(MAX_UPLOAD_BYTES)}${files.length > 1 ? ", so no files were attached" : ""}`);
}

/** Uploads each file as its own streamed request and returns where they landed. Stops at the first failure. */
export async function uploadFiles(target: UploadTarget, scope: FileScope, files: File[], folder?: string): Promise<{ name: string; path: string }[]> {
  assertUploadable(files);
  const saved: { name: string; path: string }[] = [];
  for (const file of files) {
    const res = await api[target.base][":id"].files.$post({ param: { id: target.id }, query: { scope, path: folder, name: file.name }, body: file });
    if (!res.ok) throw new Error(await extractError(res, "upload failed"));
    saved.push(((await res.json()) as { file: { name: string; path: string } }).file);
  }
  return saved;
}
