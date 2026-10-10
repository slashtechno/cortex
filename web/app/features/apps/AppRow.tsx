import { Link } from "react-router";
import { ExternalLink } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";
import { Callout } from "../../components/Callout.tsx";
import { Pill } from "../../components/Pill.tsx";
import type { AppState, HostedApp } from "./types.ts";

const LOOK: Record<AppState, { dot: string; label: string }> = {
  proposed: { dot: "bg-warning", label: "Proposed" },
  stopped: { dot: "bg-muted-foreground/50", label: "Stopped" },
  starting: { dot: "bg-running", label: "Starting" },
  running: { dot: "bg-success", label: "Running" },
  crashed: { dot: "bg-destructive", label: "Crashed" },
};

/** One hosted app. A proposal shows what it would run, since approving it is the review. */
export function AppRow({
  app,
  onApprove,
  onReject,
  onStart,
  onStop,
  onRestart,
  onLog,
  onDelete,
}: {
  app: HostedApp;
  onApprove: () => void;
  onReject: () => void;
  onStart: () => void;
  onStop: () => void;
  onRestart: () => void;
  onLog: () => void;
  onDelete: () => void;
}) {
  const look = LOOK[app.state];
  const proposed = app.status === "proposed";

  return (
    <article className="grid gap-3 rounded-xl border bg-card p-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2 className="min-w-0 text-sm font-semibold break-words">{app.name}</h2>
        <Pill dot={look.dot} ring={app.state === "starting"}>
          {look.label}
        </Pill>
      </header>

      {proposed && (
        <Callout tone="warn" title="The agent proposed this app">
          Approving it runs the command in the box and publishes port {app.port} to the devices your Tailscale policy allows. Rejecting it removes the proposal.
        </Callout>
      )}
      {app.state === "crashed" && (
        <Callout tone="error">The command exited{app.exitCode !== null ? ` with code ${app.exitCode}` : ""}. It restarts with a growing delay.</Callout>
      )}

      <dl className="grid gap-x-6 gap-y-1 text-xs text-muted-foreground sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt>Command</dt>
        <dd>
          <code className="break-all">{app.command}</code>
        </dd>
        <dt>Folder</dt>
        <dd>
          <code className="break-all">{app.directory}</code>
        </dd>
        <dt>Port</dt>
        <dd>{app.port}</dd>
        {!proposed && (
          <>
            <dt>Address</dt>
            <dd>
              {app.url ? (
                <a href={app.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">
                  {app.url} <ExternalLink className="size-3" />
                </a>
              ) : (
                "Set the apps host to get an address."
              )}
            </dd>
          </>
        )}
        {app.sessionId && (
          <>
            <dt>Built in</dt>
            <dd>
              <Link to={`/?session=${app.sessionId}`} className="underline underline-offset-2">
                Open the chat
              </Link>
            </dd>
          </>
        )}
      </dl>

      <footer className="flex flex-wrap gap-2">
        {proposed ? (
          <>
            <Button size="sm" onClick={onApprove}>
              Approve
            </Button>
            <Button size="sm" variant="outline-destructive" onClick={onReject}>
              Reject
            </Button>
          </>
        ) : (
          <>
            {app.status === "running" ? (
              <>
                <Button size="sm" variant="outline" onClick={onRestart}>
                  Restart
                </Button>
                <Button size="sm" variant="outline" onClick={onStop}>
                  Stop
                </Button>
              </>
            ) : (
              <Button size="sm" onClick={onStart}>
                Start
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onLog}>
              Log
            </Button>
            <Button size="sm" variant="outline-destructive" onClick={onDelete}>
              Delete
            </Button>
          </>
        )}
      </footer>
    </article>
  );
}
