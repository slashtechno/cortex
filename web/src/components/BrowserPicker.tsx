// Which browser a task works in: Cortex's isolated one, or one of the user's own. The model never chooses. Shown only where one of theirs is offered, since there is nothing to choose otherwise.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Globe } from "lucide-react";
import type { ConnectionSummary } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { errorText } from "../lib/format.ts";
import { browserStatus } from "../lib/browserStatus.ts";
import { Select } from "./Form.tsx";
import { useToast } from "./Toaster.tsx";

const ISOLATED = "isolated";

/** The user's browsers a project offers. */
export function useBrowsers(projectId: string | undefined): ConnectionSummary[] {
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  return (connections.data ?? []).filter((c) => c.kind === "browser" && !!projectId && c.projectIds.includes(projectId));
}

/** `quiet`: in the composer's bar. */
export function BrowserPicker(p: { id?: string; projectId: string | undefined; value: string | null; onChange: (v: string | null) => Promise<void> | void; quiet?: boolean }) {
  const toast = useToast();
  const browsers = useBrowsers(p.projectId);
  const change = useMutation({
    mutationFn: async (v: string | null) => p.onChange(v),
    onError: (e) => void toast.add({ title: "Could not change the browser", description: errorText(e), type: "error" }),
  });
  if (!browsers.length) return null;
  const value = change.isPending ? change.variables : p.value;
  // One the project no longer offers is not used, so it does not show as chosen.
  const chosen = browsers.find((b) => b.id === value)?.id ?? ISOLATED;
  return (
    <Select
      id={p.id}
      label="Browser"
      value={chosen}
      onChange={(v) => change.mutate(v === ISOLATED ? null : v)}
      quiet={p.quiet && <Globe size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />}
      groups={[
        {
          label: "Browser",
          options: [{ value: ISOLATED, label: "Isolated", detail: "Cortex's own, without your sign-ins" }],
        },
        {
          label: "Yours",
          options: browsers.map((b) => ({ value: b.id, label: b.link!.online ? b.name : `${b.name} (offline)`, detail: `${browserStatus(b.link!).word} · asks before each new site` })),
        },
      ]}
    />
  );
}
