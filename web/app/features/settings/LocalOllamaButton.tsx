import { useState } from "react";
import { Plus } from "lucide-react";
import { api, errorMessage, extractError } from "../../lib/api.ts";
import { Button } from "../../components/ui/button.tsx";

/** Adds the deployment's Ollama as a provider; the server picks the URL and checks it answers. */
export function LocalOllamaButton({ onAdded, onError }: { onAdded: () => void | Promise<void>; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    try {
      const res = await api.providers["local-ollama"].$post();
      if (res.ok) await onAdded();
      else onError(await extractError(res, "failed to add Ollama"));
    } catch (err) {
      onError(`failed to add Ollama: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={() => void add()} className="gap-1.5">
      <Plus className="size-3.5" /> Add local Ollama
    </Button>
  );
}
