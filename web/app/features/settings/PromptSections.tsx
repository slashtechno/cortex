import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { useAutosizeTextarea } from "../../lib/useAutosizeTextarea.ts";

// Rough chars/4 estimate, the same one the server uses when the provider reports no usage.
const tokenEstimate = (text: string | null) => Math.ceil((text?.length ?? 0) / 4);

interface MemoryEntry {
  id: string;
  text: string;
}

// An entry's text saves when you leave the field, so typing never writes a half-edited entry.
function MemoryRow({ entry, onSave, onDelete }: { entry: MemoryEntry; onSave: (text: string) => void; onDelete: () => void }) {
  const [draft, setDraft] = useState(entry.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(entry.text), [entry.text]);
  useAutosizeTextarea(ref, draft);
  function commit() {
    const text = draft.trim();
    if (!text) return setDraft(entry.text);
    if (text !== entry.text) onSave(text);
  }
  return (
    <li className="flex items-start gap-2">
      <code className="mt-2 w-8 shrink-0 text-xs text-muted-foreground">{entry.id}</code>
      <Textarea
        ref={ref}
        rows={1}
        className="min-h-9 flex-1 resize-none p-2 md:text-sm"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
      />
      <Button size="sm" variant="ghost" className="px-2" aria-label={`Delete memory ${entry.id}`} onClick={onDelete}>
        <Trash2 className="h-4 w-4" />
      </Button>
    </li>
  );
}

export function MemorySection() {
  const [entries, setEntries] = useState<MemoryEntry[] | null>(null);
  const [agentLimit, setAgentLimit] = useState(0);
  const [newText, setNewText] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const res = await api.memory.$get();
      if (!res.ok) return setError(await extractError(res, "failed to load memory"));
      const body = await res.json();
      setEntries(body.entries);
      setAgentLimit(body.agentLimit);
    } catch {
      setError("failed to load memory — check your connection");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  // Runs one change, then reloads so the list shows what is stored.
  async function change(failMessage: string, run: () => Promise<Response>) {
    setError("");
    try {
      const res = await run();
      if (!res.ok) return setError(await extractError(res, failMessage));
      await refresh();
    } catch {
      setError(`${failMessage} — check your connection`);
    }
  }

  async function add() {
    const text = newText.trim();
    if (!text) return;
    await change("failed to add memory", () => api.memory.$post({ json: { text } }));
    setNewText("");
  }

  const chars = (entries ?? []).reduce((sum, e) => sum + e.text.length, 0);
  return (
    <FormSection
      title="Memory"
      description="Short facts the agent keeps across conversations, all shown to it every turn. It can add, edit and remove entries itself."
      error={error}
    >
      <ul className="flex max-w-2xl flex-col gap-2">
        {(entries ?? []).map((entry) => (
          <MemoryRow
            key={entry.id}
            entry={entry}
            onSave={(text) => change("failed to save memory", () => api.memory[":id"].$put({ param: { id: entry.id }, json: { text } }))}
            onDelete={() => change("failed to delete memory", () => api.memory[":id"].$delete({ param: { id: entry.id } }))}
          />
        ))}
      </ul>
      <div className="mt-2 flex max-w-2xl gap-2">
        <Input
          placeholder="Add an entry"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
        />
        <Button size="sm" onClick={add} disabled={!newText.trim()}>
          Add
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {entries?.length ?? 0} {entries?.length === 1 ? "entry" : "entries"}, {chars.toLocaleString()} characters (~
        {Math.ceil(chars / 4).toLocaleString()} tokens). The agent can add up to {agentLimit.toLocaleString()}; your own
        entries are not limited.
      </p>
    </FormSection>
  );
}

// Read-only copy of the system message every run sends, so growth from Identity and Memory is visible.
export function SystemPromptSection() {
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    setError("");
    try {
      const res = await api["system-prompt"].$get();
      if (res.ok) setPrompt((await res.json()).prompt);
      else setError(await extractError(res, "failed to load the system prompt"));
    } catch {
      setError("failed to load the system prompt — check your connection");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  return (
    <FormSection
      title="System prompt"
      description="What every run actually sends the model as its system message, rebuilt fresh each turn."
      error={error}
    >
      <pre className="max-w-2xl overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-3 text-xs">
        {prompt ?? "Loading…"}
      </pre>
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={refresh}>
          Refresh
        </Button>
        <span className="text-xs text-muted-foreground">~{tokenEstimate(prompt)} tokens</span>
      </div>
    </FormSection>
  );
}
