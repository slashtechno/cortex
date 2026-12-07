// Settings, Access: the address this browser uses, where apps and open ports are reached from it, and the Tailscale sidecar.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, TriangleAlert } from "lucide-react";
import type { TailscaleMode, TailscaleState } from "@cortex/shared";
import { api, ApiError } from "../../lib/api.ts";
import { Row, Select, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";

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
  const access = useQuery({
    queryKey: ["access"],
    queryFn: api.access,
    refetchInterval: (q) => (q.state.data && (TS_SETTLING.has(q.state.data.tailscale.status) || q.state.data.tailscale.slowFirstVisit) ? 5000 : false),
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [tsError, setTsError] = useState<string | null>(null);
  const a = access.data;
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
      <Row>
        {a.portUrl ? <p className="truncate font-mono text-2 text-ink">{a.portUrl}</p> : <p className="text-3 text-ink">None from this address</p>}
        {a.portUrl && <p className="text-2 text-ink-3">Apps and open ports have no sign-in of their own.</p>}
      </Row>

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
      {ts.mode === "funnel" && <Warning>The sign-in page is on the internet. Apps stay on your tailnet.</Warning>}
      {tsError && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {tsError}
        </p>
      )}
    </>
  );
}
