import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Notice } from "../../components/Notice.tsx";

export function AddServerForm({
  onAdd,
}: {
  onAdd: (input: { id: string; url: string; description?: string; defaultSafe: boolean }) => Promise<string | null>;
}) {
  const [id, setId] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [defaultSafe, setDefaultSafe] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (!id.trim() || !url.trim()) return;
    setError("");
    const failure = await onAdd({
      id: id.trim(),
      url: url.trim(),
      description: description.trim() || undefined,
      defaultSafe,
    });
    if (failure) return setError(failure);
    setId("");
    setUrl("");
    setDescription("");
    setDefaultSafe(false);
  }

  return (
    <section className="mt-6">
      <h2 className="mb-1 text-sm font-semibold">Add server</h2>
      <div className="grid max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
        <Input placeholder="ID (e.g. exa_search)" value={id} onChange={(e) => setId(e.target.value)} />
        <Input placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <Input
          placeholder="Server URL (e.g. https://mcp.example.com/mcp)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="sm:col-span-2"
        />
        <label className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
          <Checkbox checked={defaultSafe} onCheckedChange={(v) => setDefaultSafe(v === true)} />
          Mark this server's tools safe (run without approval)
        </label>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Button size="sm" onClick={save} className="self-start">
            Add server
          </Button>
          <p className="text-xs text-muted-foreground">Add auth headers (if the server needs a key) after creating it.</p>
        </div>
      </div>
      <Notice className="mt-2">{error}</Notice>
    </section>
  );
}
