import { useEffect, useState } from "react";
import { api } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { RemovableChip } from "../../components/RemovableChip.tsx";
import { useConfigSection } from "./useConfigSection.ts";
import { onEnter } from "../../lib/keys.ts";

interface EgressDenial {
  host: string;
  port: number;
  kind: "connect" | "http";
  reason: string;
  ts: string;
}

export function SandboxSection() {
  const { value: cfg, save, error } = useConfigSection<{ sandbox?: { egress_allowlist?: string[] } }>(
    "failed to save the egress allowlist"
  );
  const hosts = cfg ? (cfg.sandbox?.egress_allowlist ?? []) : null;
  const [draft, setDraft] = useState("");
  const [denials, setDenials] = useState<EgressDenial[]>([]);

  useEffect(() => {
    api.sandbox["egress-denials"]
      .$get()
      .then(async (r) => {
        if (r.ok) setDenials(((await r.json()) as { denials: EgressDenial[] }).denials);
      })
      .catch(() => {});
  }, []);

  const saveHosts = (next: string[]) => save({ sandbox: { egress_allowlist: next } });

  async function addHost() {
    const host = draft.trim().toLowerCase();
    if (!host || !hosts || hosts.includes(host)) return;
    if (await saveHosts([...hosts, host])) setDraft("");
  }

  return (
    <FormSection
      title="Sandbox"
      description="Hosts a session's sandboxed shell may reach over the network. Anything else is blocked, and the chat that asked offers to allow it for that chat or add it here — a subdomain of a host below is allowed too. The agent's own web tools, such as http_request and the browser, are not limited by this list."
      error={error}
    >
      <div className="flex max-w-xl flex-wrap gap-2">
        {hosts?.map((host) => (
          <RemovableChip key={host} label={host} onRemove={() => saveHosts(hosts.filter((h) => h !== host))} />
        ))}
      </div>
      <div className="mt-2 flex max-w-md gap-2">
        <Input
          placeholder="example.com"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onEnter(addHost)}
        />
        <Button size="sm" onClick={addHost}>
          Add
        </Button>
      </div>

      {denials.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Recently denied</p>
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            {denials.slice(0, 10).map((d, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <span className="font-mono">{d.host}</span>
                <span>— {d.reason}</span>
                <span className="text-muted-foreground/70">{new Date(d.ts).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </FormSection>
  );
}
