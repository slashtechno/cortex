// Settings, Connections: MCP servers, mail accounts and calendar links, their tools with a per-tool setting, and which projects offer them.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Mail, Plug, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import type { ConnectionKind, ConnectionSummary, ConnectionToolSummary, RuleVerdict } from "@cortex/shared";
import { ApiError, api } from "../../lib/api.ts";
import { useProjects, projectLabel } from "../../lib/ownership.ts";
import { MAIL_PRESETS, mailAccount } from "../../lib/mail.ts";
import { Button, Dialog, Field, Row, Select, Switch, TextInput, errorText } from "../../components/Form.tsx";
import { Empty, SectionTitle, Tabs } from "../../components/Page.tsx";
import { SearchKey } from "../../components/SearchKey.tsx";
import { AddressPicker } from "../../components/connections/AddressPicker.tsx";
import { CalendarForm } from "../../components/connections/CalendarForm.tsx";
import { DeviceCode } from "../../components/connections/DeviceCode.tsx";
import { LocalSwitch, hostOf } from "../../components/connections/LocalSwitch.tsx";
import { MailForm } from "../../components/connections/MailForm.tsx";
import { MailboxPicker } from "../../components/connections/MailboxPicker.tsx";
import { McpForm } from "../../components/connections/McpForm.tsx";
import { SignIn } from "../../components/connections/SignIn.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Disclosure } from "../../components/ToolLine.tsx";
import { useToast } from "../../components/Toaster.tsx";

const STATUS: Record<ConnectionSummary["status"], { word: string; className: string }> = {
  new: { word: "Not listed yet", className: "text-ink-3" },
  ready: { word: "Ready", className: "text-ok" },
  needs_auth: { word: "Needs authorization", className: "text-signal-ink" },
  error: { word: "Error", className: "text-fail" },
};
const GATE: Record<ConnectionToolSummary["gate"], string> = { run: "runs (reads only)", ask: "asks (sends or deletes)", review: "reviewer decides", always: "always asks" };

const POLICY_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny", detail: "Also in Strict" },
];

const ICON: Record<ConnectionKind, typeof Plug> = { mcp: Plug, mail: Mail, calendar: CalendarDays };
/** What a row shows under its name: the account for mail, the host for a calendar, the URL for an MCP server. */
const whereOf = (c: ConnectionSummary) => (c.kind === "mail" ? `${mailAccount(c.url).user} · ${mailAccount(c.url).host}` : c.kind === "calendar" ? `${hostOf(c.url)} · read-only` : c.url);

/** The folders and addresses a mail connection may use; the folders are read from the account when the row opens. */
function Mailboxes({ c, onSaved }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void }) {
  const folders = useQuery({ queryKey: ["mailboxes", c.id], queryFn: () => api.connectionMailboxes(c.id), retry: false, staleTime: 60_000 });
  const saved = c.mailboxes ?? [];
  const [chosen, setChosen] = useState(saved);
  const savedAddresses = c.addresses ?? [];
  const [addresses, setAddresses] = useState(savedAddresses);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preset = MAIL_PRESETS.find((p) => p.host === mailAccount(c.url).host) ?? MAIL_PRESETS.at(-1)!;
  const same = (a: string[], b: string[]) => [...a].sort().join("\n") === [...b].sort().join("\n");
  const changed = !same(chosen, saved) || !same(addresses, savedAddresses);
  return (
    <div className="grid gap-4">
      <MailboxPicker all={folders.data?.mailboxes ?? []} value={chosen} onChange={setChosen} hint={preset.folders} disabled={busy} />
      <AddressPicker value={addresses} onChange={setAddresses} disabled={busy} />
      {(error ?? folders.error?.message) && (
        <p role="alert" className="text-2 text-fail">
          {error ?? folders.error?.message}
        </p>
      )}
      {changed && (
        <div>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onSaved(await api.setConnectionMailboxes(c.id, chosen, addresses));
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Save access
          </Button>
        </div>
      )}
    </div>
  );
}

function ConnectionCard({ c }: { c: ConnectionSummary }) {
  const qc = useQueryClient();
  const projects = useProjects();
  const [open, setOpen] = useState(c.status !== "ready");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [needsClient, setNeedsClient] = useState(false);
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
  const Icon = ICON[c.kind];
  return (
    <section className="border-b border-rule py-3" aria-label={c.name}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="press -mx-1.5 flex min-w-0 flex-1 basis-60 items-center gap-2 rounded-1 px-1.5 py-1 text-left">
          <Icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
          <span className="min-w-0">
            <span className="block font-mono text-2 text-ink">{c.name}</span>
            <span className="block truncate font-mono text-1 text-ink-3">{whereOf(c)}</span>
          </span>
        </button>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className={cn("text-2", status.className)}>
            {status.word}
            {c.status === "ready" && ` · ${c.tools.length} tools`}
          </span>
          {c.auth === "oauth" && (
            <Button
              variant={c.status === "needs_auth" && !c.device?.waiting ? "primary" : "quiet"}
              disabled={!!busy}
              onClick={() =>
                run("auth", async () => {
                  try {
                    const r = await api.authorizeConnection(c.id);
                    if ("url" in r) window.location.assign(r.url);
                    else put(r.connection);
                  } catch (e) {
                    // The server does not register apps itself: the row opens on the client ID fields.
                    if (e instanceof ApiError && e.field === "clientId") {
                      setNeedsClient(true);
                      setOpen(true);
                    }
                    throw e;
                  }
                })
              }
            >
              {busy === "auth" ? "Opening" : c.device ? "Start again" : c.status === "needs_auth" ? "Authorize" : "Reauthorize"}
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
      {c.device && <DeviceCode device={c.device} />}
      <Disclosure open={open} id={`conn-${c.id}`}>
        <div className="grid gap-4 pt-3 pl-1">
          {c.kind === "mail" && open && <Mailboxes c={c} onSaved={put} />}
          {c.kind === "mcp" && <SignIn key={`${c.auth}:${c.header}:${c.clientId}`} c={c} onSaved={put} needsClient={needsClient} />}
          {c.kind === "mail" && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run("token", async () => (put(await api.setConnectionToken(c.id, token)), setToken("")));
              }}
            >
              <div className="min-w-0 flex-1 basis-56">
                <Field label="Replace app password">{(id) => <TextInput id={id} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />}</Field>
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
                    label={`Offer ${c.name} in ${projectLabel(p)}`}
                    checked={c.projectIds.includes(p.id)}
                    onChange={(on) => run("projects", async () => put(await api.setConnectionProjects(c.id, on ? [...c.projectIds, p.id] : c.projectIds.filter((x) => x !== p.id))))}
                  />
                  {projectLabel(p)}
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
                        groups={[{ label: "", options: t.gate === "always" ? POLICY_OPTIONS.filter((p) => p.value !== "allow") : POLICY_OPTIONS }]}
                      />
                    </div>
                  }
                >
                  <p className="truncate font-mono text-2 text-ink">{t.name}</p>
                  {t.description && <p className="line-clamp-2 text-2 text-ink-3">{t.description}</p>}
                  <p className="font-mono text-1 text-ink-3">auto default · {GATE[t.gate]}</p>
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
        path={whereOf(c)}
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
  const [kind, setKind] = useState<ConnectionKind>("mcp");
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

  const added = async (c: ConnectionSummary) => {
    setAdding(false);
    await qc.invalidateQueries({ queryKey: ["connections"] });
    toast.add(
      c.status === "ready"
        ? { title: `${c.name} added`, description: `${c.tools.length} tools` }
        : c.status === "needs_auth"
          ? { title: `${c.name} added`, description: "Authorize it to list its tools." }
          : { title: `${c.name} added with an error`, description: c.error ?? "", type: "error" },
    );
  };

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
      <p className="mb-2 text-2 text-ink-3">MCP servers, mail and calendars whose tools tasks can use.</p>
      {connections.error && (
        <p role="alert" className="text-2 text-fail">
          {connections.error.message}
        </p>
      )}
      {connections.data?.length === 0 && <Empty title="No connections" detail="Add an MCP server such as Notion, a mail account or a calendar." />}
      {connections.data?.map((c) => (
        <ConnectionCard key={c.id} c={c} />
      ))}
      <Dialog open={adding} onOpenChange={setAdding} title="Add a connection">
        <div className="mb-4">
          <Tabs
            value={kind}
            onChange={setKind}
            options={[
              { value: "mcp", label: "MCP server" },
              { value: "mail", label: "Mail" },
              { value: "calendar", label: "Calendar" },
            ]}
          />
        </div>
        {kind === "mcp" ? <McpForm onDone={added} /> : kind === "mail" ? <MailForm onDone={added} /> : <CalendarForm onDone={added} />}
      </Dialog>
      <SearchKey />
    </>
  );
}
