// Settings, Storage: the workspace and the disk it is on, sizes per project, Trash, and backups (Back up now, Download, Delete).
import { useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, HardDrive, Trash2, TriangleAlert } from "lucide-react";
import { RECOMMENDED_LIMITS, type BackupKind } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago, bytes } from "../../lib/format.ts";
import { projectLabel } from "../../lib/ownership.ts";
import { Button, Row, errorText } from "../../components/Form.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

const KIND: Record<BackupKind, string> = { nightly: "nightly", manual: "manual", "pre-restore": "before a restore" };
const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function WarnAt({ value }: { value: number }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState<string | null>(null);
  const n = Number(draft);
  async function save() {
    setError(null);
    try {
      qc.setQueryData(["storage"], await api.setVolumeWarn(n));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor="warn-pct" className="text-2 text-ink-2">
        Warn at
      </label>
      <input
        id="warn-pct"
        type="number"
        inputMode="numeric"
        min={1}
        max={100}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="h-8 w-20 rounded-1 border border-rule-strong bg-raised px-2 text-right font-mono text-2 text-ink tabular-nums outline-none focus:border-ink"
      />
      <span className="font-mono text-1 text-ink-3">% used</span>
      {String(value) !== draft && (
        <Button variant="outline" type="submit" className="h-8 text-2" disabled={!Number.isInteger(n) || n < 1 || n > 100}>
          Save
        </Button>
      )}
      {error && (
        <p role="alert" className="w-full text-2 text-fail">
          {error}
        </p>
      )}
    </form>
  );
}

export function Storage() {
  const qc = useQueryClient();
  const toast = useToast();
  const storage = useQuery({ queryKey: ["storage"], queryFn: api.storage });
  const kept = useQuery({ queryKey: ["settings"], queryFn: api.settings }).data?.values.backupsKept ?? RECOMMENDED_LIMITS.backupsKept;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const s = storage.data;

  async function backUp() {
    setBusy(true);
    setError(null);
    try {
      const b = await api.backUp();
      await qc.invalidateQueries({ queryKey: ["storage"] });
      toast.add({ title: "Backed up", description: `${b.name} · ${bytes(b.bytes)}` });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (storage.error)
    return (
      <p role="alert" className="text-2 text-fail">
        {storage.error.message}
      </p>
    );
  if (!s) return <p className="text-2 text-ink-3">Loading</p>;
  const pct = s.volume?.total ? Math.round((s.volume.used / s.volume.total) * 100) : null;
  const over = pct !== null && pct >= s.warnPct;
  const biggest = Math.max(1, ...s.projects.map((p) => p.bytes));
  return (
    <>
      <SectionTitle>workspace</SectionTitle>
      <p className="text-5 font-semibold tracking-tight tabular-nums">{bytes(s.workspace.bytes)}</p>
      <p className="text-2 text-ink-3">
        {s.workspace.files} {s.workspace.files === 1 ? "file" : "files"} in projects, apps and Trash
      </p>

      <SectionTitle>disk</SectionTitle>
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
          <WarnAt value={s.warnPct} />
        </div>
      ) : (
        <p className="text-2 text-fail">{s.volumeError ?? "The box did not report its disk."}</p>
      )}

      <SectionTitle>projects</SectionTitle>
      <ul>
        {s.projects.map((p) => (
          <li key={p.projectId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-rule py-2">
            <span className="truncate text-3 text-ink">{projectLabel(p)}</span>
            <span className="font-mono text-1 text-ink-3 tabular-nums">
              {bytes(p.bytes)} · {p.files} {p.files === 1 ? "file" : "files"}
            </span>
            <span className="col-span-2 h-1 overflow-hidden rounded-full bg-paper-sunk">
              <span className="block h-full bg-rule-strong" style={{ width: `${(p.bytes / biggest) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>

      <SectionTitle>trash</SectionTitle>
      <Row
        aside={
          <Link to="/files?view=trash" className="press inline-flex h-8 items-center rounded-1 px-2.5 text-2 text-ink-2">
            Open Trash
          </Link>
        }
      >
        <p className="text-3 text-ink">
          {s.trash.items} {s.trash.items === 1 ? "item" : "items"} · {bytes(s.trash.bytes)}
        </p>
        <p className="text-2 text-ink-3">Emptied after {s.trash.days} days</p>
      </Row>

      <SectionTitle
        aside={
          <Button variant="primary" className="h-8 text-2" disabled={busy || s.backingUp} onClick={() => void backUp()}>
            {busy || s.backingUp ? "Backing up" : "Back up now"}
          </Button>
        }
      >
        backups
      </SectionTitle>
      <p className="text-2 text-ink-2">
        Database, skills and workspace, daily; the last {kept} are kept. Last: {s.lastBackupAt ? `${ago(s.lastBackupAt)} (${when(s.lastBackupAt)})` : "never"}
      </p>
      <p className="mt-2 flex gap-2 rounded-1 bg-signal-wash px-3 py-2 text-2 text-signal-ink">
        <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
        <span>{s.vaultKeyInData ? "Anyone with a backup can read your secrets. Keep downloads private." : "Backups hold your sealed secrets. Keep downloads private."}</span>
      </p>
      <p className="mt-2 text-2 text-ink-3">
        Restore with Cortex stopped: <code className="font-mono text-1 break-all">docker compose run --rm restore /data/backups/&lt;file&gt;</code>
      </p>
      {s.backupError && (
        <p role="alert" className="mt-2 text-2 text-fail">
          The last backup failed: {s.backupError}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      <ul className="mt-2">
        {s.backups.map((b) => (
          <li key={b.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-2">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block truncate text-3 text-ink">{when(b.createdAt)}</span>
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
