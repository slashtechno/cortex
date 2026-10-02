import { useEffect, useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { useVaultKeys } from "../lib/useVaultKeys.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { SecretVaultSection } from "../components/SecretVaultSection.tsx";
import { Separator } from "../components/ui/separator.tsx";

// Surfaces a failed write to SecretVaultSection, which keeps the typed value and shows the message.
async function assertOk(res: Response, fallback: string) {
  if (!res.ok) throw new Error(await extractError(res, fallback));
}

export default function Vault() {
  const vault = useVaultKeys();
  const [execKeys, setExecKeys] = useState<string[]>([]);

  async function refreshExec() {
    const res = await api["exec-env"].$get();
    if (res.ok) setExecKeys((await res.json()).keys);
  }

  useEffect(() => {
    refreshExec();
  }, []);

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

      <SecretVaultSection
        title="Stored keys"
        keys={vault.keys}
        keyPlaceholder="Key (e.g. NOTION_TOKEN)"
        confirmMessage={(k) => `Delete secret "${k}"? Any provider or skill relying on it will stop working.`}
        showUsage
        onSave={async (key, value) => {
          await assertOk(await api.vault.$post({ json: { key, value } }), "failed to save secret");
          await vault.refresh();
        }}
        onDelete={async (k) => {
          await assertOk(await api.vault[":key"].$delete({ param: { key: k } }), "failed to delete secret");
          await vault.refresh();
        }}
      />

      <Separator className="my-8" />

      <PageTitle>Exec env vars</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        Unlike Vault above, these are readable by the agent's shell commands, and recorded in the
        session log if a command prints them. Use only for low-value credentials.
      </p>

      <SecretVaultSection
        title="Stored keys"
        keys={execKeys}
        keyPlaceholder="Key (e.g. GITHUB_TOKEN)"
        confirmMessage={(k) => `Delete exec env var "${k}"?`}
        onSave={async (key, value) => {
          await assertOk(await api["exec-env"].$post({ json: { key, value } }), "failed to save env var");
          await refreshExec();
        }}
        onDelete={async (k) => {
          await assertOk(await api["exec-env"][":key"].$delete({ param: { key: k } }), "failed to delete env var");
          await refreshExec();
        }}
      />
    </PageShell>
  );
}
