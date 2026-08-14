import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { SecretField } from "../components/SecretField.tsx";

interface McpServerEntry {
  id: string;
  url: string;
  description?: string;
  secrets?: string[];
  secretHeaders?: Record<string, string>;
  enabled: boolean;
  defaultSafe: boolean;
}

// Core ships only the MCP client primitive (app/src/mcp/client.ts) —
// this page is the config surface that points it at a server. Secret
// VALUES are set inline via SecretField, but still live only in Vault's
// encrypted store — this page just writes to it under the declared name.
export default function Mcp() {
  const [servers, setServers] = useState<McpServerEntry[] | null>(null);
  const [vaultKeys, setVaultKeys] = useState<string[]>([]);
  const [id, setId] = useState("");
  const [url, setUrl] = useState("");
  const [secrets, setSecrets] = useState("");
  const [description, setDescription] = useState("");
  const [defaultSafe, setDefaultSafe] = useState(false);
  const [error, setError] = useState("");
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  async function refresh() {
    const res = await api.mcp.servers.$get();
    setServers((await res.json()).servers);
  }

  async function refreshVaultKeys() {
    const res = await api.vault.$get();
    setVaultKeys((await res.json()).keys);
  }

  useEffect(() => {
    refresh();
    refreshVaultKeys();
  }, []);

  async function save() {
    if (!id.trim() || !url.trim()) return;
    setError("");
    const res = await api.mcp.servers[":id"].$put({
      param: { id: id.trim() },
      json: {
        url: url.trim(),
        description: description.trim() || undefined,
        secrets: secrets
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        defaultSafe,
      },
    });
    if (res.ok) {
      setId("");
      setUrl("");
      setSecrets("");
      setDescription("");
      setDefaultSafe(false);
      await refresh();
    } else {
      setError((await res.json()).error ?? "failed to save server");
    }
  }

  async function toggleEnabled(s: McpServerEntry) {
    await api.mcp.servers[":id"].$put({
      param: { id: s.id },
      json: {
        url: s.url,
        description: s.description,
        secrets: s.secrets,
        secretHeaders: s.secretHeaders,
        defaultSafe: s.defaultSafe,
        enabled: !s.enabled,
      },
    });
    await refresh();
  }

  // Header defaults to `Authorization: Bearer <value>` for every secret —
  // this only writes an override for the rare server that wants something
  // else (e.g. `x-api-key`). Passing "" removes the override.
  async function setSecretHeader(s: McpServerEntry, secretName: string, headerName: string) {
    const nextHeaders = { ...(s.secretHeaders ?? {}) };
    if (headerName.trim()) nextHeaders[secretName] = headerName.trim();
    else delete nextHeaders[secretName];
    await api.mcp.servers[":id"].$put({
      param: { id: s.id },
      json: {
        url: s.url,
        description: s.description,
        secrets: s.secrets,
        secretHeaders: nextHeaders,
        defaultSafe: s.defaultSafe,
        enabled: s.enabled,
      },
    });
    await refresh();
  }

  async function remove(serverId: string) {
    if (!confirm(`Remove MCP server "${serverId}"?`)) return;
    await api.mcp.servers[":id"].$delete({ param: { id: serverId } });
    await refresh();
  }

  async function test(serverId: string) {
    setTestResults((r) => ({ ...r, [serverId]: "testing…" }));
    const res = await api.mcp.servers[":id"].test.$post({ param: { id: serverId } });
    const body = await res.json();
    setTestResults((r) => ({
      ...r,
      [serverId]: res.ok && "ok" in body && body.ok ? `connected — ${body.toolCount} tool(s)` : ("error" in body ? body.error : "failed"),
    }));
  }

  return (
    <PageShell wide>
      <PageTitle>MCP Servers</PageTitle>
      <p className="mb-2 text-sm text-muted-foreground">
        Model Context Protocol servers, HTTP/remote only. Tools are loaded fresh every run — a server
        added here reaches the agent on the very next message, no restart. Safety is per-server here
        (no per-tool readOnlyHint plumbing yet): "safe by default" makes every tool from that server
        available without approval, so only check it for a server you trust completely.
      </p>
      <div className="mb-6 rounded-md border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
        <p>
          <strong className="text-foreground">Why secrets?</strong> Most remote MCP servers require a
          key to identify you, the same way an API would. Every secret you list is sent as{" "}
          <code className="text-xs">Authorization: Bearer &lt;value&gt;</code> on each request — the
          standard the MCP spec itself defines, and what most servers (Notion, etc.) expect. Set the
          value inline in the Secrets column below. A few servers (Exa, for one) want a different
          header instead, like <code className="text-xs">x-api-key</code> — click "customize" on that
          secret to override it.
        </p>
      </div>

      {servers === null && <p className="text-sm text-muted-foreground">Loading…</p>}

      {servers && (
        <Table className="table-fixed">
          <colgroup>
            <col className="w-28" />
            <col />
            <col className="w-56" />
            <col className="w-24" />
            <col className="w-28" />
            <col className="w-32" />
            <col className="w-24" />
          </colgroup>
          <THead>
            <TR>
              <TH>ID</TH>
              <TH>URL</TH>
              <TH title="Sent as Authorization: Bearer <value> on every request, unless customized">Secrets</TH>
              <TH>Status</TH>
              <TH>Default</TH>
              <TH>Test</TH>
              <TH></TH>
            </TR>
          </THead>
          <TBody>
            {servers.length === 0 && (
              <TR>
                <TD colSpan={7} className="text-center text-muted-foreground">
                  No MCP servers configured.
                </TD>
              </TR>
            )}
            {servers.map((s) => (
              <TR key={s.id}>
                <TD>
                  <code className="text-xs">{s.id}</code>
                </TD>
                <TD className="truncate text-xs text-muted-foreground">{s.url}</TD>
                <TD>
                  {!s.secrets || s.secrets.length === 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {s.secrets.map((secretName) => (
                        <div key={secretName} className="flex flex-col gap-0.5">
                          <SecretField name={secretName} set={vaultKeys.includes(secretName)} onSaved={refreshVaultKeys} />
                          <HeaderOverrideField
                            headerName={s.secretHeaders?.[secretName]}
                            onSave={(headerName) => setSecretHeader(s, secretName, headerName)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </TD>
                <TD>
                  <Badge variant={s.enabled ? "success" : "default"}>{s.enabled ? "enabled" : "disabled"}</Badge>
                </TD>
                <TD>
                  <Badge variant={s.defaultSafe ? "success" : "warning"}>{s.defaultSafe ? "safe" : "needs approval"}</Badge>
                </TD>
                <TD className="text-xs text-muted-foreground">
                  <button className="hover:underline" onClick={() => test(s.id)}>
                    test
                  </button>
                  {testResults[s.id] && <div className="mt-0.5">{testResults[s.id]}</div>}
                </TD>
                <TD className="whitespace-nowrap text-right text-xs">
                  <button className="mr-2 hover:underline" onClick={() => toggleEnabled(s)}>
                    {s.enabled ? "disable" : "enable"}
                  </button>
                  <button className="text-destructive hover:underline" onClick={() => remove(s.id)}>
                    remove
                  </button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <section className="mt-6">
        <h2 className="mb-1 text-sm font-semibold">Add server</h2>
        <div className="flex max-w-md flex-col gap-2">
          <Input placeholder="ID (e.g. exa_search)" value={id} onChange={(e) => setId(e.target.value)} />
          <Input placeholder="Server URL (e.g. https://mcp.example.com/mcp)" value={url} onChange={(e) => setUrl(e.target.value)} />
          <div>
            <Input
              placeholder="Vault secret names, comma-separated (optional)"
              value={secrets}
              onChange={(e) => setSecrets(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Only if this server needs a key — sent as{" "}
              <code className="text-xs">Authorization: Bearer &lt;value&gt;</code> by default. Set the
              value (and a custom header, if the server wants one instead of Bearer) inline in the
              table above once the server is added.
            </p>
          </div>
          <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={defaultSafe} onChange={(e) => setDefaultSafe(e.target.checked)} />
            Tools are safe to run without asking
          </label>
          <Button size="sm" onClick={save} className="self-start">
            Add server
          </Button>
        </div>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </section>
    </PageShell>
  );
}

// Shows where a secret's value goes — "Authorization: Bearer" by default,
// or the custom header name once overridden — with an inline editor for
// the rare non-Bearer case (see registry.ts's resolveHeaders).
function HeaderOverrideField({ headerName, onSave }: { headerName?: string; onSave: (headerName: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(headerName ?? "");

  if (editing) {
    return (
      <span className="inline-flex items-center gap-1">
        <Input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (onSave(draft), setEditing(false))}
          placeholder="e.g. x-api-key"
          className="h-6 w-32 text-xs"
        />
        <button
          className="text-xs text-muted-foreground hover:underline"
          onClick={() => {
            onSave(draft);
            setEditing(false);
          }}
        >
          save
        </button>
        <button className="text-xs text-muted-foreground hover:underline" onClick={() => setEditing(false)}>
          cancel
        </button>
      </span>
    );
  }

  return (
    <span className="text-xs text-muted-foreground">
      → {headerName ? <code className="text-xs">{headerName}</code> : "Authorization: Bearer"}{" "}
      <button
        className="hover:underline"
        onClick={() => {
          setDraft(headerName ?? "");
          setEditing(true);
        }}
      >
        customize
      </button>
    </span>
  );
}
