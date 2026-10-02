import { useEffect, useState } from "react";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";

// Rough chars/4 estimate, the same one the server uses when the provider reports no usage.
const tokenEstimate = (text: string | null) => Math.ceil((text?.length ?? 0) / 4);

// Saves on click rather than on blur so a half-edited file isn't written on every focus change.
export function MemorySection() {
  const [content, setContent] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api.memory
      .$get()
      .then(async (r) => {
        if (r.ok) setContent((await r.json()).content);
        else setError(await extractError(r, "failed to load memory"));
      })
      .catch(() => setError("failed to load memory — check your connection"));
  }, []);

  async function save() {
    if (content === null) return;
    setError("");
    try {
      const res = await api.memory.$put({ json: { content } });
      if (res.ok) setSaved(true);
      else setError(await extractError(res, "failed to save memory"));
    } catch {
      setError("failed to save memory — check your connection");
    }
  }

  return (
    <FormSection
      title="Memory"
      description="A file the agent can read and update across conversations, shown to it in full every turn."
      error={error}
    >
      <Textarea
        className="h-40 max-h-none w-full max-w-2xl resize-y p-2 font-mono md:text-sm"
        value={content ?? ""}
        onChange={(e) => {
          setContent(e.target.value);
          setSaved(false);
        }}
      />
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={content === null || saved}>
          Save
        </Button>
        <span className="text-xs text-muted-foreground">~{tokenEstimate(content)} tokens</span>
      </div>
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
