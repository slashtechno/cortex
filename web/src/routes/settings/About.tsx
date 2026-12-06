// Settings, About: the version, whether each part answers, database sizes, the last backup, the release check and Copy diagnostics.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX, Copy, ExternalLink } from "lucide-react";
import { api } from "../../lib/api.ts";
import { ago, bytes } from "../../lib/format.ts";
import { Button, Row, Switch, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function About() {
  const qc = useQueryClient();
  const toast = useToast();
  const about = useQuery({ queryKey: ["about"], queryFn: api.about });
  const [error, setError] = useState<string | null>(null);
  const a = about.data;

  async function copy() {
    if (!a) return;
    // Names and statuses only: no addresses, keys or file contents.
    const text = [
      `Cortex ${a.version}`,
      `Browser: ${navigator.userAgent}`,
      ...a.checks.map((c) => `${c.name}: ${c.ok ? "ok" : "failing"}`),
      ...a.databases.map((d) => `${d.name}: ${bytes(d.bytes)}`),
      `Last backup: ${a.lastBackupAt ? new Date(a.lastBackupAt).toISOString() : "never"}`,
      `Release check: ${a.updates.enabled ? "on" : "off"}${a.updates.latest ? `, latest ${a.updates.latest.version}` : ""}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: "Diagnostics copied", description: "Names and statuses only. Read it before sharing." });
    } catch (e) {
      setError(`Copying failed: ${errorText(e)}`);
    }
  }

  async function setCheck(enabled: boolean) {
    setError(null);
    try {
      qc.setQueryData(["about"], await api.setUpdateCheck(enabled));
      await qc.invalidateQueries({ queryKey: ["update-notice"] });
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (about.error)
    return (
      <p role="alert" className="text-2 text-fail">
        {about.error.message}
      </p>
    );
  if (!a) return <p className="text-2 text-ink-3">Loading</p>;
  const u = a.updates;
  return (
    <>
      <SectionTitle
        aside={
          <Button variant="outline" className="h-8 text-2" onClick={() => void copy()}>
            <Copy size={14} strokeWidth={1.75} aria-hidden /> Copy diagnostics
          </Button>
        }
      >
        version
      </SectionTitle>
      <p className="font-mono text-4 text-ink">{a.version}</p>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}

      <SectionTitle>reachability</SectionTitle>
      <ul>
        {a.checks.map((c) => (
          <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-rule py-2">
            {c.ok ? (
              <CircleCheck size={16} strokeWidth={1.75} aria-label="ok" className="shrink-0 text-ok" />
            ) : (
              <CircleX size={16} strokeWidth={1.75} aria-label="failing" className="shrink-0 text-fail" />
            )}
            <span className="w-32 shrink-0 truncate text-3 text-ink">{c.name}</span>
            <span className="min-w-0 flex-1 basis-48 text-2 break-words text-ink-3">{c.detail}</span>
          </li>
        ))}
      </ul>

      <SectionTitle>data</SectionTitle>
      <ul>
        {a.databases.map((d) => (
          <li key={d.name} className="flex justify-between gap-3 border-b border-rule py-2">
            <span className="font-mono text-2 text-ink">{d.name}</span>
            <span className="font-mono text-1 text-ink-3 tabular-nums">{bytes(d.bytes)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3 border-b border-rule py-2">
          <span className="text-3 text-ink">Last backup</span>
          <span className="font-mono text-1 text-ink-3">{a.lastBackupAt ? ago(a.lastBackupAt) : "never"}</span>
        </li>
      </ul>

      <SectionTitle>updates</SectionTitle>
      {u.repo ? (
        <Row aside={<Switch label="Check for new releases daily" checked={u.enabled} onChange={(v) => void setCheck(v)} />}>
          <p className="text-3 text-ink">Check for new releases daily</p>
          <p className="text-2 text-ink-3">
            Asks GitHub for the latest release of <span className="font-mono text-1">{u.repo}</span>.{u.checkedAt ? ` Last checked ${ago(u.checkedAt)}.` : ""}
          </p>
          {u.latest && (
            <a href={u.latest.url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-2 text-ink-2 underline-offset-2 hover:underline">
              {u.available ? `Cortex ${u.latest.version} is available` : `Latest: ${u.latest.version}`} <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
            </a>
          )}
        </Row>
      ) : (
        <p className="text-2 text-ink-3">This build names no repository, so it does not check for releases.</p>
      )}
    </>
  );
}
