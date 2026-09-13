import { Fragment, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { SecretField } from "../components/SecretField.tsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ToolNameCode, ToolDescriptionText } from "../components/ToolDisplay.tsx";

interface McpServerEntry {
  id: string;
  url: string;
  description?: string;
  secrets?: string[];
  secretHeaders?: Record<string, string>;
  // "headers" (default), "oauth" (OAuthSection), or "github-device"
  // (DeviceFlowSection, GitHub only) — see those components below. Persisted
  // per server, not a one-off toggle in this component's state, since it
  // changes what mcp/registry.ts's loadServerTools sends on connect.
  authMode?: "headers" | "oauth" | "github-device";
  enabled: boolean;
  defaultSafe: boolean;
  // Ships with Cortex (github, exa) — disable-able but the "remove" button is hidden.
  builtin: boolean;
  // Exposes this server's tools to the model as `${id}_${toolName}` instead of its own bare
  // tool names — guards against two servers exposing the same tool name and one silently
  // shadowing the other. On by default for github, off for everything else.
  prefixToolNames: boolean;
}

// trust: null explicitly means "no override — falls back to this server's defaultSafe", distinct
// from the tool having never been fetched yet (that's the array simply not existing in state).
interface McpToolRow {
  name: string;
  description: string;
  enabled: boolean;
  trust: "sandboxed" | "egress" | null;
}

const DEFAULT_HEADER = "Authorization";

// Core ships only the MCP client primitive (app/src/mcp/client.ts) —
// this page is the config surface that points it at a server. A server's
// auth is a list of (header name, vault secret) rows — one row per header
// it needs. Secret VALUES are set inline via SecretField, but still live
// only in Vault's encrypted store; this page just writes to it under the
// declared name.
export default function Mcp() {
  const [servers, setServers] = useState<McpServerEntry[] | null>(null);
  const [vaultKeys, setVaultKeys] = useState<string[]>([]);
  const [oauthStatus, setOauthStatus] = useState<Record<string, boolean>>({});
  const [id, setId] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [defaultSafe, setDefaultSafe] = useState(false);
  const [error, setError] = useState("");
  const [testResults, setTestResults] = useState<Record<string, string>>({});
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [expandedTools, setExpandedTools] = useState<Set<string>>(new Set());
  const [toolLists, setToolLists] = useState<Record<string, McpToolRow[] | "loading" | { error: string }>>({});

  async function refresh() {
    const res = await api.mcp.servers.$get();
    const list: McpServerEntry[] = (await res.json()).servers;
    setServers(list);
    await refreshOauthStatus(list);
    // Fetches every enabled server's live tool list up front so "manage (enabled/total)" is visible without
    // making the user expand a panel first — same eager pattern as refreshOauthStatus above.
    await Promise.all(list.filter((s) => s.enabled).map((s) => loadTools(s.id)));
  }

  async function refreshOauthStatus(list: McpServerEntry[]) {
    const oauthServers = list.filter((s) => s.authMode === "oauth" || s.authMode === "github-device");
    const entries = await Promise.all(
      oauthServers.map(async (s) => {
        const res = await api.mcp.servers[":id"].oauth.status.$get({ param: { id: s.id } });
        const body = (await res.json()) as { connected: boolean };
        return [s.id, res.ok ? body.connected : false] as const;
      })
    );
    setOauthStatus(Object.fromEntries(entries));
  }

  async function refreshVaultKeys() {
    const res = await api.vault.$get();
    setVaultKeys((await res.json()).keys);
  }

  useEffect(() => {
    refresh();
    refreshVaultKeys();
  }, []);

  // The remote authorization server redirects back here (via app's own
  // /api/mcp/oauth/callback/:id) with ?oauth=connected|error&server=...
  // after the user approves/denies — see routes/mcp.ts. Surface it once,
  // then strip the params so a page refresh doesn't re-show a stale result.
  const oauthCallbackResult = searchParams.get("oauth");
  const oauthCallbackServer = searchParams.get("server");
  const oauthCallbackMessage = searchParams.get("message");
  useEffect(() => {
    if (!oauthCallbackResult) return;
    refresh();
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("oauth");
      next.delete("server");
      next.delete("message");
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [oauthCallbackResult]);

  async function save() {
    if (!id.trim() || !url.trim()) return;
    setError("");
    const res = await api.mcp.servers[":id"].$put({
      param: { id: id.trim() },
      json: { url: url.trim(), description: description.trim() || undefined, defaultSafe },
    });
    if (res.ok) {
      setId("");
      setUrl("");
      setDescription("");
      setDefaultSafe(false);
      await refresh();
    } else {
      setError(await extractError(res, "failed to save server"));
    }
  }

  async function put(s: McpServerEntry, updates: Partial<McpServerEntry>) {
    await api.mcp.servers[":id"].$put({
      param: { id: s.id },
      json: {
        url: s.url,
        description: s.description,
        secrets: s.secrets,
        secretHeaders: s.secretHeaders,
        authMode: s.authMode,
        defaultSafe: s.defaultSafe,
        enabled: s.enabled,
        prefixToolNames: s.prefixToolNames,
        ...updates,
      },
    });
    await refresh();
  }

  function toggleDefaultSafe(s: McpServerEntry) {
    return put(s, { defaultSafe: !s.defaultSafe });
  }

  function toggleEnabled(s: McpServerEntry) {
    return put(s, { enabled: !s.enabled });
  }

  function togglePrefixToolNames(s: McpServerEntry) {
    return put(s, { prefixToolNames: !s.prefixToolNames });
  }

  function setAuthMode(s: McpServerEntry, authMode: "headers" | "oauth") {
    return put(s, { authMode });
  }

  // One row = one header this server needs. Adding a second header for a
  // second secret is just adding another row.
  function addSecretRow(s: McpServerEntry, headerName: string, secretName: string) {
    if (!secretName.trim()) return;
    const name = secretName.trim();
    const header = headerName.trim() || DEFAULT_HEADER;
    const nextSecrets = Array.from(new Set([...(s.secrets ?? []), name]));
    const nextHeaders = { ...(s.secretHeaders ?? {}) };
    if (header === DEFAULT_HEADER) delete nextHeaders[name];
    else nextHeaders[name] = header;
    return put(s, { secrets: nextSecrets, secretHeaders: nextHeaders });
  }

  function updateSecretHeader(s: McpServerEntry, secretName: string, headerName: string) {
    const header = headerName.trim() || DEFAULT_HEADER;
    const nextHeaders = { ...(s.secretHeaders ?? {}) };
    if (header === DEFAULT_HEADER) delete nextHeaders[secretName];
    else nextHeaders[secretName] = header;
    return put(s, { secretHeaders: nextHeaders });
  }

  function removeSecretRow(s: McpServerEntry, secretName: string) {
    const nextSecrets = (s.secrets ?? []).filter((n) => n !== secretName);
    const nextHeaders = { ...(s.secretHeaders ?? {}) };
    delete nextHeaders[secretName];
    return put(s, { secrets: nextSecrets, secretHeaders: nextHeaders });
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    await api.mcp.servers[":id"].$delete({ param: { id: removeTarget } });
    setRemoveTarget(null);
    await refresh();
  }

  async function test(serverId: string) {
    setTestResults((r) => ({ ...r, [serverId]: "testing…" }));
    const res = await api.mcp.servers[":id"].test.$post({ param: { id: serverId } });
    const body = (await res.json()) as { ok: true; toolCount: number } | { ok: false; error: string } | { error: string };
    setTestResults((r) => ({
      ...r,
      [serverId]: res.ok && "ok" in body && body.ok ? `connected — ${body.toolCount} tool(s)` : ("error" in body ? body.error : "failed"),
    }));
  }

  // Fetches this server's tools fresh every time — the panel always reflects what the server
  // actually declares right now (the same connection this route makes also prunes any stored
  // override left over from a tool the server no longer declares, so re-fetching on every open
  // keeps that cleanup current too, not just the tool list).
  async function loadTools(serverId: string) {
    setToolLists((prev) => ({ ...prev, [serverId]: "loading" }));
    const res = await api.mcp.servers[":id"].tools.$get({ param: { id: serverId } });
    const body = (await res.json()) as { ok: true; tools: McpToolRow[] } | { ok: false; error: string };
    setToolLists((prev) => ({
      ...prev,
      [serverId]: res.ok && body.ok ? body.tools : { error: "error" in body ? body.error : "failed to connect" },
    }));
  }

  async function toggleToolsPanel(serverId: string) {
    const isOpen = expandedTools.has(serverId);
    setExpandedTools((prev) => {
      const next = new Set(prev);
      if (isOpen) next.delete(serverId);
      else next.add(serverId);
      return next;
    });
    if (!isOpen) await loadTools(serverId);
  }

  async function setToolOverride(
    serverId: string,
    toolName: string,
    patch: { enabled?: boolean; trust?: "sandboxed" | "egress" | null }
  ) {
    await api.mcp.servers[":id"].tools[":toolName"].$patch({ param: { id: serverId, toolName }, json: patch });
    await loadTools(serverId);
  }

  // Select all / deselect all — a single batch PATCH (one read-modify-write server-side), not one
  // request per tool. This used to fire N concurrent per-tool PATCHes, which is what actually
  // corrupted the live config file: many writers racing on the same tmp path during a "deselect
  // all" on a 43-tool server. config/load.ts now serializes all config writes regardless, but this
  // route is still the correct, non-wasteful shape for a batch change.
  async function setAllToolsEnabled(serverId: string, enabled: boolean) {
    const list = toolLists[serverId];
    if (!list || list === "loading" || "error" in list) return;
    await api.mcp.servers[":id"].tools.$patch({
      param: { id: serverId },
      json: { toolNames: list.map((t) => t.name), enabled },
    });
    await loadTools(serverId);
  }

  return (
    <PageShell wide>
      <PageTitle>MCP Servers</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        HTTP/remote only. Tools reload every run — a server added here reaches the agent on the next
        message, no restart. "Safe by default" runs every tool from that server without approval, so
        only check it for a server you trust completely.
      </p>

      {oauthCallbackResult && (
        <p className={`mb-4 text-sm ${oauthCallbackResult === "connected" ? "text-success" : "text-destructive"}`}>
          {oauthCallbackResult === "connected"
            ? `Connected "${oauthCallbackServer}" via OAuth.`
            : `OAuth connection to "${oauthCallbackServer}" failed${oauthCallbackMessage ? `: ${oauthCallbackMessage}` : "."}`}
        </p>
      )}

      {servers === null && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {servers && (
        <Table>
          <THead>
            <TR>
              <TH>ID</TH>
              <TH>URL</TH>
              <TH title="Manual: one row per header this server needs. OAuth: the MCP authorization spec's login flow.">Auth</TH>
              <TH>Status</TH>
              <TH>Default</TH>
              <TH>Test connection</TH>
              <TH>Tools</TH>
              <TH></TH>
            </TR>
          </THead>
          <TBody>
            {servers.length === 0 && (
              <TR>
                <TD colSpan={8} className="text-center text-muted-foreground">
                  No MCP servers configured.
                </TD>
              </TR>
            )}
            {servers.map((s) => (
              <Fragment key={s.id}>
              <TR>
                <TD>
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <code className="text-xs">{s.id}</code>
                      {s.builtin && (
                        <Badge variant="default" className="text-[10px]">
                          built-in
                        </Badge>
                      )}
                    </div>
                    <label
                      className="flex items-center gap-1.5 text-[11px] text-muted-foreground"
                      title={`Expose tools as "${s.id}_toolName" instead of the server's own names — avoids colliding with another server's tool of the same name.`}
                    >
                      <Checkbox checked={s.prefixToolNames} onCheckedChange={() => togglePrefixToolNames(s)} />
                      prefix tool names
                    </label>
                  </div>
                </TD>
                <TD className="max-w-xs truncate text-xs text-muted-foreground">{s.url}</TD>
                <TD>
                  <div className="flex flex-col gap-2">
                    {s.authMode === "github-device" ? (
                      <DeviceFlowSection
                        serverId={s.id}
                        connected={oauthStatus[s.id] ?? false}
                        onChanged={() => refreshOauthStatus(servers)}
                      />
                    ) : (
                      <>
                        <Select
                          value={s.authMode ?? "headers"}
                          onValueChange={(v) => setAuthMode(s, v as "headers" | "oauth")}
                        >
                          <SelectTrigger className="h-7 w-fit gap-1 border-0 px-1 text-[11px] text-muted-foreground shadow-none">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="headers">manual headers</SelectItem>
                            <SelectItem value="oauth">OAuth</SelectItem>
                          </SelectContent>
                        </Select>
                        {(s.authMode ?? "headers") === "oauth" ? (
                          <OAuthSection
                            serverId={s.id}
                            connected={oauthStatus[s.id] ?? false}
                            onChanged={() => refreshOauthStatus(servers)}
                          />
                        ) : (
                          <>
                            {(s.secrets ?? []).map((secretName) => (
                              <SecretRow
                                key={secretName}
                                headerName={s.secretHeaders?.[secretName] ?? DEFAULT_HEADER}
                                secretName={secretName}
                                valueSet={vaultKeys.includes(secretName)}
                                onValueSaved={refreshVaultKeys}
                                onHeaderChange={(h) => updateSecretHeader(s, secretName, h)}
                                onRemove={() => removeSecretRow(s, secretName)}
                              />
                            ))}
                            <AddSecretRow onAdd={(header, name) => addSecretRow(s, header, name)} />
                          </>
                        )}
                      </>
                    )}
                  </div>
                </TD>
                <TD>
                  <Badge variant={s.enabled ? "success" : "default"}>{s.enabled ? "enabled" : "disabled"}</Badge>
                </TD>
                <TD>
                  <div className="flex flex-col items-start gap-0.5">
                    <Badge
                      variant={s.defaultSafe ? "success" : "warning"}
                      title="Applies to any tool from this server left on &quot;Use server default&quot; in the panel below — an explicit per-tool override always wins over this."
                    >
                      {s.defaultSafe ? "safe" : "needs approval"}
                    </Badge>
                    <Button variant="link" size="auto" className="text-[11px]" onClick={() => toggleDefaultSafe(s)}>
                      {s.defaultSafe ? "require review" : "mark safe"}
                    </Button>
                  </div>
                </TD>
                <TD className="text-xs text-muted-foreground">
                  <Button variant="link" size="auto" onClick={() => test(s.id)}>
                    test
                  </Button>
                  {testResults[s.id] && <div className="mt-0.5">{testResults[s.id]}</div>}
                </TD>
                <TD className="text-xs">
                  <Button variant="link" size="auto" onClick={() => toggleToolsPanel(s.id)}>
                    <span className="inline-flex items-center gap-1">
                      {expandedTools.has(s.id) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                      {expandedTools.has(s.id) ? "hide" : "manage"}
                      {Array.isArray(toolLists[s.id]) &&
                        ` (${(toolLists[s.id] as McpToolRow[]).filter((t) => t.enabled).length}/${(toolLists[s.id] as McpToolRow[]).length})`}
                    </span>
                  </Button>
                </TD>
                <TD className="whitespace-nowrap text-right text-xs">
                  <Button variant="link" size="auto" className="mr-2" onClick={() => toggleEnabled(s)}>
                    {s.enabled ? "disable" : "enable"}
                  </Button>
                  {!s.builtin && (
                    <Button variant="link" size="auto" className="text-destructive" onClick={() => setRemoveTarget(s.id)}>
                      remove
                    </Button>
                  )}
                </TD>
              </TR>
              {expandedTools.has(s.id) && (
                <TR>
                  <TD colSpan={8} className="bg-muted/30">
                    <McpToolsPanel
                      state={toolLists[s.id]}
                      onToggleEnabled={(toolName, enabled) => setToolOverride(s.id, toolName, { enabled })}
                      onSetTrust={(toolName, trust) => setToolOverride(s.id, toolName, { trust })}
                      onSetAllEnabled={(enabled) => setAllToolsEnabled(s.id, enabled)}
                    />
                  </TD>
                </TR>
              )}
              </Fragment>
            ))}
          </TBody>
        </Table>
      )}

      <section className="mt-6">
        <h2 className="mb-1 text-sm font-semibold">Add server</h2>
        <div className="grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
          <Input placeholder="ID (e.g. exa_search)" value={id} onChange={(e) => setId(e.target.value)} />
          <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Input
            placeholder="Server URL (e.g. https://mcp.example.com/mcp)"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="sm:col-span-2"
          />
          <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
            <Checkbox checked={defaultSafe} onCheckedChange={(v) => setDefaultSafe(v === true)} />
            Tools are safe to run without asking
          </label>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <Button size="sm" onClick={save} className="self-start">
              Add server
            </Button>
            <p className="text-xs text-muted-foreground">Add auth headers (if the server needs a key) after creating it.</p>
          </div>
        </div>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </section>

      <Dialog open={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove MCP server</DialogTitle>
            <DialogDescription>
              Remove "{removeTarget}"? The agent loses access to its tools immediately.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmRemove}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

// Claude Desktop-style per-tool enable/disable + trust panel — expands inline below a server's
// row. Tools this server no longer declares are already pruned server-side by the time this list
// arrives (routes/mcp.ts's GET /mcp/servers/:id/tools prunes on every successful fetch), so
// there's never a stale row to reconcile here; a disabled tool still shows in this list (with its
// checkbox unchecked) precisely so it stays recoverable — it just never reaches
// tools.tsx's read-only "what's actually live" view once switched off.
function McpToolsPanel({
  state,
  onToggleEnabled,
  onSetTrust,
  onSetAllEnabled,
}: {
  state: McpToolRow[] | "loading" | { error: string } | undefined;
  onToggleEnabled: (toolName: string, enabled: boolean) => void;
  onSetTrust: (toolName: string, trust: "sandboxed" | "egress" | null) => void;
  onSetAllEnabled: (enabled: boolean) => void;
}) {
  if (!state || state === "loading") {
    return (
      <div className="flex flex-col gap-1.5 py-1">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-full" />
      </div>
    );
  }
  if ("error" in state) {
    return <p className="py-1 text-xs text-destructive">Couldn't connect: {state.error}</p>;
  }
  if (state.length === 0) {
    return <p className="py-1 text-xs text-muted-foreground">This server declares no tools.</p>;
  }

  return (
    <div className="flex flex-col gap-1 py-1">
      <div className="flex items-center gap-3 px-1.5 pb-1 text-[11px]">
        <Button variant="link" size="auto" className="text-[11px]" onClick={() => onSetAllEnabled(true)}>
          Select all
        </Button>
        <Button variant="link" size="auto" className="text-[11px]" onClick={() => onSetAllEnabled(false)}>
          Deselect all
        </Button>
      </div>
      {/* Capped and internally scrollable — a 43-tool server (Notion, easily) would otherwise
          stretch this panel to the height of the full list, dragging the whole page's scrollbar
          down with it instead of staying a fixed-height list scrollable on its own. */}
      <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
      {state.map((t) => (
        <div key={t.name} className="flex items-start gap-3 rounded-md px-1.5 py-1">
          <Checkbox
            checked={t.enabled}
            onCheckedChange={(v) => onToggleEnabled(t.name, v === true)}
            className="mt-0.5"
          />
          <div className="min-w-0 flex-1">
            <ToolNameCode name={t.name} />
            <ToolDescriptionText description={t.description} className="text-[11px]" />
          </div>
          <Select
            value={t.trust ?? "default"}
            onValueChange={(v) => onSetTrust(t.name, v === "default" ? null : (v as "sandboxed" | "egress"))}
          >
            <SelectTrigger className="h-7 w-44 shrink-0 text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Use server default</SelectItem>
              <SelectItem value="sandboxed">Auto-run, no review</SelectItem>
              <SelectItem value="egress">Review every call</SelectItem>
            </SelectContent>
          </Select>
        </div>
      ))}
      </div>
    </div>
  );
}

// "Connect via OAuth" plus its own connected/not-connected status — the
// OAuth counterpart to the manual header rows above, for a server that
// requires the MCP authorization spec's real login flow (OAuth 2.1 +
// PKCE) instead of a static Vault secret. See routes/mcp.ts's
// /mcp/servers/:id/oauth/* endpoints and mcp/oauth.ts.
function OAuthSection({ serverId, connected, onChanged }: { serverId: string; connected: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function connect() {
    setBusy(true);
    setError("");
    const res = await api.mcp.servers[":id"].oauth.start.$post({ param: { id: serverId } });
    const body = (await res.json()) as { authorizationUrl?: string } | { connected?: boolean } | { error?: string };
    setBusy(false);
    if ("authorizationUrl" in body && body.authorizationUrl) {
      // Real top-level navigation, not a fetch — the user has to
      // interactively consent on the remote server; that server then
      // redirects back to app's /mcp/oauth/callback/:id, which lands us
      // back on this page (see the oauth= query param handling above).
      window.location.href = body.authorizationUrl;
      return;
    }
    if ("connected" in body && body.connected) {
      onChanged();
      return;
    }
    setError("error" in body ? (body.error ?? "failed to start OAuth") : "failed to start OAuth");
  }

  async function disconnect() {
    setBusy(true);
    await api.mcp.servers[":id"].oauth.disconnect.$post({ param: { id: serverId } });
    setBusy(false);
    onChanged();
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border p-1.5">
      <Badge variant={connected ? "success" : "warning"} className="w-fit">
        {connected ? "connected" : "not connected"}
      </Badge>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button variant="link" size="auto" onClick={connect} disabled={busy}>
          {connected ? "reconnect" : "connect via OAuth"}
        </Button>
        {connected && (
          <Button variant="link" size="auto" className="text-destructive" onClick={disconnect} disabled={busy}>
            disconnect
          </Button>
        )}
      </div>
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}

// GitHub's device-flow counterpart to OAuthSection above — poll-based instead of a browser
// redirect (github.com doesn't support the MCP spec's dynamic client registration, so the
// authorization-code flow OAuthSection drives can't be used for it; see mcp/githubDeviceAuth.ts).
function DeviceFlowSection({ serverId, connected, onChanged }: { serverId: string; connected: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [device, setDevice] = useState<{ userCode: string; verificationUri: string; verificationUriComplete?: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => stopPolling(), []);

  function stopPolling() {
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
  }

  async function poll(intervalSeconds: number) {
    const res = await api.mcp.servers[":id"].oauth.device.poll.$post({ param: { id: serverId } });
    const body = (await res.json()) as
      | { status: "connected" }
      | { status: "pending"; intervalSeconds?: number }
      | { status: "error"; error: string };
    if (body.status === "connected") {
      stopPolling();
      setDevice(null);
      setBusy(false);
      onChanged();
      return;
    }
    if (body.status === "error") {
      stopPolling();
      setDevice(null);
      setBusy(false);
      setError(body.error ?? "device flow failed");
      return;
    }
    pollRef.current = setTimeout(() => poll(body.intervalSeconds ?? intervalSeconds), (body.intervalSeconds ?? intervalSeconds) * 1000);
  }

  async function connect() {
    setBusy(true);
    setError("");
    const res = await api.mcp.servers[":id"].oauth.device.start.$post({ param: { id: serverId } });
    const body = (await res.json()) as
      | { userCode: string; verificationUri: string; verificationUriComplete?: string; intervalSeconds: number }
      | { error: string };
    if (!res.ok || "error" in body) {
      setBusy(false);
      setError("error" in body ? body.error : "failed to start device flow");
      return;
    }
    setDevice({ userCode: body.userCode, verificationUri: body.verificationUri, verificationUriComplete: body.verificationUriComplete });
    pollRef.current = setTimeout(() => poll(body.intervalSeconds), body.intervalSeconds * 1000);
  }

  async function disconnect() {
    setBusy(true);
    await api.mcp.servers[":id"].oauth.disconnect.$post({ param: { id: serverId } });
    setBusy(false);
    onChanged();
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border p-1.5">
      <Badge variant={connected ? "success" : "warning"} className="w-fit">
        {connected ? "connected" : "not connected"}
      </Badge>
      {device && (
        <p className="text-xs">
          Enter code <code className="font-semibold">{device.userCode}</code> at{" "}
          <a
            className="underline"
            href={device.verificationUriComplete ?? device.verificationUri}
            target="_blank"
            rel="noreferrer"
          >
            {device.verificationUri}
          </a>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button variant="link" size="auto" onClick={connect} disabled={busy}>
          {connected ? "reconnect" : "connect via device code"}
        </Button>
        {connected && (
          <Button variant="link" size="auto" className="text-destructive" onClick={disconnect} disabled={busy}>
            disconnect
          </Button>
        )}
      </div>
      {error && <p className="text-destructive">{error}</p>}
    </div>
  );
}

// One row = one header this server sends, and the vault secret it reads
// its value from. Header name is directly editable; blur or Enter saves.
function SecretRow({
  headerName,
  secretName,
  valueSet,
  onValueSaved,
  onHeaderChange,
  onRemove,
}: {
  headerName: string;
  secretName: string;
  valueSet: boolean;
  onValueSaved: () => void;
  onHeaderChange: (headerName: string) => void;
  onRemove: () => void;
}) {
  const [draft, setDraft] = useState(headerName);

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border p-1.5">
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== headerName && onHeaderChange(draft)}
        onKeyDown={(e) => e.key === "Enter" && draft !== headerName && onHeaderChange(draft)}
        className="h-6 w-28 text-xs"
      />
      <span className="text-xs text-muted-foreground">from</span>
      <SecretField name={secretName} set={valueSet} onSaved={onValueSaved} />
      <Button variant="link" size="auto" className="text-destructive" onClick={onRemove}>
        remove
      </Button>
    </div>
  );
}

// Adds a new (header, secret) row — collapsed to a link until clicked.
function AddSecretRow({ onAdd }: { onAdd: (headerName: string, secretName: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [headerName, setHeaderName] = useState(DEFAULT_HEADER);
  const [secretName, setSecretName] = useState("");

  if (!adding) {
    return (
      <Button variant="link" size="auto" className="self-start text-muted-foreground" onClick={() => setAdding(true)}>
        + add header
      </Button>
    );
  }

  function submit() {
    if (!secretName.trim()) return;
    onAdd(headerName, secretName);
    setAdding(false);
    setHeaderName(DEFAULT_HEADER);
    setSecretName("");
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Input value={headerName} onChange={(e) => setHeaderName(e.target.value)} className="h-6 w-28 text-xs" />
      <span className="text-xs text-muted-foreground">from</span>
      <Input
        placeholder="vault secret name"
        value={secretName}
        onChange={(e) => setSecretName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && submit()}
        className="h-6 w-36 text-xs"
      />
      <Button size="sm" className="h-6 px-2 text-xs" onClick={submit} disabled={!secretName.trim()}>
        Add
      </Button>
      <Button variant="link" size="auto" className="text-muted-foreground" onClick={() => setAdding(false)}>
        cancel
      </Button>
    </div>
  );
}
