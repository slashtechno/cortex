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

const MODE_LABEL: Record<AppHostStatus["mode"], string> = { localhost: "localhost", sslip: "sslip.io", pattern: "Your domain" };
const STATUS_ICON = { active: CircleCheck, available: Circle, unavailable: CircleSlash } as const;
const STATUS_WORD = { active: "In use from here", available: "Available", unavailable: "Not set up" } as const;

const TS_WORD: Record<TailscaleState["status"], string> = {
  missing: "The sidecar is not running",
  "needs-key": "Waiting for an auth key or a sign-in",
  starting: "Starting",
  running: "Connected",
  error: "Error",
};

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
  const access = useQuery({ queryKey: ["access"], queryFn: api.access });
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
      {a.reduced && (
        <Warning>
          Reduced: plain HTTP away from this device. Browsers allow no notifications, no installing as an app and no secure-context features here. Use HTTPS (Tailscale below, or a proxy with a
          certificate) for the full experience.
        </Warning>
      )}

      <SectionTitle>app addresses</SectionTitle>
      <p className="mb-2 text-2 text-ink-2">Each app has its own hostname. Which one depends on how this browser opens Cortex.</p>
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
        <Field label="Pattern" error={patternError} hint="For Cortex at a domain: a wildcard DNS name and certificate that point at the gateway, such as https://{app}.apps.example.com.">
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
        {a.sameSite && (
          <Warning>These apps share a site with Cortex. Use a different registrable domain, such as example.net for Cortex at example.com, so an app cannot send requests to Cortex as you.</Warning>
        )}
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
      <p className="mb-2 text-2 text-ink-2">
        An optional sidecar with its own machine name on your tailnet, separate from any Tailscale on the host. Start it with{" "}
        <code className="font-mono text-1">docker compose --profile tailscale up -d</code> and <code className="font-mono text-1">TS_AUTHKEY</code> set.
      </p>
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
                  { value: "funnel", label: "Funnel", detail: "HTTPS on the internet" },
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
        {ts.authUrl && (
          <a href={ts.authUrl} target="_blank" rel="noreferrer" className="block truncate font-mono text-1 text-ink-2 underline-offset-2 hover:underline">
            Sign the sidecar in
          </a>
        )}
        {ts.error && <p className="text-2 text-fail">{ts.error}</p>}
      </Row>
      {ts.mode !== "off" && ts.status === "missing" && <p className="mt-2 text-2 text-ink-3">The mode is saved and applies when the sidecar starts.</p>}
      {ts.mode === "funnel" && <Warning>Funnel puts the sign-in page on the internet. Two-factor sign-in stays on while it is.</Warning>}
      {!a.totp && <p className="mt-2 text-2 text-ink-3">Funnel needs two-factor sign-in, in Settings, Account.</p>}
      {tsError && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {tsError}
        </p>
      )}
    </>
  );
}
