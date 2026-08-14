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
  const [id, setId] = useState("");
  const [url, setUrl] = useState("");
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
      json: { url: url.trim(), description: description.trim() || undefined, defaultSafe },
    });
    if (res.ok) {
      setId("");
      setUrl("");
      setDescription("");
      setDefaultSafe(false);
      await refresh();
    } else {
      setError((await res.json()).error ?? "failed to save server");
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
        defaultSafe: s.defaultSafe,
        enabled: s.enabled,
        ...updates,
      },
    });
    await refresh();
  }

  function toggleEnabled(s: McpServerEntry) {
    return put(s, { enabled: !s.enabled });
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
      <p className="mb-6 text-sm text-muted-foreground">
        HTTP/remote only. Tools reload every run — a server added here reaches the agent on the next
        message, no restart. "Safe by default" runs every tool from that server without approval, so
        only check it for a server you trust completely.
      </p>

      {servers === null && <p className="text-sm text-muted-foreground">Loading…</p>}

      {servers && (
        <Table className="table-fixed">
          <colgroup>
            <col className="w-36" />
            <col />
            <col className="w-64" />
            <col className="w-24" />
            <col className="w-28" />
            <col className="w-32" />
            <col className="w-24" />
          </colgroup>
          <THead>
            <TR>
              <TH>ID</TH>
              <TH>URL</TH>
              <TH title="One row per header this server needs on every request">Auth headers</TH>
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
                  <div className="flex flex-col gap-2">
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
                  </div>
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
          <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={defaultSafe} onChange={(e) => setDefaultSafe(e.target.checked)} />
            Tools are safe to run without asking
          </label>
          <Button size="sm" onClick={save} className="self-start">
            Add server
          </Button>
          <p className="text-xs text-muted-foreground">Add auth headers (if the server needs a key) after creating it.</p>
        </div>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </section>
    </PageShell>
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
      <button className="text-xs text-destructive hover:underline" onClick={onRemove}>
        remove
      </button>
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
      <button className="self-start text-xs text-muted-foreground hover:underline" onClick={() => setAdding(true)}>
        + add header
      </button>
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
      <button className="text-xs text-muted-foreground hover:underline" onClick={() => setAdding(false)}>
        cancel
      </button>
    </div>
  );
}
