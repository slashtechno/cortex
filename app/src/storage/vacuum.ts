// Deleting chats frees rows, not disk. VACUUM rewrites each database file without the unused space.
import { statSync } from "node:fs";
import { dataPath } from "../config/paths.ts";
import { db } from "../db/client.ts";
import { anyRunning } from "../db/sessions.ts";
import { getRuntime } from "../runtime/index.ts";
import { ChatError } from "../errors.ts";

export type StorageSizes = { cortexBytes: number; runsBytes: number };

export function storageSizes(): StorageSizes {
  const size = (name: string) => statSync(dataPath(name), { throwIfNoEntry: false })?.size ?? 0;
  return { cortexBytes: size("cortex.db"), runsBytes: size("runs.db") };
}

// Refused while a chat is running; a chat waiting for an answer has nothing in flight.
export async function reclaimSpace(): Promise<{ before: StorageSizes; after: StorageSizes }> {
  if (anyRunning()) throw new ChatError("A chat is running. Try again when none are.", 409);
  const before = storageSizes();
  await getRuntime().reclaimSpace();
  db.exec("VACUUM");
  return { before, after: storageSizes() };
}
