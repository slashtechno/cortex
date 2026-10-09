import { useState } from "react";
import { Link } from "react-router";
import type { SecretUse } from "@cortex/shared";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { formatDateTime } from "../lib/formatDate.ts";
import { Notice } from "./Notice.tsx";
import { RowAction } from "./RowAction.tsx";

// Lazy: only fetched once a key's usage is opened, so listing every stored key doesn't mean N queries on every page load.
export function SecretUsageList({ secretKey }: { secretKey: string }) {
  const [usage, setUsage] = useState<SecretUse[] | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    setOpen(!open);
    if (usage || open) return;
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
    <div className="grid gap-1">
      <RowAction tone="muted" onClick={toggle} aria-expanded={open} className="justify-self-start">
        {open ? "Hide uses" : "Show uses"}
      </RowAction>
      {open &&
        (error ? (
          <Notice>{error}</Notice>
        ) : usage === null ? (
          <span className="text-xs text-muted-foreground">Loading…</span>
        ) : usage.length === 0 ? (
          <span className="text-xs text-muted-foreground">No command has used this yet.</span>
        ) : (
          <ul className="grid gap-1">
            {usage.map((u, i) => (
              <li key={i} className="text-xs text-muted-foreground">
                <code className="text-foreground">{u.tool}</code> in{" "}
                <Link to={`/?session=${u.sessionId}`} className="underline underline-offset-2">
                  {u.sessionTitle ?? "an untitled chat"}
                </Link>{" "}
                · {formatDateTime(u.usedAt)}
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
