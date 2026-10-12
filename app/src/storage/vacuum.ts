// Deleting chats frees rows, not disk. VACUUM rewrites each database file without the unused space.
import { statSync } from "node:fs";
import { dataPath } from "../config/paths.ts";
import { db } from "../db/client.ts";
import { getRuntime } from "../runtime/index.ts";
import { ChatError } from "../sessions/service.ts";

export type StorageSizes = { cortexBytes: number; runsBytes: number };

export function storageSizes(): StorageSizes {
  const size = (name: string) => statSync(dataPath(name), { throwIfNoEntry: false })?.size ?? 0;
  return { cortexBytes: size("cortex.db"), runsBytes: size("runs.db") };
}

// A rewrite needs the databases quiet, so it waits until no chat is working or waiting for an answer.
export async function reclaimSpace(): Promise<{ before: StorageSizes; after: StorageSizes }> {
  const busy = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM sessions WHERE status IN ('RUNNING','WAITING_FOR_CONFIRMATION')").get()!.n;
  if (busy) throw new ChatError("A chat is running or waiting for an answer. Try again when none are.", 409);
  const before = storageSizes();
  await getRuntime().reclaimSpace();
  db.exec("VACUUM");
  return { before, after: storageSizes() };
}
