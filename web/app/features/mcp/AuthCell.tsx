import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { OAuthSection, DeviceFlowSection } from "./OAuthCards.tsx";
import { AddSecretRow, SecretRow } from "./SecretRows.tsx";
import { DEFAULT_HEADER } from "./secretHeaders.ts";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

// Header rows, OAuth, or GitHub's device flow, depending on the server's auth mode.
export function AuthCell({ server: s, ctx }: { server: McpServerEntry; ctx: McpServerCtx }) {
  const connected = ctx.oauthStatus[s.id] ?? false;

  if (s.authMode === "github-device") {
    return <DeviceFlowSection serverId={s.id} connected={connected} onChanged={ctx.onAuthChanged} />;
  }

  const mode = s.authMode ?? "headers";
  return (
    <div className="flex flex-col gap-2">
      <Select value={mode} onValueChange={(v) => ctx.actions.setAuthMode(s, v as "headers" | "oauth")}>
        <SelectTrigger className="h-8 w-fit gap-1 border-0 px-1 text-xs text-muted-foreground shadow-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="headers">manual headers</SelectItem>
          <SelectItem value="oauth">OAuth</SelectItem>
        </SelectContent>
      </Select>
      {mode === "oauth" ? (
        <OAuthSection serverId={s.id} connected={connected} onChanged={ctx.onAuthChanged} />
      ) : (
        <>
          {(s.secrets ?? []).map((secretName) => (
            <SecretRow
              key={secretName}
              headerName={s.secretHeaders?.[secretName] ?? DEFAULT_HEADER}
              secretName={secretName}
              valueSet={ctx.vaultKeys.includes(secretName)}
              onValueSaved={ctx.onVaultKeySaved}
              onHeaderChange={(h) => ctx.actions.renameSecretHeader(s, secretName, h)}
              onRemove={() => ctx.actions.removeSecretRow(s, secretName)}
            />
          ))}
          <AddSecretRow onAdd={(header, name) => ctx.actions.addSecretRow(s, header, name)} />
        </>
      )}
    </div>
  );
}
