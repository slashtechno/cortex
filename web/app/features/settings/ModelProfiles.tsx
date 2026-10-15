import { useCallback, useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { MODEL_PROFILES, PROFILE_NAMES, isProfileName, profileSummary, type ProfileName } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { RowAction } from "../../components/RowAction.tsx";

interface ModelRow {
  id: string;
  profile: { assigned: string | null; effective: ProfileName; source: "assigned" | "detected" | "default" };
}
interface StaleRow {
  model: string;
  profile: string;
}

const AUTO = "auto";
const SOURCE_NOTE = { assigned: "Assigned", detected: "Chosen from the model's size", default: "Default" } as const;

/** Per-model limits for one provider: pick a profile, or Auto to follow the model's detected size. */
export function ModelProfiles({ providerId }: { providerId: string }) {
  const [models, setModels] = useState<ModelRow[] | null>(null);
  const [stale, setStale] = useState<StaleRow[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api.providers[":id"].models.$get({ param: { id: providerId } });
      if (!res.ok) return setError(await extractError(res, "failed to load models"));
      const body = await res.json();
      setModels(body.models as ModelRow[]);
      setStale(body.staleProfiles);
    } catch {
      setError("failed to load models — check your connection");
    }
  }, [providerId]);

  useEffect(() => {
    load();
  }, [load]);

  async function assign(model: string, profile: string | null) {
    setError("");
    try {
      const res = await api.providers[":id"]["model-profile"].$put({ param: { id: providerId }, json: { model, profile: profile as ProfileName | null } });
      if (!res.ok) return setError(await extractError(res, "failed to save profile"));
      await load();
    } catch {
      setError("failed to save profile — check your connection");
    }
  }

  if (!models) return <p className="py-1 text-xs text-muted-foreground">{error || "Loading models…"}</p>;

  return (
    <div className="flex w-full flex-col gap-2 border-l-2 pl-3">
      {error && <p className="text-xs text-destructive">{error}</p>}
      {models.length === 0 && stale.length === 0 && <p className="text-xs text-muted-foreground">This provider does not list its models.</p>}
      {models.map((m) => (
        <div key={m.id} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-xs">{m.id}</code>
            <Select value={m.profile.assigned && isProfileName(m.profile.assigned) ? m.profile.assigned : AUTO} onValueChange={(v) => assign(m.id, v === AUTO ? null : v)}>
              <SelectTrigger className="h-9 w-44 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>Auto ({MODEL_PROFILES[m.profile.effective].label})</SelectItem>
                {PROFILE_NAMES.map((name) => (
                  <SelectItem key={name} value={name}>
                    {MODEL_PROFILES[name].label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">
            {SOURCE_NOTE[m.profile.source]}. {profileSummary(MODEL_PROFILES[m.profile.effective])}
          </p>
        </div>
      ))}
      {stale.map((s) => (
        <div key={s.model} className="flex flex-wrap items-center gap-2 text-xs">
          <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
          <code className="min-w-0 break-all">{s.model}</code>
          <span className="text-muted-foreground">
            {isProfileName(s.profile) ? `${MODEL_PROFILES[s.profile].label} is set,` : `"${s.profile}" is no longer a profile,`} but the server no longer lists this model.
          </span>
          <RowAction tone="destructive" onClick={() => assign(s.model, null)}>
            remove
          </RowAction>
        </div>
      ))}
    </div>
  );
}
