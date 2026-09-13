import { useState } from "react";
import { api } from "../lib/api.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";

// Inline "is this vault secret set, and let me set it right here" — the
// alternative is copy-pasting the exact secret name a provider/MCP
// server/skill declares over to a separate Vault page, which is exactly
// the friction the old Python UI didn't have. Never displays the value
// itself (that pillar stays: values only ever decrypted in app's memory,
// see vault.tsx) — just presence, and a way to set/overwrite it.
export function SecretField({
  name,
  set,
  optional,
  onSaved,
}: {
  name: string;
  set: boolean;
  optional?: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!value.trim()) return;
    setSaving(true);
    await api.vault.$post({ json: { key: name, value } });
    setSaving(false);
    setValue("");
    setEditing(false);
    onSaved();
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <code className="text-xs">{name}</code>
      <Badge variant={set ? "success" : optional ? "default" : "warning"}>{set ? "set" : "not set"}</Badge>
      {optional && <Badge variant="default">optional</Badge>}
      {!editing && (
        <button className="text-xs text-muted-foreground hover:underline" onClick={() => setEditing(true)}>
          {set ? "update value" : "set value"}
        </button>
      )}
      {editing && (
        <span className="inline-flex items-center gap-1">
          <Input
            type="password"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            placeholder="value"
            className="h-7 w-40 text-xs"
          />
          <Button size="sm" className="h-7 px-2 text-xs" disabled={saving || !value.trim()} onClick={save}>
            Save
          </Button>
          <button className="text-xs text-muted-foreground hover:underline" onClick={() => setEditing(false)}>
            cancel
          </button>
        </span>
      )}
    </span>
  );
}
