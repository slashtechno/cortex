// Settings, General: the version, whether each part answers, database sizes, the last backup and Copy diagnostics.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, Copy } from "lucide-react";
import { api } from "../../lib/api.ts";
import { ago, bytes } from "../../lib/format.ts";
import { Button, errorText, FormError } from "../../components/Form.tsx";
import { SectionTitle, Loading } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function About() {
  const toast = useToast();
  const about = useQuery({ queryKey: ["about"], queryFn: api.about });
  const [error, setError] = useState<string | null>(null);
  const a = about.data;

  async function copy() {
    if (!a) return;
    // Names and statuses only: no addresses, keys or file contents.
    const text = [
      `Cortex ${a.version}`,
      // biome-ignore lint/plugin: a bug report quotes the browser as it names itself.
      `Browser: ${navigator.userAgent}`,
      ...a.checks.map((c) => `${c.name}: ${c.ok ? "ok" : "failing"}`),
      ...a.databases.map((d) => `${d.name}: ${bytes(d.bytes)}`),
      `Last backup: ${a.lastBackupAt ? new Date(a.lastBackupAt).toISOString() : "never"}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: "Diagnostics copied", description: "Names and statuses only. Read it before sharing." });
    } catch (e) {
      setError(`Copying failed: ${errorText(e)}`);
    }
  }

  if (about.error) return <FormError error={about.error} />;
  if (!a) return <Loading />;
  return (
    <>
      <SectionTitle
        aside={
          <Button variant="outline" className="h-8 text-2" onClick={() => void copy()}>
            <Copy size={14} strokeWidth={1.75} aria-hidden /> Copy diagnostics
          </Button>
        }
      >
        Version
      </SectionTitle>
      <p className="font-mono text-4 text-ink">{a.version}</p>
      <FormError error={error} className="mt-2" />

      <SectionTitle>Reachability</SectionTitle>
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

      <SectionTitle>Data</SectionTitle>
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
    </>
  );
}
