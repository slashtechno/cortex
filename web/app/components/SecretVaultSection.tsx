import { useState } from "react";
import { Table, THead, TBody, TR, TH, TD } from "./ui/table.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { SecretUsageList } from "./SecretUsageList.tsx";

// vault.tsx uses this twice (Vault keys, Exec env vars) — same key list +
// add form shape, differing only in copy and which endpoint the parent
// wires up via onSave/onDelete.
export function SecretVaultSection({
  title,
  keys,
  keyPlaceholder,
  confirmMessage,
  onSave,
  onDelete,
  showUsage,
}: {
  title: string;
  keys: string[];
  keyPlaceholder: string;
  confirmMessage: (key: string) => string;
  onSave: (key: string, value: string) => Promise<void>;
  onDelete: (key: string) => Promise<void>;
  // secret.used audit events only exist for vault secrets read via getSecret()/getOptionalSecret()
  // — exec env vars have no such audit trail, so the exec-env section omits this.
  showUsage?: boolean;
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  async function save() {
    if (!key.trim() || !value.trim()) return;
    await onSave(key, value);
    setKey("");
    setValue("");
  }

  return (
    <section className="mb-6">
      <h2 className="mb-1 text-sm font-semibold">{title}</h2>
      {keys.length === 0 ? (
        <EmptyState message="No keys stored yet." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Key</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {keys.map((k) => (
              <TR key={k}>
                <TD>
                  <code className="text-xs">{k}</code>
                  {showUsage && <SecretUsageList secretKey={k} />}
                </TD>
                <TD>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10"
                    onClick={() => setPendingDelete(k)}
                  >
                    Delete
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <div className="mt-3 grid max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
        <Input placeholder={keyPlaceholder} value={key} onChange={(e) => setKey(e.target.value)} />
        <Input placeholder="Value" type="password" value={value} onChange={(e) => setValue(e.target.value)} />
        <Button onClick={save} className="self-start">
          Save
        </Button>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete secret"
        description={pendingDelete ? confirmMessage(pendingDelete) : ""}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!pendingDelete) return;
          await onDelete(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  );
}
