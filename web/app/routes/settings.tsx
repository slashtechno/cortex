import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { Button } from "../components/ui/button.tsx";
import { cn } from "../lib/cn.ts";

const MODES = [
  { id: "basic", label: "basic", hint: "safe tools only" },
  { id: "ask", label: "ask", hint: "per-capability approval" },
  { id: "dangerous", label: "dangerous", hint: "full trust, no per-call friction" },
] as const;

export default function Settings() {
  const [providers, setProviders] = useState<string[]>([]);

  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
  }, []);

  return (
    <PageShell>
      <PageTitle>Settings</PageTitle>

      <DefaultModeSection />
      <SessionModeSection />

      <section className="mb-6">
        <h2 className="mb-1 text-sm font-semibold">Providers</h2>
        <ul className="text-sm text-muted-foreground">
          {providers.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </section>

      <TotpSection />
    </PageShell>
  );
}

// Applies to every NEW session (chat, scheduled, heartbeat) — see
// config/load.ts's default_mode and routes/chat.ts's session-create.
// Independent of any open chat session, so it's usable from a cold /settings
// visit, not gated behind having clicked into a chat first.
function DefaultModeSection() {
  const [mode, setMode] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => setMode((await r.json()).auth?.default_mode ?? "basic"));
  }, []);

  async function changeDefault(next: string) {
    setError("");
    const res = await api.config.$patch({
      json: { default_mode: next as "basic" | "ask" | "dangerous" },
    });
    if (res.ok) {
      setMode((await res.json()).auth?.default_mode ?? next);
    } else {
      const body = await res.json();
      setError(body.error ?? "failed to change default mode");
    }
  }

  return (
    <section className="mb-6">
      <h2 className="mb-1 text-sm font-semibold">Default mode</h2>
      <p className="mb-2 text-xs text-muted-foreground">Applied to every new session — chat, scheduled, or heartbeat.</p>
      <div className="mb-3 flex gap-2">
        {MODES.map((m) => (
          <Button
            key={m.id}
            disabled={mode === null}
            variant={mode === m.id ? "default" : "outline"}
            size="sm"
            onClick={() => changeDefault(m.id)}
            title={m.hint}
          >
            {m.label}
          </Button>
        ))}
      </div>
      {error && <p className={cn("text-sm text-destructive")}>{error}</p>}
    </section>
  );
}

// Overrides the mode for one already-running/open session — only meaningful
// with a session open, unlike the default above.
function SessionModeSection() {
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [mode, setMode] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!sessionId) return;
    api.sessions[":id"].$get({ param: { id: sessionId } }).then(async (r) => {
      if (!r.ok) return;
      const session = await r.json();
      setMode(session.mode);
      setStatus(session.status);
    });
  }, [sessionId]);

  async function changeMode(next: string) {
    if (!sessionId) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { mode: next as "basic" | "ask" | "dangerous" },
    });
    if (res.ok) {
      const updated = await res.json();
      setMode(updated.mode);
      setStatus(updated.status);
    } else {
      const body = await res.json();
      setError(body.error ?? "failed to change mode");
    }
  }

  return (
    <section className="mb-6">
      <h2 className="mb-1 text-sm font-semibold">Current session mode</h2>
      {!sessionId && <p className="text-sm text-muted-foreground">Open a chat session first to override its mode.</p>}
      {sessionId && (
        <>
          <div className="mb-3 flex gap-2">
            {MODES.map((m) => (
              <Button
                key={m.id}
                disabled={mode === null}
                variant={mode === m.id ? "default" : "outline"}
                size="sm"
                onClick={() => changeMode(m.id)}
                title={m.hint}
              >
                {m.label}
              </Button>
            ))}
          </div>
          {status && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              current session status <StatusBadge status={status} />
            </div>
          )}
        </>
      )}
      {error && <p className={cn("text-sm text-destructive")}>{error}</p>}
    </section>
  );
}

function TotpSection() {
  const [enabled, setEnabled] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    const res = await api.auth.totp.status.$get();
    if (res.ok) {
      const data = await res.json();
      setEnabled(data.enabled);
      setRemaining(data.remainingRecoveryCodes);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function startSetup() {
    setError("");
    const res = await api.auth.totp.setup.$post({ json: { password: password || undefined } });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError("error" in body && typeof body.error === "string" ? body.error : "failed to start setup");
      return;
    }
    setSetup(await res.json());
  }

  async function confirmSetup() {
    setError("");
    const res = await api.auth.totp.confirm.$post({ json: { code } });
    if (!res.ok) {
      setError("invalid code");
      return;
    }
    const data = await res.json();
    setRecoveryCodes(data.recoveryCodes);
    setSetup(null);
    setCode("");
    refresh();
  }

  async function disable() {
    setError("");
    const res = await api.auth.totp.disable.$post({ json: { password } });
    if (!res.ok) {
      setError("invalid password");
      return;
    }
    setPassword("");
    refresh();
  }

  return (
    <section>
      <h2 className="mb-1 text-sm font-semibold">Two-factor authentication</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {enabled ? `Enabled — ${remaining} recovery code(s) left.` : "Not enabled."}
      </p>

      {recoveryCodes && (
        <div className="mb-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
          Save these recovery codes now — shown once:
          <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-sm text-foreground">
            {recoveryCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </div>
      )}

      {!enabled && !setup && <Button size="sm" onClick={startSetup}>Enable 2FA</Button>}

      {setup && (
        <div className="flex flex-col gap-2">
          <p className="break-all text-xs text-muted-foreground">{setup.uri}</p>
          <input
            className="h-9 rounded-md border border-border bg-transparent px-3 text-sm"
            placeholder="Enter 6-digit code from your authenticator app"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button size="sm" onClick={confirmSetup}>Confirm</Button>
        </div>
      )}

      {enabled && (
        <div className="flex items-center gap-2">
          <input
            className="h-9 rounded-md border border-border bg-transparent px-3 text-sm"
            type="password"
            placeholder="Password to disable"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button size="sm" variant="destructive" onClick={disable}>Disable 2FA</Button>
        </div>
      )}

      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}
