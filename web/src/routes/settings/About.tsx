// Settings, General: the version, whether each part answers, database sizes, the last backup and Copy diagnostics.
import { useQuery } from "@tanstack/react-query";
import { Check, CircleCheck, CircleX, Copy } from "lucide-react";
import type { AboutState } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago, bytes } from "../../lib/format.ts";
import { Button, FormError, Row } from "../../components/Form.tsx";
import { useCopy } from "../../components/CopyButton.tsx";
import { Measure } from "../../components/Entry.tsx";
import { SectionTitle, Loading } from "../../components/Page.tsx";

export function About() {
  const about = useQuery({ queryKey: ["about"], queryFn: api.about });
  const { copied, copy } = useCopy();
  const Icon = copied ? Check : Copy;
  const a = about.data;

  // Names and statuses only: no addresses, keys or file contents.
  const diagnostics = (a: AboutState) =>
    [
      `Cortex ${a.version}`,
      // biome-ignore lint/plugin: a bug report quotes the browser as it names itself.
      `Browser: ${navigator.userAgent}`,
      ...a.checks.map((c) => `${c.name}: ${c.ok ? "ok" : "failing"}`),
      ...a.databases.map((d) => `${d.name}: ${bytes(d.bytes)}`),
      `Last backup: ${a.lastBackupAt ? new Date(a.lastBackupAt).toISOString() : "never"}`,
    ].join("\n");

  return (
    <>
      <SectionTitle
        aside={
          a && (
            <Button size="sm" onClick={() => void copy(diagnostics(a))}>
              <Icon size={14} strokeWidth={1.75} aria-hidden /> {copied ? "Copied" : "Copy diagnostics"}
            </Button>
          )
        }
      >
        Version
      </SectionTitle>
      <FormError error={about.error} />
      {about.isPending && <Loading />}
      {a && (
        <>
          <p className="font-mono text-4 text-ink">{a.version}</p>
          <p className="text-2 text-ink-3">Diagnostics hold names and statuses only. Read them before sharing.</p>

          <SectionTitle>Reachability</SectionTitle>
          {a.checks.map((c) => (
            <Row key={c.name}>
              <p className="flex items-center gap-2 text-3 text-ink">
                {c.ok ? (
                  <CircleCheck size={16} strokeWidth={1.75} aria-label="ok" className="shrink-0 text-ok" />
                ) : (
                  <CircleX size={16} strokeWidth={1.75} aria-label="failing" className="shrink-0 text-fail" />
                )}
                <span className="min-w-0 truncate">{c.name}</span>
              </p>
              <p className="text-2 break-words text-ink-3">{c.detail}</p>
            </Row>
          ))}

          <SectionTitle>Data</SectionTitle>
          {a.databases.map((d) => (
            <Row key={d.name} aside={<Measure>{bytes(d.bytes)}</Measure>}>
              <p className="font-mono text-2 text-ink">{d.name}</p>
            </Row>
          ))}
          <Row aside={<Measure>{a.lastBackupAt ? ago(a.lastBackupAt) : "never"}</Measure>}>
            <p className="text-3 text-ink">Last backup</p>
          </Row>
        </>
      )}
    </>
  );
}
