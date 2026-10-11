import { Link } from "react-router";
import { AppWindow, CalendarClock, type LucideIcon } from "lucide-react";
import { StatusDot } from "../../components/StatusDot.tsx";
import { formatDateTime } from "../../lib/formatDate.ts";
import type { InboxItem } from "./buildInbox.ts";

// Chat rows carry a status and show its dot; the rest get an icon.
const ICON: Record<"job" | "app", LucideIcon> = { job: CalendarClock, app: AppWindow };

function InboxIcon({ item }: { item: InboxItem }) {
  if (item.kind === "chat") return <StatusDot status={item.status} className="mx-1" />;
  const Icon = ICON[item.kind];
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

/** A titled list of rows that each open the chat or page that needs attention. Renders nothing when empty. */
export function InboxSection({ title, items }: { title: string; items: InboxItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      <ul className="grid gap-2">
        {items.map((item) => {
          return (
            <li key={item.key}>
              <Link to={item.to} className="focus-ring flex items-center gap-3 rounded-xl border bg-card p-3 hover:bg-muted">
                <InboxIcon item={item} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {item.detail}
                    {item.at && ` · ${formatDateTime(item.at)}`}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
