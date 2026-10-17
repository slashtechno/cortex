import { api, extractError } from "../lib/api.ts";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { Callout } from "../components/Callout.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { SecretVaultSection } from "../components/SecretVaultSection.tsx";
import { useVaultInfo } from "../features/shared/useVaultInfo.ts";

// Surfaces a failed write to SecretVaultSection, which keeps the typed value and shows the message.
async function assertOk(res: Response, fallback: string) {
  if (!res.ok) throw new Error(await extractError(res, fallback));
}

export default function Vault() {
  const vault = useVaultInfo();

  return (
    <PageShell>
      <PageHeader
        title="Vault"
        description="Secrets the app holds, encrypted. Values are never shown here. A secret is app-only until you turn on Commands can use this; a command then gets it only by naming it."
      />
      {vault.error && <Callout tone="error">{vault.error}</Callout>}
      {vault.keys === null ? (
        <ListSkeleton rows={3} rowClassName="h-20" />
      ) : (
        <SecretVaultSection
          keys={vault.keys}
          onSave={async (key, value) => {
            await assertOk(await api.vault.$post({ json: { key, value } }), "failed to save secret");
            await vault.refresh();
          }}
          onDelete={async (key) => {
            await assertOk(await api.vault[":key"].$delete({ param: { key } }), "failed to delete secret");
            await vault.refresh();
          }}
          onShellChange={async (key, enabled) => {
            await assertOk(await api.vault[":key"].shell.$put({ param: { key }, json: { enabled } }), "failed to change the switch");
            await vault.refresh();
          }}
        />
      )}
      <p className="text-xs text-muted-foreground">
        Each model provider (see Settings) names the key it reads. The Ollama Cloud preset uses <code>LLM_API_KEY</code>.
      </p>
    </PageShell>
  );
}
