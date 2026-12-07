// Ways to start on an empty Home: each fills the composer, or opens Connections when it needs one first.
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { AppWindow, Inbox, NotebookPen, Search, type LucideIcon } from "lucide-react";
import type { ConnectionKind } from "@cortex/shared";
import { api } from "../lib/api.ts";

type Starter = { label: string; text: string; icon: LucideIcon; needs?: ConnectionKind | "notion" };

const STARTERS: Starter[] = [
  { label: "Triage my inbox", text: "Go through my unread mail: sort what needs a reply, draft the replies, and file the rest.", icon: Inbox, needs: "mail" },
  { label: "Tidy a Notion page", text: "Open my Notion page called ", icon: NotebookPen, needs: "notion" },
  { label: "Research a question", text: "Research ", icon: Search },
  { label: "Build a small app", text: "Build a small web app that ", icon: AppWindow },
];

export function Starters({ onPick }: { onPick: (text: string) => void }) {
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const has = (needs: Starter["needs"]) => !needs || !!connections.data?.some((c) => (needs === "notion" ? c.kind === "mcp" && /notion/i.test(`${c.name} ${c.url}`) : c.kind === needs));
  return (
    <ul aria-label="Ways to start" className="mt-4 grid gap-2 sm:grid-cols-2">
      {STARTERS.map((s) => {
        const ready = has(s.needs);
        const body = (
          <>
            <s.icon size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-3" />
            <span className="min-w-0 flex-1 truncate text-ink">{s.label}</span>
            {!ready && <span className="shrink-0 font-mono text-1 text-ink-3">connect</span>}
          </>
        );
        const cls = "press flex h-11 w-full items-center gap-2.5 rounded-1 border border-rule bg-raised px-3 text-left text-3";
        return (
          <li key={s.label}>
            {ready ? (
              <button type="button" className={cls} onClick={() => onPick(s.text)}>
                {body}
              </button>
            ) : (
              <Link to="/settings/connections" className={cls}>
                {body}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
