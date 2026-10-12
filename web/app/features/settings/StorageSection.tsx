import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage, extractError } from "../../lib/api.ts";
import { useAsyncResource } from "../../lib/useAsyncResource.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

async function loadSizes() {
  const res = await api.storage.$get();
  if (!res.ok) throw new Error(await extractError(res, "failed to load storage"));
  return res.json();
}

/** Disk used by the databases, and a button that gives back the space deleted chats left behind. */
export function StorageSection() {
  const { data: sizes, error: loadError, reload } = useAsyncResource(loadSizes, "storage");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reclaim() {
    setBusy(true);
    setError("");
    try {
      const res = await api.storage.reclaim.$post();
      if (!res.ok) return setError(await extractError(res, "failed to reclaim space"));
      const { before, after } = await res.json();
      const freed = before.cortexBytes + before.runsBytes - (after.cortexBytes + after.runsBytes);
      toast.success(`Freed ${megabytes(Math.max(0, freed))}`);
      reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection
      title="Storage"
      description="Deleting a chat or project frees space inside the databases. Reclaiming rewrites them so the disk space comes back. It waits until no chat is running or waiting for an answer."
      error={error || loadError || undefined}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {sizes && (
          <p className="text-sm text-muted-foreground">
            Chats {megabytes(sizes.runsBytes)}, index {megabytes(sizes.cortexBytes)}
          </p>
        )}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void reclaim()}>
          {busy ? "Reclaiming…" : "Reclaim space"}
        </Button>
      </div>
    </FormSection>
  );
}
