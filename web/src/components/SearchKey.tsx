// The optional Exa key for web search, shown with the connections.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api.ts";
import { Button, Field, TextInput, errorText } from "./Form.tsx";
import { SectionTitle } from "./Page.tsx";
import { useToast } from "./Toaster.tsx";

export function SearchKey() {
  const qc = useQueryClient();
  const toast = useToast();
  const state = useQuery({ queryKey: ["searchKey"], queryFn: api.searchKey });
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function save(value: string | null) {
    setError(null);
    try {
      qc.setQueryData(["searchKey"], await api.setSearchKey(value));
      setKey("");
      toast.add({ title: value ? "Search key saved" : "Search key removed" });
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <SectionTitle>web search</SectionTitle>
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (key.trim()) void save(key.trim());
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
            <Button variant="danger" onClick={() => void save(null)}>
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
