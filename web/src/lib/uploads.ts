// Uploads in progress on the Files screen: one row per file, with its progress, a name clash to settle, or its error.
import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api } from "./api.ts";
import { numbered } from "./files.ts";
import { errorText } from "./format.ts";

export type Upload = { id: string; folder: string; name: string; file: File; fraction: number; state: "sending" | "exists" | "failed"; error?: string };

export function useUploads() {
  const qc = useQueryClient();
  const [list, setList] = useState<Upload[]>([]);
  const files = useRef(new Map<string, Upload>());
  const patch = (id: string, p: Partial<Upload> | null) => {
    const now = files.current.get(id);
    if (!now) return;
    if (p) files.current.set(id, { ...now, ...p });
    else files.current.delete(id);
    setList([...files.current.values()]);
  };

  const send = useCallback(async (u: Upload, o: { overwrite?: boolean; keepBoth?: boolean } = {}) => {
    patch(u.id, { state: "sending", fraction: 0, error: undefined });
    // Keeping both tries the next free numbered name.
    for (let n = o.keepBoth ? 2 : 1; n < 50; n++) {
      const name = n === 1 ? u.name : numbered(u.name, n);
      try {
        await api.upload(`${u.folder}/${name}`, u.file, { ...(o.overwrite ? { overwrite: true } : {}), onProgress: (fraction) => patch(u.id, { fraction }) });
        patch(u.id, null);
        return void qc.invalidateQueries({ queryKey: ["files"] });
      } catch (e) {
        const clash = e instanceof ApiError && e.status === 409;
        if (clash && o.keepBoth) continue;
        return patch(u.id, clash ? { state: "exists" } : { state: "failed", error: errorText(e) });
      }
    }
    patch(u.id, { state: "failed", error: "Too many files with that name." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    list,
    /** A name already in the folder is asked about before any bytes are sent; the server refuses a clash either way. */
    async add(folder: string, picked: Iterable<File>) {
      const added = [...picked].map((file): Upload => ({ id: crypto.randomUUID(), folder, name: file.name, file, fraction: 0, state: "sending" }));
      for (const u of added) files.current.set(u.id, u);
      setList([...files.current.values()]);
      const there = new Set(
        await api.files(folder).then(
          (l) => l.entries.map((e) => e.name),
          () => [],
        ),
      );
      for (const u of added) {
        if (there.has(u.name)) patch(u.id, { state: "exists" });
        else void send(u);
      }
    },
    replace: (u: Upload) => send(u, { overwrite: true }),
    keepBoth: (u: Upload) => send(u, { keepBoth: true }),
    dismiss: (u: Upload) => patch(u.id, null),
  };
}

export type Uploads = ReturnType<typeof useUploads>;
