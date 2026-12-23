// Settings, Connections: MCP servers, mail accounts and calendar links, their tools with a per-tool setting, the user's own browser with its sites, and which projects offer them.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Globe, Mail, Pencil, Plug, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { browserStatus } from "../../lib/browserStatus.ts";
import { count, errorText } from "../../lib/format.ts";
import type { ConnectionKind, ConnectionSummary, ConnectionToolSummary, RuleVerdict } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { useProjects, projectLabel } from "../../lib/ownership.ts";
import { MAIL_PRESETS, mailAccount } from "../../lib/mail.ts";
import { Button, Dialog, Field, FormActions, IconButton, Row, Select, Switch, TextInput, FormError } from "../../components/Form.tsx";
import { Empty, Loading, SectionTitle, Tabs } from "../../components/Page.tsx";
import { WebSearch } from "../../components/WebSearch.tsx";
import { AddressPicker } from "../../components/connections/AddressPicker.tsx";
import { BrowserDetails } from "../../components/connections/BrowserDetails.tsx";
import { BrowserForm } from "../../components/connections/BrowserForm.tsx";
import { CalendarForm } from "../../components/connections/CalendarForm.tsx";
import { DeviceCode } from "../../components/connections/DeviceCode.tsx";
import { LocalSwitch, hostOf } from "../../components/connections/LocalSwitch.tsx";
import { MailForm } from "../../components/connections/MailForm.tsx";
import { MailboxPicker } from "../../components/connections/MailboxPicker.tsx";
import { McpForm } from "../../components/connections/McpForm.tsx";
import { SignIn } from "../../components/connections/SignIn.tsx";
import { NameDialog } from "../../components/NameDialog.tsx";
import { Confirm } from "../../components/Confirm.tsx";
import { Chevron, Disclosure } from "../../components/Fold.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { Clamp } from "../../components/Clamp.tsx";

const STATUS: Record<ConnectionSummary["status"], { word: string; className: string }> = {
  new: { word: "Not listed yet", className: "text-ink-3" },
  ready: { word: "Ready", className: "text-ok" },
  needs_auth: { word: "Not connected", className: "text-signal-ink" },
  error: { word: "Error", className: "text-fail" },
};
const GATE: Record<ConnectionToolSummary["gate"], string> = { run: "runs", ask: "asks (not marked safe)", review: "reviewer decides", always: "always asks" };

const POLICY_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "allow", label: "Allow" },
  { value: "ask", label: "Ask" },
  { value: "deny", label: "Deny", detail: "Also in Strict" },
];

const ICON: Record<ConnectionKind, typeof Plug> = { mcp: Plug, mail: Mail, calendar: CalendarDays, browser: Globe };
/** What a row shows under its name: the account for mail, the host for a calendar, the URL for an MCP server. */
const whereOf = (c: ConnectionSummary) => (c.kind === "mail" ? `${mailAccount(c.url).user} · ${mailAccount(c.url).host}` : c.kind === "calendar" ? `${hostOf(c.url)} · read-only` : c.url);

/** The folders and addresses a mail connection may use; the folders are read from the account when the row opens. */
function Mailboxes({ c, onSaved }: { c: ConnectionSummary; onSaved: (next: ConnectionSummary) => void }) {
  const folders = useQuery({ queryKey: ["mailboxes", c.id], queryFn: () => api.connectionMailboxes(c.id), retry: false, staleTime: 60_000 });
  const saved = c.mailboxes ?? [];
  const [chosen, setChosen] = useState(saved);
  const savedAddresses = c.addresses ?? [];
  const [addresses, setAddresses] = useState(savedAddresses);
  const save = useMutation({ mutationFn: () => api.setConnectionMailboxes(c.id, chosen, addresses), onSuccess: onSaved });
  const busy = save.isPending;
  const preset = MAIL_PRESETS.find((p) => p.host === mailAccount(c.url).host) ?? MAIL_PRESETS.at(-1)!;
  const same = (a: string[], b: string[]) => [...a].sort().join("\n") === [...b].sort().join("\n");
  const changed = !same(chosen, saved) || !same(addresses, savedAddresses);
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (changed) save.mutate();
      }}
    >
      <MailboxPicker all={folders.data?.mailboxes ?? []} value={chosen} onChange={setChosen} hint={preset.folders} disabled={busy} />
      <AddressPicker value={addresses} onChange={setAddresses} disabled={busy} />
      <FormError error={save.error ?? folders.error} />
      {changed && <FormActions submit="Save access" busy="Saving" pending={busy} />}
    </form>
  );
}

/** A row's state in a word: whether a browser is there, else whether the tools could be listed. */
function statusOf(c: ConnectionSummary): { word: string; className: string } {
  if (c.link) return browserStatus(c.link);
  return c.status === "ready" ? { ...STATUS.ready, word: `${STATUS.ready.word} · ${count(c.tools.length, "tool")}` } : STATUS[c.status];
}

/** `connect`: lists an MCP server's tools, going to its sign-in when it wants one; the row says how that went. */
function ConnectionCard({ c, onReconnect, connect }: { c: ConnectionSummary; onReconnect: () => void; connect: (c: ConnectionSummary) => Promise<void> }) {
  const qc = useQueryClient();
  const projects = useProjects();
  const [open, setOpen] = useState(c.status !== "ready");
  const action = useMutation({ mutationFn: ({ fn }: { what: string; fn: () => Promise<void> }) => fn() });
  const busy = action.isPending ? action.variables.what : null;
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [token, setToken] = useState("");
  const put = (next: ConnectionSummary) => void qc.setQueryData<ConnectionSummary[]>(["connections"], (all) => all?.map((x) => (x.id === next.id ? next : x)));
  const run = (what: string, fn: () => Promise<void>) => action.mutate({ what, fn });
  const status = statusOf(c);
  const browser = c.kind === "browser";
  const Icon = ICON[c.kind];
  return (
    <section className="border-b border-rule py-3" aria-label={c.name}>
      <Row
        className="border-b-0 py-0"
        aside={
          <>
            <span className={cn("text-2", status.className)}>{status.word}</span>
            {c.kind === "mcp" && c.status !== "ready" && (
              <Button size="sm" variant={c.device?.waiting ? "quiet" : "primary"} disabled={!!busy} onClick={() => run("connect", () => connect(c))}>
                {busy === "connect" ? "Connecting" : c.device ? "Start again" : "Connect"}
              </Button>
            )}
            {c.signedIn && c.status !== "needs_auth" && (
              <Button size="sm" variant="quiet" disabled={!!busy} onClick={() => run("signout", async () => put(await api.signOutConnection(c.id)))}>
                {busy === "signout" ? "Signing out" : "Sign out"}
              </Button>
            )}
            {!browser && (c.kind !== "mcp" || c.status === "ready") && (
              <IconButton
                icon={RefreshCw}
                label={`Refresh ${c.name}`}
                disabled={!!busy}
                className={cn(busy === "refresh" && "motion-safe:[&>svg]:animate-spin")}
                onClick={() => run("refresh", async () => put(await api.refreshConnection(c.id)))}
              />
            )}
            <IconButton icon={Pencil} label={`Rename ${c.name}`} disabled={!!busy} onClick={() => setRenaming(true)} />
            <IconButton icon={Trash2} label={`Remove ${c.name}`} className="text-fail" onClick={() => setRemoving(true)} />
          </>
        }
      >
        <button type="button" aria-expanded={open} aria-controls={`conn-${c.id}`} onClick={() => setOpen(!open)} className="press -mx-1 flex w-full items-start gap-1.5 rounded-1 px-1 text-left">
          <Chevron open={open} className="mt-0.5 text-ink-3" />
          <Icon size={16} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
          <span className="min-w-0">
            <span className="block font-mono text-2 text-ink">{c.name}</span>
            <span className="block font-mono text-1 break-all text-ink-3">{whereOf(c)}</span>
          </span>
        </button>
      </Row>
      {c.error && c.status === "needs_auth" && <p className="mt-1 text-2 wrap-anywhere text-ink-2">{c.error}</p>}
      <FormError error={action.error ?? (c.error && c.status !== "needs_auth" ? `Its tools could not be listed. ${c.error}` : null)} className="mt-1" />
      {c.device && <DeviceCode device={c.device} />}
      <Disclosure open={open} id={`conn-${c.id}`}>
        <div className="grid gap-4 pt-3">
          {c.link && <BrowserDetails link={c.link} onReconnect={onReconnect} />}
          {c.kind === "mail" && open && <Mailboxes c={c} onSaved={put} />}
          {c.kind === "mcp" && <SignIn c={c} connect={connect} />}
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
          {!browser && (
            <LocalSwitch name={c.name} host={hostOf(c.url)} checked={!!c.allowHost} disabled={!!busy} onChange={(on) => run("local", async () => put(await api.setConnectionLocal(c.id, on)))} />
          )}
          <div>
            <p className="text-2 text-ink-3">Offered in</p>
            <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">
              {projects.data?.map((p) => (
                // biome-ignore lint/a11y/noLabelWithoutControl: Switch renders its control inside the label
                <label key={p.id} className="flex items-center gap-2 text-2 text-ink-2">
                  <Switch
                    label={`Offer ${c.name} in ${projectLabel(p)}`}
                    checked={c.projectIds.includes(p.id)}
                    disabled={!!busy}
                    onChange={(on) => run("projects", async () => put(await api.setConnectionProjects(c.id, on ? [...c.projectIds, p.id] : c.projectIds.filter((x) => x !== p.id))))}
                  />
                  {projectLabel(p)}
                </label>
              ))}
            </div>
          </div>
          {c.tools.length > 0 && (
            <div>
              <p className="text-2 text-ink-3">Tools</p>
              {c.tools.map((t) => (
                <Row
                  key={t.name}
                  className="last:border-b-0"
                  aside={
                    <div className="w-32">
                      <Select
                        label={`Setting for ${t.name}`}
                        value={t.policy ?? "default"}
                        disabled={!!busy}
                        onChange={(v) => run(`tool:${t.name}`, async () => put(await api.setToolPolicy(c.id, t.name, v === "default" ? null : (v as RuleVerdict))))}
                        options={t.gate === "always" ? POLICY_OPTIONS.filter((p) => p.value !== "allow") : POLICY_OPTIONS}
                      />
                    </div>
                  }
                >
                  <p className="truncate font-mono text-2 text-ink">{t.name}</p>
                  {t.description && (
                    <Clamp lines={2} className="text-2 text-ink-3">
                      {t.description}
                    </Clamp>
                  )}
                  <p className="text-1 text-ink-3">Auto default · {GATE[t.gate]}</p>
                </Row>
              ))}
            </div>
          )}
        </div>
      </Disclosure>
      {renaming && (
        <NameDialog
          onOpenChange={setRenaming}
          title="Rename connection"
          label="Name"
          initial={c.name}
          action="Rename"
          maxLength={24}
          onSave={async (name) => put(await api.renameConnection(c.id, name))}
        />
      )}
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Remove connection"
        path={`${c.name} · ${whereOf(c)}`}
        detail={browser ? "Tasks can no longer use this browser, and its allowed sites are forgotten." : "Its tools leave every task, and its sign-in and permission rules are deleted."}
        action="Remove"
        onConfirm={async () => {
          await api.deleteConnection(c.id);
          await Promise.all(["connections", "rules"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
        }}
      />
    </section>
  );
}

const KINDS: { value: ConnectionKind; label: string }[] = [
  { value: "mcp", label: "MCP server" },
  { value: "mail", label: "Mail" },
  { value: "calendar", label: "Calendar" },
  { value: "browser", label: "Your browser" },
];

export function Connections() {
  const qc = useQueryClient();
  const toast = useToast();
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const [params, setParams] = useSearchParams();
  // In the address, where the extension sees that a browser is being connected; `again`: the row to connect it to.
  const add = params.get("add");
  const adding = KINDS.find((k) => k.value === add)?.value;
  const again = connections.data?.find((c) => c.id === params.get("again") && c.link);
  const setAdding = (kind: ConnectionKind | null, id?: string) => setParams(kind ? { add: kind, ...(id ? { again: id } : {}) } : {}, { replace: true });
  // The form stays as it was while the dialog closes.
  const [shown, setShown] = useState<{ kind: ConnectionKind; again: ConnectionSummary | undefined }>({ kind: "mcp", again: undefined });
  if (adding && (shown.kind !== adding || shown.again?.id !== again?.id)) setShown({ kind: adding, again });

  // The OAuth callback lands here with the outcome in the query.
  useEffect(() => {
    const id = params.get("connection");
    if (!id) return;
    const error = params.get("error");
    toast.add(error ? { title: "Sign-in failed", description: error, type: "error" } : { title: "Signed in" });
    setParams({}, { replace: true });
    void qc.invalidateQueries({ queryKey: ["connections"] });
  }, [params, setParams, toast, qc]);

  const connect = async (c: ConnectionSummary) => {
    try {
      const next = await api.refreshConnection(c.id);
      if (next.status !== "needs_auth") return;
      const r = await api.authorizeConnection(c.id);
      if ("url" in r) window.location.assign(r.url);
    } finally {
      await qc.invalidateQueries({ queryKey: ["connections"] });
    }
  };

  const added = async (c: ConnectionSummary) => {
    setAdding(null);
    await qc.invalidateQueries({ queryKey: ["connections"] });
    // The row says how it went.
    if (c.kind === "mcp" && c.status === "needs_auth") return connect(c).catch((e) => void toast.add({ title: `Could not connect ${c.name}`, description: errorText(e), type: "error" }));
    toast.add(
      c.kind === "browser"
        ? { title: `${c.name} connected`, description: "Choose it in a task's message box." }
        : c.status === "ready"
          ? { title: `${c.name} added`, description: count(c.tools.length, "tool") }
          : { title: `${c.name} added with an error`, type: "error" },
    );
  };

  const AddForm = { mcp: McpForm, mail: MailForm, calendar: CalendarForm, browser: BrowserForm }[shown.kind];
  return (
    <>
      <SectionTitle
        aside={
          <Button size="sm" onClick={() => setAdding("mcp")}>
            <Plus size={14} strokeWidth={1.75} aria-hidden /> Add connection
          </Button>
        }
      >
        Connections
      </SectionTitle>
      <p className="mb-2 text-2 text-ink-3">MCP servers, mail, calendars and your own browser, for tasks to use.</p>
      <FormError error={connections.error} />
      {connections.isPending && <Loading />}
      {connections.data?.length === 0 && <Empty title="No connections" detail="Add an MCP server such as Notion, a mail account, a calendar or your browser." />}
      {connections.data?.map((c) => (
        <ConnectionCard key={c.id} c={c} onReconnect={() => setAdding("browser", c.id)} connect={connect} />
      ))}
      <Dialog open={!!adding} onOpenChange={(open) => !open && setAdding(null)} title={shown.again ? `Connect ${shown.again.name} again` : "Add a connection"}>
        {shown.again ? (
          <BrowserForm again={shown.again} onDone={added} onCancel={() => setAdding(null)} />
        ) : (
          <>
            <div className="mb-4">
              <Tabs value={shown.kind} onChange={(k) => setAdding(k)} options={KINDS} />
            </div>
            <AddForm onDone={added} onCancel={() => setAdding(null)} />
          </>
        )}
      </Dialog>
      <WebSearch />
    </>
  );
}
