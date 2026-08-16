import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";

export default function Vault() {
  const [keys, setKeys] = useState<string[]>([]);
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");

  const [execKeys, setExecKeys] = useState<string[]>([]);
  const [execKey, setExecKey] = useState("");
  const [execValue, setExecValue] = useState("");

  async function refresh() {
    const res = await api.vault.$get();
    setKeys((await res.json()).keys);
  }

  async function refreshExec() {
    const res = await api["exec-env"].$get();
    setExecKeys((await res.json()).keys);
  }

  useEffect(() => {
    refresh();
    refreshExec();
  }, []);

  async function save() {
    if (!key.trim() || !value.trim()) return;
    await api.vault.$post({ json: { key, value } });
    setKey("");
    setValue("");
    await refresh();
  }

  async function remove(k: string) {
    if (!confirm(`Delete secret "${k}"? Any provider or skill relying on it will stop working.`)) return;
    await api.vault[":key"].$delete({ param: { key: k } });
    await refresh();
  }

  async function saveExec() {
    if (!execKey.trim() || !execValue.trim()) return;
    await api["exec-env"].$post({ json: { key: execKey, value: execValue } });
    setExecKey("");
    setExecValue("");
    await refreshExec();
  }

  async function removeExec(k: string) {
    if (!confirm(`Delete exec env var "${k}"?`)) return;
    await api["exec-env"][":key"].$delete({ param: { key: k } });
    await refreshExec();
  }

  return (
    <PageShell>
      <PageTitle>Vault</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        Secret values are never shown here or sent to this page — only key names. Values are
        decrypted only inside the app process for skill/model use.
      </p>
      <p className="mb-6 text-sm text-muted-foreground">
        Each model provider (see Settings) names the exact key it reads from here — Ollama Cloud's
        default entry uses <code className="text-xs">LLM_API_KEY</code>. Check a provider's row in
        Settings for the name it expects before adding a key.
      </p>

      <section className="mb-6">
        <h2 className="mb-1 text-sm font-semibold">Stored keys</h2>
        <ul className="text-sm">
          {keys.map((k) => (
            <li key={k} className="flex items-center gap-2 py-0.5">
              <code className="text-xs">{k}</code>
              <button className="text-xs text-destructive hover:underline" onClick={() => remove(k)}>
                delete
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-1 text-sm font-semibold">Add / update a secret</h2>
        <div className="flex max-w-md flex-col gap-2">
          <Input placeholder="Key (e.g. NOTION_TOKEN)" value={key} onChange={(e) => setKey(e.target.value)} />
          <Input placeholder="Value" type="password" value={value} onChange={(e) => setValue(e.target.value)} />
          <Button onClick={save} className="self-start">
            Save
          </Button>
        </div>
      </section>

      <hr className="my-8 border-border" />

      <PageTitle>Exec env vars</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        Unlike Vault above, these are readable by the agent's shell commands, and recorded in the
        session log if a command prints them. Use only for low-value credentials.
      </p>

      <section className="mb-6">
        <h2 className="mb-1 text-sm font-semibold">Stored keys</h2>
        <ul className="text-sm">
          {execKeys.map((k) => (
            <li key={k} className="flex items-center gap-2 py-0.5">
              <code className="text-xs">{k}</code>
              <button className="text-xs text-destructive hover:underline" onClick={() => removeExec(k)}>
                delete
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-1 text-sm font-semibold">Add / update an exec env var</h2>
        <div className="flex max-w-md flex-col gap-2">
          <Input placeholder="Key (e.g. GITHUB_TOKEN)" value={execKey} onChange={(e) => setExecKey(e.target.value)} />
          <Input placeholder="Value" type="password" value={execValue} onChange={(e) => setExecValue(e.target.value)} />
          <Button onClick={saveExec} className="self-start">
            Save
          </Button>
        </div>
      </section>
    </PageShell>
  );
}
