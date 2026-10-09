import { useEffect, useState } from "react";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";

// Rough chars/4 estimate, the same one the server uses when the provider reports no usage.
const tokenEstimate = (text: string | null) => Math.ceil((text?.length ?? 0) / 4);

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
