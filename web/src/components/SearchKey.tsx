// The optional Exa key for web search, shown with the connections.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { Button, Field, TextInput, errorText } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { useToast } from "./Toaster.tsx";

export function SearchKey() {
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["searchKey"], queryFn: api.searchKey });
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: api.setSearchKey,
    onSuccess: (next, value) => (qc.setQueryData(["searchKey"], next), setKey(""), toast.add({ title: value ? "Search key saved" : "Search key removed" })),
  });
  const error = save.error && errorText(save.error);
  return (
    <>
      <SectionTitle>Web search</SectionTitle>
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) save.mutate(key.trim());
        }}
      >
        <Field label="Exa API key">
          {(id) => (
            <TextInput
              id={id}
              aria-describedby="search-key-note"
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              placeholder={state.data?.hasKey ? "Enter a new key to replace it" : ""}
            />
          )}
        </Field>
        <div className="flex gap-2">
          <Button variant="primary" type="submit" disabled={!key.trim()}>
            Save
          </Button>
          {state.data?.hasKey && (
            <Button variant="danger" onClick={() => save.mutate(null)}>
              Remove
            </Button>
          )}
        </div>
      </form>
      {/* Under the row, so the buttons line up with the input. */}
      <p id="search-key-note" role={error ? "alert" : undefined} className={error ? "mt-1 text-2 text-fail" : "mt-1 text-2 text-ink-3"}>
        {error ?? (state.data?.hasKey ? "Saved." : "Optional. Without one, searches use Exa's free tier.")}
      </p>
    </>
  );
}
