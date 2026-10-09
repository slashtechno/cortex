import { useState } from "react";
import type { VaultKeyInfo } from "@cortex/shared";
import { errorMessage } from "../lib/api.ts";
import { formatDateTime } from "../lib/formatDate.ts";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Field } from "./Field.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Notice } from "./Notice.tsx";
import { SettingSwitch } from "./SettingSwitch.tsx";
import { SecretUsageList } from "./SecretUsageList.tsx";
import { Pill } from "./Pill.tsx";

/** Stored keys with the switch that lets commands ask for each by name, and a form to add one. */
export function SecretVaultSection({
  keys,
  onSave,
  onDelete,
  onShellChange,
}: {
  keys: VaultKeyInfo[];
  onSave: (key: string, value: string) => Promise<void>;
  onDelete: (key: string) => Promise<void>;
  onShellChange: (key: string, enabled: boolean) => Promise<void>;
}) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function save() {
    if (!key.trim() || !value.trim()) return;
    setError("");
    try {
      await onSave(key.trim(), value);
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
    <div className="grid gap-6">
      {keys.length === 0 ? (
        <EmptyState title="No secrets yet">Add a key below. Model keys and connection tokens live here too.</EmptyState>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {keys.map((k) => (
            <li key={k.name} className="grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-6">
              <div className="grid min-w-0 gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="text-sm font-medium break-all">{k.name}</code>
                  <Pill dot={k.shell ? "bg-warning" : "bg-muted-foreground/50"}>{k.shell ? "Commands can use it" : "App only"}</Pill>
                </div>
                <p className="text-xs text-muted-foreground">
                  {k.lastUsedAt ? `Last given to a command ${formatDateTime(k.lastUsedAt)}.` : "No command has used this yet."}
                </p>
                <SecretUsageList secretKey={k.name} />
              </div>
              <div className="grid justify-items-start gap-2 sm:justify-items-end">
                <SettingSwitch
                  compact
                  label="Commands can use this"
                  checked={k.shell}
                  onChange={async (next) => {
                    setError("");
                    try {
                      await onShellChange(k.name, next);
                    } catch (err) {
                      setError(errorMessage(err));
                      return false;
                    }
                  }}
                />
                <Button size="sm" variant="outline-destructive" onClick={() => setPendingDelete(k.name)}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Notice>{error}</Notice>

      <section className="grid gap-3 rounded-xl border border-dashed p-4">
        <h2 className="text-sm font-semibold">Add a secret</h2>
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input placeholder="e.g. GITHUB_TOKEN" value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
          <Field label="Value">
            <Input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Button onClick={save} disabled={!key.trim() || !value.trim()} className="justify-self-start">
            Save
          </Button>
        </div>
      </section>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete secret"
        description={`Delete "${pendingDelete}"? A model provider, connection or command that uses it stops working.`}
        confirmLabel="Delete"
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
