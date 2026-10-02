import { useState } from "react";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { onEnter } from "../lib/keys.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Notice } from "./Notice.tsx";
import { RowAction } from "./RowAction.tsx";
import { Input } from "./ui/input.tsx";

// Shows whether a vault secret is set and lets the person set or overwrite it in place. The
// value itself is never displayed.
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
  const [error, setError] = useState("");

  async function save() {
    if (!value.trim()) return;
    setSaving(true);
    setError("");
    try {
      const res = await api.vault.$post({ json: { key: name, value } });
      if (!res.ok) {
        setError(await extractError(res, "Couldn't save the secret."));
        return;
      }
      setValue("");
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <code className="text-xs">{name}</code>
      <Badge variant={set ? "success" : optional ? "default" : "warning"}>{set ? "set" : "not set"}</Badge>
      {optional && <Badge variant="default">optional</Badge>}
      {!editing && (
        <RowAction tone="muted" onClick={() => setEditing(true)}>
          {set ? "update value" : "set value"}
        </RowAction>
      )}
      {editing && (
        <span className="inline-flex items-center gap-1">
          <Input
            type="password"
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onEnter(save)}
            aria-label={`Value for ${name}`}
            placeholder="value"
            className="h-7 w-40 text-xs"
          />
          <Button size="sm" className="h-7 px-2 text-xs" disabled={saving || !value.trim()} onClick={save}>
            Save
          </Button>
          <RowAction tone="muted" onClick={() => setEditing(false)}>
            cancel
          </RowAction>
        </span>
      )}
      <Notice className="basis-full">{error}</Notice>
    </span>
  );
}
