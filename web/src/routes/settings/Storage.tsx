// Settings, Storage: the workspace and the disk it is on, sizes per project, Trash, and backups (Back up now, Download, Delete).
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, HardDrive, Trash2, TriangleAlert } from "lucide-react";
import { RECOMMENDED_LIMITS, type BackupKind } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago, bytes, count } from "../../lib/format.ts";
import { dateTime, useZone } from "../../lib/time.ts";
import { projectLabel, useSettings } from "../../lib/ownership.ts";
import { Button, Row, FormError } from "../../components/Form.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { SectionTitle, Loading } from "../../components/Page.tsx";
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

  if (storage.error) return <FormError error={storage.error} />;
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
            <p className="mt-2 flex items-center gap-1.5 text-2 text-signal-ink">
              <TriangleAlert size={14} strokeWidth={1.75} aria-hidden /> The disk is {pct}% full. Cortex is using {bytes(s.workspace.bytes)} of it.
            </p>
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
          <Link to="/files?view=trash" className="press inline-flex h-8 items-center rounded-1 px-2.5 text-2 text-ink-2">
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
          <Button variant="primary" className="h-8 text-2" disabled={backUp.isPending || s.backingUp} onClick={() => backUp.mutate()}>
            {backUp.isPending || s.backingUp ? "Backing up" : "Back up now"}
          </Button>
        }
      >
        Backups
      </SectionTitle>
      <p className="text-2 text-ink-2">
        Database, skills and workspace, daily; the last {kept} are kept. Last: {s.lastBackupAt ? `${ago(s.lastBackupAt)} (${dateTime(s.lastBackupAt, zone)})` : "never"}
      </p>
      <p className="mt-2 flex gap-2 rounded-1 bg-signal-wash px-3 py-2 text-2 text-signal-ink">
        <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
        <span>
          {s.secretsKeyInData
            ? "Backups are not encrypted and hold the secrets key. Keep them private."
            : "Backups are not encrypted; saved keys open only with CORTEX_SECRETS_KEY. Keep them private."}
        </span>
      </p>
      <p className="mt-2 text-2 text-ink-3">
        Restore with Cortex stopped: <code className="font-mono text-1 break-all">docker compose run --rm restore /data/backups/&lt;file&gt;</code>
      </p>
      {s.backupError && (
        <div role="alert" className="mt-2">
          <Clamp lines={3} className="text-2 break-words text-fail">
            The last backup failed: {s.backupError}
          </Clamp>
        </div>
      )}
      <FormError error={backUp.error} className="mt-2" />
      <ul className="mt-2">
        {s.backups.map((b) => (
          <li key={b.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-2">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block truncate text-3 text-ink">{dateTime(b.createdAt, zone)}</span>
              <span className="block truncate font-mono text-1 text-ink-3">
                {KIND[b.kind]} · {bytes(b.bytes)}
              </span>
            </span>
            <a href={api.backupUrl(b.name)} download className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-2.5 text-2 text-ink-2">
              <Download size={14} strokeWidth={1.75} aria-hidden /> Download
            </a>
            <Button variant="danger" className="h-8 text-2" onClick={() => setRemoving(b.name)}>
              <Trash2 size={14} strokeWidth={1.75} aria-hidden /> Delete
            </Button>
          </li>
        ))}
        {s.backups.length === 0 && <li className="py-2 text-2 text-ink-3">No backups yet.</li>}
      </ul>
      <Confirm
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete this backup?"
        path={`data/backups/${removing ?? ""}`}
        detail="The file is removed for good."
        action="Delete backup"
        onConfirm={async () => {
          await api.deleteBackup(removing!);
          await qc.invalidateQueries({ queryKey: ["storage"] });
        }}
      />
    </>
  );
}
