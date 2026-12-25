// Settings, Storage: the workspace and each project by size, the disk it is on against its warning threshold, Trash and backups.
import type { StorageState } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import type { Backups } from "./backup.ts";
import { PROJECTS } from "./paths.ts";

export function storageState(o: { store: Store; box: Box; backups: Backups; trashDays: () => number }) {
  return async (): Promise<StorageState> => {
    const h = o.store.home();
    const projects = await Promise.all(
      o.store.projects().map(async (p) => {
        const u = await o.box.fs({ op: "usage", cwd: ".", path: `${PROJECTS}/${p.slug}` }).catch(() => ({ bytes: 0, files: 0 }));
        return { projectId: p.id, name: p.name, isHome: p.isHome, bytes: u.bytes, files: u.files };
      }),
    );
    const trash = await o.box.fs({ op: "trashList" }).catch(() => ({ entries: [], bytes: 0 }));
    const workspace = await o.box.fs({ op: "usage", cwd: ".", path: "." }).catch(() => ({ bytes: 0, files: 0 }));
    let volume: StorageState["volume"] = null;
    let volumeError: string | undefined;
    try {
      volume = await o.box.usage();
    } catch (e) {
      volumeError = `The box did not report its disk: ${e instanceof Error ? e.message : e}`;
    }
    return {
      projects: projects.sort((a, b) => b.bytes - a.bytes),
      trash: { bytes: trash.bytes, items: trash.entries.length, days: o.trashDays() },
      workspace: { bytes: workspace.bytes, files: workspace.files },
      volume,
      ...(volumeError ? { volumeError } : {}),
      warnPct: h.volumeWarnPct,
      backups: await o.backups.list(),
      lastBackupAt: (await o.backups.last())?.createdAt ?? null,
      backupError: h.backupError,
      secretsKeyInData: o.backups.secretsKeyInData(),
      backingUp: o.backups.busy(),
    };
  };
}
