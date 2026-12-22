// Settings, Storage: the workspace and the disk it is on, sizes per project, Trash, and backups (Back up now, Download, Delete).
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, HardDrive, Trash2 } from "lucide-react";
import { RECOMMENDED_LIMITS, type BackupKind } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { ago, bytes, count } from "../../lib/format.ts";
import { dateTime, useZone } from "../../lib/time.ts";
import { projectLabel, useSettings } from "../../lib/ownership.ts";
import { Button, buttonClass, iconClass, IconButton, Row, FormError, Warning } from "../../components/Form.tsx";
import { Command } from "../../components/CopyButton.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Empty, SectionTitle, Loading } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { Clamp } from "../../components/Clamp.tsx";

const KIND: Record<BackupKind, string> = { nightly: "nightly", manual: "manual", "pre-restore": "before a restore" };

export function Storage() {
  const qc = useQueryClient();
  const zone = useZone();
  const toast = useToast();
  const storage = useQuery({ queryKey: ["storage"], queryFn: api.storage });
  const kept = useSettings().data?.values.backupsKept ?? RECOMMENDED_LIMITS.backupsKept;
  const [removing, setRemoving] = useState<string | null>(null);
  const s = storage.data;

  const backUp = useMutation({
    mutationFn: async () => {
      const b = await api.backUp();
      await qc.invalidateQueries({ queryKey: ["storage"] });
      toast.add({ title: "Backed up", description: `${b.name} · ${bytes(b.bytes)}` });
    },
  });

  if (loadError(storage)) return <FormError error={loadError(storage)} />;
  if (!s) return <Loading />;
  const pct = s.volume?.total ? Math.round((s.volume.used / s.volume.total) * 100) : null;
  const over = pct !== null && pct >= s.warnPct;
  const biggest = Math.max(1, ...s.projects.map((p) => p.bytes));
  return (
    <>
      <SectionTitle>Workspace</SectionTitle>
      <p className="text-5 font-semibold tracking-tight tabular-nums">{bytes(s.workspace.bytes)}</p>
      <p className="text-2 text-ink-3">{count(s.workspace.files, "file")} in projects, apps and Trash</p>

      <SectionTitle>Disk</SectionTitle>
      {s.volume ? (
        <div className="max-w-xl">
          <div className="flex items-baseline justify-between gap-3 font-mono text-1 text-ink-3 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-ink-2">
              <HardDrive size={14} strokeWidth={1.75} aria-hidden /> {bytes(s.volume.used)} of {bytes(s.volume.total)}
            </span>
            <span>{bytes(s.volume.free)} free</span>
          </div>
          <p className="mt-1 text-2 text-ink-3">The disk the workspace is on, shared with everything else there.</p>
          {/* biome-ignore lint/a11y/useSemanticElements: <meter> cannot take the bar styling */}
          <div role="meter" aria-label="Disk used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? 0} className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper-sunk">
            <div className={over ? "h-full bg-signal" : "h-full bg-ink-2"} style={{ width: `${pct ?? 0}%` }} />
          </div>
          {over && (
            <Warning>
              The disk is {pct}% full. Cortex is using {bytes(s.workspace.bytes)} of it.
            </Warning>
          )}
        </div>
      ) : (
        <p className="text-2 text-fail">{s.volumeError ?? "The box did not report its disk."}</p>
      )}

      <SectionTitle>Projects</SectionTitle>
      <ul>
        {s.projects.map((p) => (
          <li key={p.projectId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-rule py-2">
            <span className="truncate text-3 text-ink">{projectLabel(p)}</span>
            <span className="font-mono text-1 text-ink-3 tabular-nums">
              {bytes(p.bytes)} · {count(p.files, "file")}
            </span>
            <span className="col-span-2 h-1 overflow-hidden rounded-full bg-paper-sunk">
              <span className="block h-full bg-rule-strong" style={{ width: `${(p.bytes / biggest) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>

      <SectionTitle>Trash</SectionTitle>
      <Row
        aside={
          <Link to="/files?view=trash" className={buttonClass("quiet", "sm")}>
            Open Trash
          </Link>
        }
      >
        <p className="text-3 text-ink">
          {count(s.trash.items, "item")} · {bytes(s.trash.bytes)}
        </p>
        <p className="text-2 text-ink-3">Emptied after {s.trash.days} days</p>
      </Row>

      <SectionTitle
        aside={
          <Button size="sm" disabled={backUp.isPending || s.backingUp} onClick={() => backUp.mutate()}>
            {backUp.isPending || s.backingUp ? "Backing up" : "Back up now"}
          </Button>
        }
      >
        Backups
      </SectionTitle>
      <p className="text-2 text-ink-2">
        Database, skills and workspace, daily; the last {kept} are kept. Last: {s.lastBackupAt ? `${ago(s.lastBackupAt)} (${dateTime(s.lastBackupAt, zone)})` : "never"}
      </p>
      <Warning>
        {s.secretsKeyInData ? "Backups are not encrypted and hold the secrets key. Keep them private." : "Backups are not encrypted; saved keys open only with CORTEX_SECRETS_KEY. Keep them private."}
      </Warning>
      <div className="mt-3 grid gap-1">
        <p className="text-2 text-ink-3">Restore with Cortex stopped</p>
        <Command>{"docker compose run --rm restore /data/backups/<file>"}</Command>
      </div>
      {s.backupError && (
        <div role="alert" className="mt-2">
          <Clamp lines={3} className="text-2 break-words text-fail">
            The last backup failed: {s.backupError}
          </Clamp>
        </div>
      )}
      <FormError error={backUp.error} className="mt-2" />
      {s.backups.length === 0 && <Empty title="No backups" />}
      {s.backups.map((b) => {
        const at = dateTime(b.createdAt, zone);
        return (
          <Row
            key={b.name}
            aside={
              <>
                <a href={api.backupUrl(b.name)} download aria-label={`Download the backup of ${at}`} title="Download" className={iconClass()}>
                  <Download size={16} strokeWidth={1.75} aria-hidden />
                </a>
                <IconButton icon={Trash2} label={`Delete the backup of ${at}`} className="text-fail" onClick={() => setRemoving(b.name)} />
              </>
            }
          >
            <p className="truncate text-3 text-ink">{at}</p>
            <p className="truncate font-mono text-1 text-ink-3">
              {KIND[b.kind]} · {bytes(b.bytes)}
            </p>
          </Row>
        );
      })}
      <Confirm
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete backup"
        path={`data/backups/${removing ?? ""}`}
        detail="The file is removed for good."
        action="Delete"
        onConfirm={async () => {
          await api.deleteBackup(removing!);
          await qc.invalidateQueries({ queryKey: ["storage"] });
        }}
      />
    </>
  );
}
