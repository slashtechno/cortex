// The optional Exa key for web search, shown with the connections.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { Confirm } from "./Confirm.tsx";
import { Button, Field, IconButton, TextInput } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { useToast } from "./Toaster.tsx";
import { Trash2 } from "lucide-react";

export function SearchKey() {
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["searchKey"], queryFn: api.searchKey });
  const [key, setKey] = useState("");
  const [removing, setRemoving] = useState(false);
  const save = useMutation({
    mutationFn: api.setSearchKey,
    onSuccess: (next, value) => (qc.setQueryData(["searchKey"], next), setKey(""), toast.add({ title: value ? "Search key saved" : "Search key deleted" })),
  });
  const saved = state.data?.hasKey;
  return (
    <>
      <SectionTitle>Web search</SectionTitle>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) save.mutate(key.trim());
        }}
      >
        <Field label="Exa API key" error={save.error ?? state.error} hint={saved ? "Saved." : "Optional. Without one, searches use Exa's free tier."}>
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
