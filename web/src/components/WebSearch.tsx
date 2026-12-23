// What web search goes through: Exa, with an optional key, an Ollama Cloud provider with its own, or nothing.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { Confirm } from "./Confirm.tsx";
import { Button, Field, IconButton, TextInput } from "./Form.tsx";
import { Select } from "./Select.tsx";
import { SectionTitle } from "./Page.tsx";
import { useToast } from "./Toaster.tsx";
import { Trash2 } from "lucide-react";

export function WebSearch() {
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["webSearch"], queryFn: api.webSearch });
  const [key, setKey] = useState("");
  const [removing, setRemoving] = useState(false);
  const save = useMutation({
    mutationFn: (key: string | null) => api.setWebSearch({ key }),
    onSuccess: (next, value) => (qc.setQueryData(["webSearch"], next), setKey(""), toast.add({ title: value ? "Search key saved" : "Search key deleted" })),
  });
  const choose = useMutation({
    mutationFn: (use: string) => api.setWebSearch({ use }),
    onSuccess: (next) => qc.setQueryData(["webSearch"], next),
  });
  const saved = state.data?.hasKey;
  const use = state.data?.use;
  const providers = state.data?.providers ?? [];
  return (
    <>
      <SectionTitle>Web search</SectionTitle>
      <Field label="Search with" error={choose.error ?? state.error} hint={use === "none" ? "Tasks search only with your connections, such as an MCP server." : undefined}>
        {(id, d) => (
          <Select
            id={id}
            aria-describedby={d}
            value={use ?? ""}
            disabled={!use || choose.isPending}
            onChange={choose.mutate}
            options={[{ value: "exa", label: "Exa" }, ...providers.map((p) => ({ value: p.id, label: p.name })), { value: "none", label: "None" }]}
          />
        )}
      </Field>
      <form
        hidden={use !== "exa"}
        className="mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) save.mutate(key.trim());
        }}
      >
        <Field label="Exa API key" error={save.error} hint={saved ? "Saved." : "Optional. Without one, searches use Exa's free tier."}>
          {(id, d) => (
            <div className="flex items-center gap-2">
              <TextInput
                id={id}
                aria-describedby={d}
                invalid={!!save.error}
                type="password"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                autoComplete="off"
                placeholder={saved ? "Enter a new key to replace it" : ""}
              />
              <Button variant="primary" type="submit" disabled={!key.trim() || save.isPending}>
                {save.isPending ? "Saving" : "Save"}
              </Button>
              {saved && <IconButton icon={Trash2} label="Delete the Exa API key" className="text-fail" onClick={() => setRemoving(true)} />}
            </div>
          )}
        </Field>
      </form>
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title="Delete search key"
        path="Exa API key"
        detail="Searches use Exa's free tier until a key is saved again."
        action="Delete"
        onConfirm={async () => void (await save.mutateAsync(null))}
      />
    </>
  );
}
