// Uploads started on the Files screen, one row per file with its progress, a name clash to settle, or its error; kept outside the page, which the user may leave while they run.
import { useSyncExternalStore } from "react";
import { ApiError, api } from "./api.ts";
import { numbered } from "./files.ts";
import { errorText } from "./format.ts";
import { queries } from "./queries.ts";

export type Upload = { id: string; folder: string; name: string; file: File; fraction: number; state: "sending" | "exists" | "failed"; error?: string };

let uploads: Upload[] = [];
const listeners = new Set<() => void>();
const set = (next: Upload[]) => {
  uploads = next;
  for (const l of listeners) l();
};
const patch = (id: string, p: Partial<Upload>) => set(uploads.map((u) => (u.id === id ? { ...u, ...p } : u)));

export const useUploads = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => uploads,
  );

export const dismissUpload = (id: string) => set(uploads.filter((u) => u.id !== id));

export async function sendUpload(u: Upload, o: { overwrite?: boolean; keepBoth?: boolean } = {}) {
  patch(u.id, { state: "sending", fraction: 0, error: undefined });
  // Keeping both tries the next free numbered name.
  for (let n = o.keepBoth ? 2 : 1; n < 50; n++) {
    const name = n === 1 ? u.name : numbered(u.name, n);
    try {
      await api.upload(`${u.folder}/${name}`, u.file, { overwrite: o.overwrite, onProgress: (fraction) => patch(u.id, { fraction }) });
      dismissUpload(u.id);
      return void queries.invalidateQueries({ queryKey: ["files"] });
    } catch (e) {
      const clash = e instanceof ApiError && e.status === 409;
      if (clash && o.keepBoth) continue;
      return patch(u.id, clash ? { state: "exists" } : { state: "failed", error: errorText(e) });
    }
  }
  patch(u.id, { state: "failed", error: "Too many files with that name." });
}

/** A name already in the folder is asked about before any bytes are sent; the server refuses a clash either way. */
export async function addUploads(folder: string, picked: Iterable<File>) {
  const added = [...picked].map((file): Upload => ({ id: crypto.randomUUID(), folder, name: file.name, file, fraction: 0, state: "sending" }));
  set([...uploads, ...added]);
  const there = new Set(
    await api.files(folder).then(
      (l) => l.entries.map((e) => e.name),
      () => [],
    ),
  );
  for (const u of added) {
    if (there.has(u.name)) patch(u.id, { state: "exists" });
    else void sendUpload(u);
  }
}
