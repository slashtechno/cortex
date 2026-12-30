// An update on Home: a task and its newest unread result. Opening the task, or Mark read, takes it off.
import { Link } from "react-router";
import { ArrowUpRight, Check } from "lucide-react";
import type { Update } from "@cortex/shared";
import { Entry, Time } from "./Entry.tsx";
import { Button, buttonClass } from "./Form.tsx";
import { Markdown } from "./Markdown.tsx";
import { CopyButton } from "./CopyButton.tsx";
import { Clamp } from "./Clamp.tsx";

export function UpdateEntry({ update: u, onSeen, busy }: { update: Update; onSeen: () => void; busy: boolean }) {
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
          <Button variant="quiet" size="sm" disabled={busy} onClick={onSeen}>
            <Check size={14} strokeWidth={1.75} aria-hidden /> Mark read
          </Button>
        </div>
      </article>
    </Entry>
  );
}
