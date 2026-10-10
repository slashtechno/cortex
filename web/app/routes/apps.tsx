import { useCallback, useEffect, useState } from "react";
import { AppWindow } from "lucide-react";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Callout } from "../components/Callout.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { useLifecycleActions } from "../features/shared/useLifecycleActions.ts";
import { AppLogDialog } from "../features/apps/AppLogDialog.tsx";
import { AppRow } from "../features/apps/AppRow.tsx";
import type { HostedApp } from "../features/apps/types.ts";

export default function Apps() {
  const [apps, setApps] = useState<HostedApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingRemove, setPendingRemove] = useState<HostedApp | null>(null);
  const [logId, setLogId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.apps.$get();
      if (res.ok) setApps((await res.json()) as HostedApp[]);
      else setError(await extractError(res, "failed to load apps"));
    } catch {
      setError("failed to load apps — check your connection");
    }
    setLoading(false);
  }, []);

  const act = useLifecycleActions(refresh, setError);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const post = (verb: "approve" | "start" | "stop" | "restart", id: string) => act(verb, () => api.apps[":id"][verb].$post({ param: { id } }));
  const needsHost = apps.length > 0 && apps.every((a) => !a.url);

  return (
    <PageShell>
      <PageHeader title="Apps" description="Small web apps the agent built. Each runs in the box and is published on your tailnet at its own port." />

      {error && (
        <Callout tone="error" onDismiss={() => setError("")}>
          {error}
        </Callout>
      )}
      {needsHost && (
        <Callout tone="warn" title="No apps host">
          Set [apps].host in config.toml to the MagicDNS name of the cortex-apps node to show links.
        </Callout>
      )}

      {loading ? (
        <ListSkeleton rows={2} rowClassName="h-32" />
      ) : apps.length === 0 ? (
        <EmptyState icon={AppWindow} title="No apps">
          An app the agent proposes appears here and waits for your approval.
        </EmptyState>
      ) : (
        <div className="grid gap-4">
          {apps.map((app) => (
            <AppRow
              key={app.id}
              app={app}
              onApprove={() => post("approve", app.id)}
              onReject={() => setPendingRemove(app)}
              onStart={() => post("start", app.id)}
              onStop={() => post("stop", app.id)}
              onRestart={() => post("restart", app.id)}
              onLog={() => setLogId(app.id)}
              onDelete={() => setPendingRemove(app)}
            />
          ))}
        </div>
      )}

      <AppLogDialog appId={logId} onClose={() => setLogId(null)} />
      <ConfirmDialog
        open={pendingRemove !== null}
        title={pendingRemove?.status === "proposed" ? "Reject proposal" : "Delete app"}
        description={
          pendingRemove?.status === "proposed"
            ? "Reject this proposal? It is removed."
            : "Stop this app and remove it from the list? Its files stay in the workspace."
        }
        confirmLabel={pendingRemove?.status === "proposed" ? "Reject" : "Delete"}
        destructive
        onConfirm={async () => {
          if (pendingRemove) await act("delete", () => api.apps[":id"].$delete({ param: { id: pendingRemove.id } }));
          setPendingRemove(null);
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </PageShell>
  );
}
