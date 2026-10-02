import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, extractError } from "../../lib/api.ts";
import { Badge } from "../../components/ui/badge.tsx";
import { Notice } from "../../components/Notice.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { pollDeviceFlow, type DevicePollBody } from "./devicePoll.ts";

// Badge, connect/disconnect actions and error line shared by both OAuth flows.
function OAuthStatusCard({
  connected,
  busy,
  error,
  connectLabel,
  onConnect,
  onDisconnect,
  children,
}: {
  connected: boolean;
  busy: boolean;
  error: string;
  connectLabel: string;
  onConnect: () => void;
  onDisconnect: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border p-1.5">
      <Badge variant={connected ? "success" : "warning"} className="w-fit">
        {connected ? "connected" : "not connected"}
      </Badge>
      {children}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <RowAction onClick={onConnect} disabled={busy}>
          {connected ? "reconnect" : connectLabel}
        </RowAction>
        {connected && (
          <RowAction tone="destructive" onClick={onDisconnect} disabled={busy}>
            disconnect
          </RowAction>
        )}
      </div>
      <Notice>{error}</Notice>
    </div>
  );
}

function useOAuthState(serverId: string, onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function disconnect() {
    setBusy(true);
    setError("");
    try {
      const res = await api.mcp.servers[":id"].oauth.disconnect.$post({ param: { id: serverId } });
      if (!res.ok) setError(await extractError(res, "failed to disconnect"));
    } catch {
      setError("failed to disconnect — check your connection");
    }
    setBusy(false);
    onChanged();
  }

  return { busy, setBusy, error, setError, disconnect };
}

type OAuthProps = { serverId: string; connected: boolean; onChanged: () => void };

// Authorization-code flow: a real top-level navigation to the remote server's consent page,
// which redirects back to this page with ?oauth=... (handled by useMcpServers).
export function OAuthSection({ serverId, connected, onChanged }: OAuthProps) {
  const { busy, setBusy, error, setError, disconnect } = useOAuthState(serverId, onChanged);

  async function connect() {
    setBusy(true);
    setError("");
    try {
      const res = await api.mcp.servers[":id"].oauth.start.$post({ param: { id: serverId } });
      const body = (await res.json()) as { authorizationUrl?: string; connected?: boolean; error?: string };
      if (body.authorizationUrl) {
        window.location.href = body.authorizationUrl;
        return;
      }
      if (body.connected) onChanged();
      else setError(body.error ?? "failed to start OAuth");
    } catch {
      setError("failed to start OAuth — check your connection");
    }
    setBusy(false);
  }

  return (
    <OAuthStatusCard
      connected={connected}
      busy={busy}
      error={error}
      connectLabel="connect via OAuth"
      onConnect={connect}
      onDisconnect={disconnect}
    />
  );
}

type DeviceCode = { userCode: string; verificationUri: string; verificationUriComplete?: string };

// GitHub's poll-based device flow, for servers without dynamic client registration.
export function DeviceFlowSection({ serverId, connected, onChanged }: OAuthProps) {
  const { busy, setBusy, error, setError, disconnect } = useOAuthState(serverId, onChanged);
  const [device, setDevice] = useState<DeviceCode | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function pollOnce(): Promise<DevicePollBody> {
    const res = await api.mcp.servers[":id"].oauth.device.poll.$post({ param: { id: serverId } });
    if (res.status >= 500) throw new Error("poll failed");
    if (!res.ok) return { status: "error", error: await extractError(res, "device flow failed") };
    return (await res.json()) as DevicePollBody;
  }

  async function connect() {
    setBusy(true);
    setError("");
    let started: (DeviceCode & { intervalSeconds: number }) | { error: string };
    try {
      const res = await api.mcp.servers[":id"].oauth.device.start.$post({ param: { id: serverId } });
      started = (await res.json()) as typeof started;
      if (!res.ok && !("error" in started)) started = { error: "failed to start device flow" };
    } catch {
      started = { error: "failed to start device flow — check your connection" };
    }
    if ("error" in started) {
      setBusy(false);
      setError(started.error);
      return;
    }
    setDevice({
      userCode: started.userCode,
      verificationUri: started.verificationUri,
      verificationUriComplete: started.verificationUriComplete,
    });

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const outcome = await pollDeviceFlow({ pollOnce, intervalSeconds: started.intervalSeconds, signal: controller.signal });
    if (outcome.status === "cancelled") return;
    setDevice(null);
    setBusy(false);
    if (outcome.status === "error") setError(outcome.error || "device flow failed");
    else onChanged();
  }

  return (
    <OAuthStatusCard
      connected={connected}
      busy={busy}
      error={error}
      connectLabel="connect via device code"
      onConnect={connect}
      onDisconnect={disconnect}
    >
      {device && (
        <p className="text-xs">
          Enter code <code className="font-semibold">{device.userCode}</code> at{" "}
          <a className="break-all underline" href={device.verificationUriComplete ?? device.verificationUri} target="_blank" rel="noreferrer">
            {device.verificationUri}
          </a>
        </p>
      )}
    </OAuthStatusCard>
  );
}
