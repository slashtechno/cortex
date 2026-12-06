// Settings, Connections: MCP servers, their tools with a per-tool setting, and which projects offer them.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plug, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import type { ConnectionAuth, ConnectionSummary, ConnectionToolSummary, RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { useProjects } from "../../lib/ownership.ts";
import { Button, Dialog, Field, Row, Select, Switch, TextInput, errorText } from "../../components/Form.tsx";
import { Empty, SectionTitle } from "../../components/Page.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Disclosure } from "../../components/ToolLine.tsx";
import { useToast } from "../../components/Toaster.tsx";

const STATUS: Record<ConnectionSummary["status"], { word: string; className: string }> = {
  new: { word: "Not listed yet", className: "text-ink-3" },
  ready: { word: "Ready", className: "text-ok" },
  needs_auth: { word: "Needs authorization", className: "text-signal-ink" },
  error: { word: "Error", className: "text-fail" },
};
const GATE: Record<ConnectionToolSummary["gate"], string> = { run: "Runs (reads only)", ask: "Asks (may send or delete)", review: "Reviewed in Auto" };

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "");

/** The local network switch: turning it on names the host in a confirmation first. */
export function LocalSwitch({ name, host, checked, onChange, disabled }: { name: string; host: string; checked: boolean; onChange: (on: boolean) => Promise<void> | void; disabled?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row
      className="border-b-0 py-0"
      aside={<Switch label="Allow local network address" checked={checked} disabled={disabled || !host} onChange={(on) => (on ? setConfirm(true) : void onChange(false))} />}
    >
      <p className="text-3 text-ink">Allow local network address</p>
      <p className="text-2 text-ink-3">
        {checked
          ? `${name || "This connection"} may reach ${host}. Every other private or local address stays blocked.`
          : "For a server on this machine or the local network. Off, private and local addresses are refused."}
      </p>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Allow a local address?"
        path={host}
        detail={`${name || "This connection"} will be able to reach ${host}, even when it is on this machine or the local network. Only this host and port is allowed; redirects elsewhere stay blocked.`}
        action="Allow"
        onConfirm={async () => {
          await onChange(true);
        }}
      />
    </Row>
  );
}

function AddForm({ onDone }: { onDone: (c: ConnectionSummary) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [auth, setAuth] = useState<ConnectionAuth>("oauth");
  const [header, setHeader] = useState("Authorization");
  const [token, setToken] = useState("");
  const [local, setLocal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          onDone(await api.addConnection({ name, url, auth, ...(auth === "token" ? { header, token } : {}), ...(local ? { allowLocal: true } : {}) }));
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Name" hint="Lowercase. Tools appear as mcp__name__tool.">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={name}
            onChange={(e) => setName(e.target.value.toLowerCase())}
            className="font-mono text-2"
            spellCheck={false}
            autoComplete="off"
            placeholder="notion"
          />
        )}
      </Field>
      <Field label="Server URL" hint="The MCP endpoint.">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            inputMode="url"
            className="font-mono text-2"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://mcp.notion.com/mcp"
          />
        )}
      </Field>
      <Field label="Sign-in">
        {(id) => (
          <Select
            id={id}
            value={auth}
            onChange={(v) => setAuth(v as ConnectionAuth)}
            groups={[
              {
                label: "",
                options: [
                  { value: "oauth", label: "OAuth", detail: "Authorize in the browser after adding" },
                  { value: "token", label: "Token", detail: "An API key or personal token" },
                  { value: "none", label: "None", detail: "A public server" },
                ],
              },
            ]}
          />
        )}
      </Field>
      {auth === "token" && (
        <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <Field label="Header">{(id) => <TextInput id={id} value={header} onChange={(e) => setHeader(e.target.value)} className="font-mono text-2" spellCheck={false} />}</Field>
          <Field label="Token" hint={header.toLowerCase() === "authorization" ? "Sent as Bearer <token>." : undefined}>
            {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />}
          </Field>
        </div>
      )}
      <LocalSwitch name={name} host={hostOf(url)} checked={local && !!hostOf(url)} onChange={setLocal} />
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex justify-end">
        <Button variant="primary" type="submit" disabled={busy || !name || !url}>
          {busy ? "Connecting" : "Add connection"}
        </Button>
      </div>
    </form>
  );
}

const POLICY_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny" },
];

function ConnectionCard({ c }: { c: ConnectionSummary }) {
  const qc = useQueryClient();
  const projects = useProjects();
  const [open, setOpen] = useState(c.status !== "ready");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [token, setToken] = useState("");
  const put = (next: ConnectionSummary) => void qc.setQueryData<ConnectionSummary[]>(["connections"], (all) => all?.map((x) => (x.id === next.id ? next : x)));
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const status = STATUS[c.status];
  return (
    <section className="border-b border-rule py-3" aria-label={c.name}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex min-w-0 flex-1 basis-60 items-center gap-2 rounded-1 px-1.5 py-1 text-left">
          <Plug size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
          <span className="min-w-0">
            <span className="block font-mono text-2 text-ink">{c.name}</span>
            <span className="block truncate font-mono text-1 text-ink-3">{c.url}</span>
          </span>
        </button>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className={cn("text-2", status.className)}>
            {status.word}
            {c.status === "ready" && ` · ${c.tools.length} tools`}
          </span>
          {c.auth === "oauth" && (
            <Button
              variant={c.status === "needs_auth" ? "primary" : "quiet"}
              disabled={!!busy}
              onClick={() =>
                run("auth", async () => {
                  const r = await api.authorizeConnection(c.id);
                  if ("url" in r) window.location.assign(r.url);
                  else put(r.connection);
                })
              }
            >
              {busy === "auth" ? "Opening" : c.status === "needs_auth" ? "Authorize" : "Reauthorize"}
            </Button>
          )}
          <Button variant="quiet" aria-label={`Refresh ${c.name}`} disabled={!!busy} onClick={() => run("refresh", async () => put(await api.refreshConnection(c.id)))}>
            <RefreshCw size={14} strokeWidth={1.75} aria-hidden className={cn(busy === "refresh" && "motion-safe:animate-spin")} />
          </Button>
          <Button variant="danger" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(true)}>
            <Trash2 size={14} strokeWidth={1.75} aria-hidden />
          </Button>
        </div>
      </div>
      {(error || c.error) && (
        <p role="alert" className="mt-1 text-2 text-fail">
          {error ?? c.error}
        </p>
      )}
      <Disclosure open={open} id={`conn-${c.id}`}>
        <div className="grid gap-4 pt-3 pl-1">
          {c.auth === "token" && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run("token", async () => (put(await api.setConnectionToken(c.id, token)), setToken("")));
              }}
            >
              <div className="min-w-0 flex-1 basis-56">
                <Field label="Replace token">{(id) => <TextInput id={id} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />}</Field>
              </div>
              <Button type="submit" disabled={!token || !!busy}>
                Save
              </Button>
            </form>
          )}
          <LocalSwitch name={c.name} host={hostOf(c.url)} checked={!!c.allowHost} disabled={!!busy} onChange={(on) => run("local", async () => put(await api.setConnectionLocal(c.id, on)))} />
          <div>
            <p className="font-mono text-1 text-ink-3">offered in</p>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
              {projects.data?.map((p) => (
                // biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label
                <label key={p.id} className="flex items-center gap-2 text-2 text-ink-2">
                  <Switch
                    label={`Offer ${c.name} in ${p.isHome ? "Home" : p.name}`}
                    checked={c.projectIds.includes(p.id)}
                    onChange={(on) => run("projects", async () => put(await api.setConnectionProjects(c.id, on ? [...c.projectIds, p.id] : c.projectIds.filter((x) => x !== p.id))))}
                  />
                  {p.isHome ? "Home" : p.name}
                </label>
              ))}
            </div>
          </div>
          {c.tools.length > 0 && (
            <div>
              <p className="font-mono text-1 text-ink-3">tools</p>
              {c.tools.map((t) => (
                <Row
                  key={t.name}
                  className="last:border-b-0"
                  aside={
                    <div className="w-32">
                      <Select
                        label={`Setting for ${t.name}`}
                        value={t.policy ?? "default"}
                        onChange={(v) => run(`tool:${t.name}`, async () => put(await api.setToolPolicy(c.id, t.name, v === "default" ? null : (v as RuleVerdict))))}
                        groups={[{ label: "", options: POLICY_OPTIONS }]}
                      />
                    </div>
                  }
                >
                  <p className="truncate font-mono text-2 text-ink">{t.name}</p>
                  {t.description && <p className="line-clamp-2 text-2 text-ink-3">{t.description}</p>}
                  <p className="font-mono text-1 text-ink-3">default · {GATE[t.gate]}</p>
                </Row>
              ))}
            </div>
          )}
        </div>
      </Disclosure>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${c.name}?`}
        path={c.url}
        detail="Its tools leave every task, and its sign-in is deleted."
        action="Remove"
        onConfirm={async () => {
          await api.deleteConnection(c.id);
          await qc.invalidateQueries({ queryKey: ["connections"] });
        }}
      />
    </section>
  );
}

export function Connections() {
  const qc = useQueryClient();
  const toast = useToast();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const [adding, setAdding] = useState(false);
  const [params, setParams] = useSearchParams();

  // The OAuth callback lands here with the outcome in the query.
  useEffect(() => {
    const id = params.get("connection");
    if (!id) return;
    const error = params.get("error");
    toast.add(error ? { title: "Authorization failed", description: error, type: "error" } : { title: "Connection authorized" });
    setParams({}, { replace: true });
    void qc.invalidateQueries({ queryKey: ["connections"] });
  }, [params, setParams, toast, qc]);

  return (
    <>
      <SectionTitle
        aside={
          <Button onClick={() => setAdding(true)}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add connection
          </Button>
        }
      >
        connections
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">
        Remote MCP servers. Tools that only read run. In Auto, tools that may send or delete ask and other writes are reviewed; Strict asks before every write. A tool&apos;s setting applies in Auto,
        and Deny in both modes.
      </p>
      {connections.error && (
        <p role="alert" className="text-2 text-fail">
          {connections.error.message}
        </p>
      )}
      {connections.data?.length === 0 && <Empty title="No connections" detail="Add an MCP server, such as Notion or a calendar, to give tasks its tools." />}
      {connections.data?.map((c) => (
        <ConnectionCard key={c.id} c={c} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a connection">
        <AddForm
          onDone={async (c) => {
            setAdding(false);
            await qc.invalidateQueries({ queryKey: ["connections"] });
            toast.add(
              c.status === "ready"
                ? { title: `${c.name} added`, description: `${c.tools.length} tools` }
                : c.status === "needs_auth"
                  ? { title: `${c.name} added`, description: "Authorize it to list its tools." }
                  : { title: `${c.name} added with an error`, description: c.error ?? "", type: "error" },
            );
          }}
        />
      </Dialog>
    </>
  );
}
