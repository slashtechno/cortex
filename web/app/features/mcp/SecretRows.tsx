import { useState } from "react";
import { Plus } from "lucide-react";
import { Input } from "../../components/ui/input.tsx";
import { Button } from "../../components/ui/button.tsx";
import { SecretField } from "../../components/SecretField.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { DEFAULT_HEADER } from "./secretHeaders.ts";
import { onEnter } from "../../lib/keys.ts";

// One header this server sends and the vault secret it reads its value from. Blur or Enter saves a header rename.
export function SecretRow({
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
  const commit = () => draft !== headerName && onHeaderChange(draft);

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border p-1.5">
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onEnter(commit)}
        className="h-8 w-32 text-xs"
      />
      <span className="text-xs text-muted-foreground">from</span>
      <SecretField name={secretName} set={valueSet} onSaved={onValueSaved} />
      <RowAction tone="destructive" onClick={onRemove}>
        remove
      </RowAction>
    </div>
  );
}

// Collapsed to a link until clicked.
export function AddSecretRow({ onAdd }: { onAdd: (headerName: string, secretName: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [headerName, setHeaderName] = useState(DEFAULT_HEADER);
  const [secretName, setSecretName] = useState("");

  if (!adding) {
    return (
      <RowAction tone="muted" className="gap-1 self-start" onClick={() => setAdding(true)}>
        <Plus className="size-3" />
        Add header
      </RowAction>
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
      <Input value={headerName} onChange={(e) => setHeaderName(e.target.value)} className="h-8 w-32 text-xs" />
      <span className="text-xs text-muted-foreground">from</span>
      <Input
        placeholder="vault secret name"
        value={secretName}
        onChange={(e) => setSecretName(e.target.value)}
        onKeyDown={onEnter(submit)}
        className="h-8 w-40 text-xs"
      />
      <Button size="sm" onClick={submit} disabled={!secretName.trim()}>
        Add
      </Button>
      <RowAction tone="muted" onClick={() => setAdding(false)}>
        cancel
      </RowAction>
    </div>
  );
}
