// An update on Home: a scheduled run's title and what it last said; it opens the run's task or its schedule.
import { Link } from "react-router";
import { ArrowUpRight, CalendarClock } from "lucide-react";
import type { Update } from "@cortex/shared";
import { Entry, Time } from "./Entry.tsx";
import { buttonClass } from "./Form.tsx";
import { Markdown } from "./Markdown.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { Clamp } from "./Clamp.tsx";

export function UpdateEntry({ update: u }: { update: Update }) {
  const to = `/t/${u.taskId}`;
  return (
    <Entry time={u.at}>
      <article aria-label={u.title}>
        <p className="flex items-baseline gap-3 text-2">
          <Link to={to} className="min-w-0 flex-1 truncate font-medium text-ink-2 underline-offset-2 hover:underline">
            {u.title}
          </Link>
          {/* Phones hide the margin and the time in it. */}
          <Time at={u.at} className="shrink-0 md:hidden" />
        </p>
        <div className="mt-1">
          <Clamp lines={12} className="text-3">
            <Markdown text={u.text} />
          </Clamp>
        </div>
        <div className="mt-1 -ml-2.5 flex items-center">
          <Link to={to} className={buttonClass("quiet", "sm")}>
            <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden /> Open
          </Link>
          <CopyButton text={u.text} label="Copy" />
          {u.scheduleId && (
            <Link to={`/scheduled#${u.scheduleId}`} className={buttonClass("quiet", "sm")}>
              <CalendarClock size={14} strokeWidth={1.75} aria-hidden /> Schedule
            </Link>
          )}
        </div>
      </article>
    </Entry>
  );
}
