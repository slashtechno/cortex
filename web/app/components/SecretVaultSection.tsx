import { useState } from "react";
import { errorMessage } from "../lib/api.ts";
import { Table, THead, TBody, TR, TH, TD } from "./ui/table.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { FormSection } from "./FormSection.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { SecretUsageList } from "./SecretUsageList.tsx";

// A stored-keys table plus an add form; the Vault page uses it for both vault keys and exec env vars.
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
  // Exec env vars have no usage audit trail, so that section omits this.
  showUsage?: boolean;
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function save() {
    if (!key.trim() || !value.trim()) return;
    setError("");
    try {
      await onSave(key, value);
      setKey("");
      setValue("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setError("");
    try {
      await onDelete(pendingDelete);
    } catch (err) {
      setError(errorMessage(err));
    }
    setPendingDelete(null);
  }

  return (
    <FormSection title={title} error={error} className="mb-6">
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
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </FormSection>
  );
}
