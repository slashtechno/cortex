import { useState } from "react";
import { Link } from "react-router";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { formatDateTime } from "../lib/formatDate.ts";
import { Notice } from "./Notice.tsx";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "./ui/accordion.tsx";

interface UsageEntry {
  sessionId: string;
  ts: string;
  skill: string;
}

// Lazy: only fetched once a key's row is actually expanded, so listing every stored key doesn't
// mean N usage queries on every Vault page load.
export function SecretUsageList({ secretKey }: { secretKey: string }) {
  const [usage, setUsage] = useState<UsageEntry[] | null>(null);
  const [error, setError] = useState("");

  async function load() {
    if (usage) return;
    setError("");
    try {
      const res = await api.vault[":key"].usage.$get({ param: { key: secretKey } });
      if (res.ok) setUsage((await res.json()).usage);
      else setError(await extractError(res, "Couldn't load usage."));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Accordion type="single" collapsible onValueChange={(v) => v && load()}>
      <AccordionItem value={secretKey} className="border-none">
        <AccordionTrigger className="py-1 text-xs text-muted-foreground hover:no-underline">
          used by
        </AccordionTrigger>
        <AccordionContent className="pb-1">
          {error ? (
            <Notice>{error}</Notice>
          ) : usage === null ? (
            <span className="text-xs text-muted-foreground">Loading…</span>
          ) : usage.length === 0 ? (
            <span className="text-xs text-muted-foreground">No recorded uses yet.</span>
          ) : (
            <ul className="flex flex-col gap-1">
              {usage.map((u, i) => (
                <li key={i} className="text-xs text-muted-foreground">
                  <code className="text-foreground">{u.skill}</code> — {formatDateTime(u.ts)} —{" "}
                  <Link to={`/?session=${u.sessionId}`} className="underline">
                    session
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}
