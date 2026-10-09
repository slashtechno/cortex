import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Field } from "../../components/Field.tsx";
import { Notice } from "../../components/Notice.tsx";
import { PolicyControl, type Policy } from "../shared/policy.tsx";

export function AddServerForm({
  onAdd,
}: {
  onAdd: (input: { id: string; url: string; description?: string; defaultPolicy?: Policy }) => Promise<string | null>;
}) {
  const [id, setId] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [defaultPolicy, setDefaultPolicy] = useState<Policy | null>(null);
  const [error, setError] = useState("");

  async function save() {
    if (!id.trim() || !url.trim()) return;
    setError("");
    const failure = await onAdd({
      id: id.trim(),
      url: url.trim(),
      description: description.trim() || undefined,
      ...(defaultPolicy ? { defaultPolicy } : {}),
    });
    if (failure) return setError(failure);
    setId("");
    setUrl("");
    setDescription("");
    setDefaultPolicy(null);
  }

  return (
    <section className="grid gap-3 rounded-xl border border-dashed p-4">
      <h2 className="text-sm font-semibold">Add a service</h2>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field label="Name">
          <Input placeholder="e.g. exa_search" value={id} onChange={(e) => setId(e.target.value)} />
        </Field>
        <Field label="Description (optional)">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Server URL" className="sm:col-span-2">
          <Input placeholder="https://mcp.example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
        </Field>
        <div className="grid gap-1 sm:col-span-2">
          <span className="text-xs font-medium">Policy for its tools (optional)</span>
          <div>
            <PolicyControl label="Policy for the new service" value={defaultPolicy} onChange={setDefaultPolicy} />
          </div>
          <span className="text-xs text-muted-foreground">
            Left unset, a tool that declares itself read-only is Auto and any other tool is Ask.
          </span>
        </div>
        <div className="grid gap-1 sm:col-span-2">
          <Button size="sm" onClick={save} className="justify-self-start" disabled={!id.trim() || !url.trim()}>
            Add service
          </Button>
          <p className="text-xs text-muted-foreground">If the server needs a key, add it under Sign-in after creating the service.</p>
        </div>
      </div>
      <Notice>{error}</Notice>
    </section>
  );
}
