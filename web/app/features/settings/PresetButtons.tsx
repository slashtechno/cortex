import { useState } from "react";
import { Plus } from "lucide-react";
import { PROVIDER_PRESETS, type PresetId } from "@cortex/shared";
import { api, errorMessage, extractError } from "../../lib/api.ts";
import { Button } from "../../components/ui/button.tsx";

/** One button per preset not yet added. The server fills in the URL and secret name, and checks a local server answers. */
export function PresetButtons({ added, onAdded, onError }: { added: string[]; onAdded: () => void | Promise<void>; onError: (message: string) => void }) {
  const [busy, setBusy] = useState<PresetId | null>(null);
  async function add(id: PresetId, label: string) {
    setBusy(id);
    try {
      const res = await api.providers.presets[":id"].$post({ param: { id } });
      if (res.ok) await onAdded();
      else onError(await extractError(res, `failed to add ${label}`));
    } catch (err) {
      onError(`failed to add ${label}: ${errorMessage(err)}`);
    } finally {
      setBusy(null);
    }
  }
  const missing = PROVIDER_PRESETS.filter((p) => !added.includes(p.id));
  if (missing.length === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {missing.map((p) => (
        <Button key={p.id} size="sm" variant="outline" disabled={busy !== null} onClick={() => void add(p.id, p.label)} className="gap-1.5">
          <Plus className="size-3.5" /> Add {p.label}
        </Button>
      ))}
    </div>
  );
}
