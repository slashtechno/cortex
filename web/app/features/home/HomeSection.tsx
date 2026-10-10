import { Link } from "react-router";
import { AppWindow, CalendarClock, CircleAlert, CircleCheck, Hand, LoaderCircle, type LucideIcon } from "lucide-react";
import { formatDateTime } from "../../lib/formatDate.ts";
import type { HomeItem, HomeKind } from "./buildHome.ts";

const ICON: Record<HomeKind, LucideIcon> = {
  approval: Hand,
  error: CircleAlert,
  job: CalendarClock,
  app: AppWindow,
  running: LoaderCircle,
  finished: CircleCheck,
};

/** A titled list of rows that each open the chat or page that needs attention. Renders nothing when empty. */
export function HomeSection({ title, items }: { title: string; items: HomeItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="grid gap-2">
      <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      <ul className="grid gap-2">
        {items.map((item) => {
          const Icon = ICON[item.kind];
          return (
            <li key={item.key}>
              <Link to={item.to} className="focus-ring flex items-center gap-3 rounded-xl border bg-card p-3 hover:bg-muted">
                <Icon className="size-4 shrink-0 text-muted-foreground" />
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
