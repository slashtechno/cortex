// Settings, Access: the address this browser uses, how apps get theirs, the app URL pattern and the Tailscale sidecar.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "../../lib/cn.ts";
import { CircleCheck, Circle, CircleSlash, ExternalLink, TriangleAlert } from "lucide-react";
import type { AppHostStatus, TailscaleMode, TailscaleState } from "@cortex/shared";
import { api, ApiError } from "../../lib/api.ts";
import { Button, Field, Row, Select, TextInput, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

const MODE_LABEL: Record<AppHostStatus["mode"], string> = { localhost: "localhost", sslip: "sslip.io", pattern: "Your domain", tailscale: "Tailscale" };
const STATUS_ICON = { active: CircleCheck, available: Circle, unavailable: CircleSlash } as const;
const STATUS_WORD = { active: "In use from here", available: "Available", unavailable: "Not set up" } as const;

const TS_WORD: Record<TailscaleState["status"], string> = {
  missing: "Sidecar not running",
  "needs-key": "Needs an auth key or sign-in",
  "key-refused": "Auth key refused",
  starting: "Starting",
  certificate: "Getting a certificate, about a minute",
  running: "Connected",
  error: "Error",
};
// States that change on their own, so the page asks again.
const TS_SETTLING = new Set<TailscaleState["status"]>(["needs-key", "key-refused", "starting", "certificate"]);

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-2 flex gap-2 rounded-1 bg-signal-wash px-3 py-2 text-2 text-signal-ink">
      <TriangleAlert size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function Access() {
  const qc = useQueryClient();
  const toast = useToast();
  const access = useQuery({
    queryKey: ["access"],
    queryFn: api.access,
    refetchInterval: (q) => {
      const ts = q.state.data?.tailscale;
      return ts && (TS_SETTLING.has(ts.status) || ts.slowFirstVisit || (ts.mode !== "off" && TS_SETTLING.has(ts.apps.status))) ? 5000 : false;
    },
  });
  const [pattern, setPattern] = useState("");
  const [patternError, setPatternError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tsError, setTsError] = useState<string | null>(null);
  const a = access.data;
  useEffect(() => {
    if (a) setPattern(a.pattern ?? "");
  }, [a?.pattern]);

  async function savePattern(value: string | null) {
    setBusy("pattern");
    setPatternError(null);
    try {
      qc.setQueryData(["access"], await api.setAppPattern(value));
      await qc.invalidateQueries({ queryKey: ["apps"] });
      toast.add({ title: value ? "App URL pattern saved" : "App URL pattern removed" });
    } catch (e) {
      setPatternError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function setMode(mode: TailscaleMode) {
    setBusy("tailscale");
    setTsError(null);
    try {
      qc.setQueryData(["access"], await api.setTailscale(mode));
    } catch (e) {
      setTsError(e instanceof ApiError ? e.message : errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (access.error)
    return (
      <p role="alert" className="text-2 text-fail">
        {access.error.message}
      </p>
    );
  if (!a) return <p className="text-2 text-ink-3">Loading</p>;
  const ts = a.tailscale;
  return (
    <>
      <SectionTitle>this browser</SectionTitle>
      <Row aside={<span className="font-mono text-1 text-ink-3">{a.cortex.kind === "loopback" ? "this device" : a.cortex.kind === "ip" ? "by address" : "by name"}</span>}>
        <p className="truncate font-mono text-2 text-ink">{a.cortex.url}</p>
      </Row>
      {a.reduced && <Warning>Plain HTTP: no notifications or installing as an app. Use HTTPS for those.</Warning>}

      <SectionTitle>app addresses</SectionTitle>
      <p className="mb-2 text-2 text-ink-3">Each app gets its own hostname, based on how you open Cortex.</p>
      <ul>
        {a.modes.map((m) => {
          const Icon = STATUS_ICON[m.status];
          return (
            <li key={m.mode} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-rule py-3">
              <Icon size={16} strokeWidth={1.75} aria-hidden className={cn("mt-0.5 shrink-0", m.status === "active" ? "text-ok" : "text-ink-3")} />
              <div className="min-w-0 flex-1 basis-56">
                <p className="text-3 text-ink">{MODE_LABEL[m.mode]}</p>
                {m.example && <p className="truncate font-mono text-1 text-ink-2">{m.example}</p>}
                <p className="text-2 text-ink-3">{m.detail}</p>
              </div>
              <span className="font-mono text-1 text-ink-3">{STATUS_WORD[m.status]}</span>
            </li>
          );
        })}
      </ul>

      <SectionTitle>app url pattern</SectionTitle>
      <form
        className="grid max-w-xl gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void savePattern(pattern.trim() || null);
        }}
      >
        <Field label="Pattern" error={patternError} hint="A wildcard name that points at Cortex.">
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              invalid={!!patternError}
              placeholder="https://{app}.apps.example.com"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              className="font-mono text-2"
            />
          )}
        </Field>
        {a.sameSite && <Warning>Apps on Cortex's domain could act as you. Use a different domain.</Warning>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit" disabled={busy !== null || (pattern.trim() || null) === a.pattern}>
            {busy === "pattern" ? "Saving" : "Save"}
          </Button>
          {a.pattern && (
            <Button variant="quiet" disabled={busy !== null} onClick={() => (setPattern(""), void savePattern(null))}>
              Remove
            </Button>
          )}
        </div>
      </form>

      <SectionTitle>tailscale</SectionTitle>
      <Row
        aside={
          <Select
            label="Tailscale mode"
            value={ts.mode}
            onChange={(v) => void setMode(v as TailscaleMode)}
            disabled={busy !== null}
            className="w-56"
            groups={[
              {
                label: "",
                options: [
                  { value: "off", label: "Off" },
                  { value: "serve", label: "Serve", detail: "HTTPS on your tailnet" },
                  { value: "funnel", label: "Funnel", detail: a.totp ? "HTTPS on the internet" : "HTTPS on the internet · needs two-factor" },
                ],
              },
            ]}
          />
        }
      >
        <p className="text-3 text-ink">{TS_WORD[ts.status]}</p>
        {ts.url && (
          <a href={ts.url} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline">
            {ts.url} <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
          </a>
        )}
        {ts.slowFirstVisit && <p className="text-2 text-ink-3">The first visit may take a minute while the certificate is issued.</p>}
        {ts.authUrl && (
          <a href={ts.authUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-2 text-ink underline underline-offset-2">
            Sign in to Tailscale <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
          </a>
        )}
        {ts.error && <p className="text-2 break-words text-fail">{ts.error}</p>}
        {ts.status === "missing" && (
          <p className="text-2 text-ink-3">
            Start it with <code className="font-mono text-1 break-all">docker compose --profile tailscale up -d</code>
          </p>
        )}
        {ts.status === "key-refused" && (
          <p className="text-2 text-ink-3">
            Replace <code className="font-mono text-1">TS_AUTHKEY</code>, or remove it for a sign-in link.
          </p>
        )}
      </Row>
      {ts.mode !== "off" && ts.status !== "missing" && (
        <Row aside={<span className="font-mono text-1 text-ink-3">tailnet only</span>}>
          <p className="text-3 text-ink">Apps: {TS_WORD[ts.apps.status]}</p>
          {ts.apps.url && <p className="truncate font-mono text-1 text-ink-2">{ts.apps.url}:&lt;port&gt;</p>}
          {ts.apps.authUrl && (
            <a href={ts.apps.authUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-2 text-ink underline underline-offset-2">
              Sign in the apps sidecar <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
            </a>
          )}
          {ts.apps.error && <p className="text-2 break-words text-fail">{ts.apps.error}</p>}
        </Row>
      )}
      {ts.mode === "funnel" && <Warning>The sign-in page is on the internet. Apps stay on your tailnet.</Warning>}
      {tsError && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {tsError}
        </p>
      )}
    </>
  );
}
