// Settings, Access: the addresses Cortex and its apps open at from this browser, and Tailscale.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import type { TailscaleMode, TailscaleState } from "@cortex/shared";
import { api, loadError } from "../../lib/api.ts";
import { Row, Select, FormError, Warning } from "../../components/Form.tsx";
import { Command } from "../../components/CopyButton.tsx";
import { SectionTitle, Loading } from "../../components/Page.tsx";

const TS_WORD: Record<TailscaleState["status"], string> = {
  missing: "Sidecar not running",
  "needs-key": "Needs an auth key or sign-in",
  "key-refused": "Auth key refused",
  starting: "Starting",
  running: "Connected",
  error: "Error",
};
// States that change on their own, so the page asks again.
const TS_SETTLING = new Set<TailscaleState["status"]>(["needs-key", "key-refused", "starting"]);

export function Access() {
  const qc = useQueryClient();
  const access = useQuery({
    queryKey: ["access"],
    queryFn: api.access,
    refetchInterval: (q) => (q.state.data && TS_SETTLING.has(q.state.data.tailscale.status) ? 5000 : false),
  });
  const a = access.data;
  const setMode = useMutation({ mutationFn: api.setTailscale, onSuccess: (next) => qc.setQueryData(["access"], next) });

  if (loadError(access)) return <FormError error={loadError(access)} />;
  if (!a) return <Loading />;
  const ts = a.tailscale;
  return (
    <>
      <SectionTitle>This browser</SectionTitle>
      <Row aside={<span className="font-mono text-1 text-ink-3">{a.cortex.kind === "loopback" ? "this device" : a.cortex.kind === "ip" ? "by address" : "by name"}</span>}>
        <p className="font-mono text-2 break-all text-ink">{a.cortex.url}</p>
      </Row>
      {a.reduced && <Warning>Plain HTTP: no notifications or installing as an app. Use HTTPS for those.</Warning>}

      <SectionTitle>App addresses</SectionTitle>
      <Row>
        {a.portUrl ? <p className="font-mono text-2 break-all text-ink">{a.portUrl}</p> : <p className="text-3 text-ink">None from this address</p>}
        {a.portUrl && <p className="text-2 text-ink-3">Apps open in a browser signed in to Cortex.</p>}
      </Row>

      <SectionTitle>Tailscale</SectionTitle>
      <Row
        aside={
          <Select
            label="Tailscale mode"
            value={ts.mode}
            onChange={(v) => setMode.mutate(v as TailscaleMode)}
            disabled={setMode.isPending}
            className="w-56"
            options={[
              { value: "off", label: "Off" },
              { value: "serve", label: "Serve", detail: "HTTPS on your tailnet" },
              { value: "funnel", label: "Funnel", detail: a.totp ? "HTTPS on the internet" : "HTTPS on the internet · needs two-factor" },
            ]}
          />
        }
      >
        <p className="text-3 text-ink">{TS_WORD[ts.status]}</p>
        {ts.url && (
          <a href={ts.url} target="_blank" rel="noreferrer" className="font-mono text-1 break-all text-ink-2 underline-offset-2 hover:underline">
            {ts.url} <ExternalLink size={12} strokeWidth={1.75} aria-hidden className="inline align-baseline" />
          </a>
        )}
        {ts.authUrl && (
          <a href={ts.authUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-2 text-ink underline underline-offset-2">
            Sign in to Tailscale <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
          </a>
        )}
        {ts.error && <p className="text-2 break-words text-fail">{ts.error}</p>}
        {ts.status === "missing" && (
          <div className="mt-1 grid gap-1">
            <p className="text-2 text-ink-3">Start it with</p>
            <Command>docker compose --profile tailscale up -d</Command>
          </div>
        )}
        {ts.status === "key-refused" && (
          <p className="text-2 text-ink-3">
            Replace <code className="font-mono text-1">TS_AUTHKEY</code>, or remove it for a sign-in link.
          </p>
        )}
      </Row>
      {ts.mode === "funnel" && <Warning>The sign-in page is on the internet. Apps stay on your tailnet.</Warning>}
      <FormError error={setMode.error} className="mt-2" />
    </>
  );
}
