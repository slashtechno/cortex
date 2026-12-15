// An update on Home: a scheduled run's title, what it last said and how many of its calls wait; it opens the run's task.
import type { MouseEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowUpRight } from "lucide-react";
import { count, type Update } from "@cortex/shared";
import { Entry } from "./Entry.tsx";
import { Markdown } from "./Markdown.tsx";
import { CopyButton } from "./CopyButton.tsx";

/** A click on a same-origin link (a task or a file) stays in the app. */
function useInAppLinks() {
  const navigate = useNavigate();
  return (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === "_blank") return;
    const href = a.getAttribute("href") ?? "";
    if (!href.startsWith("/") || href.startsWith("//") || href.startsWith("/api/")) return;
    e.preventDefault();
    navigate(href);
  };
}

export function UpdateEntry({ update: u }: { update: Update }) {
  const links = useInAppLinks();
  const to = `/t/${u.taskId}`;
  return (
    <Entry label="update" time={u.at} state={u.waiting ? "waiting" : "idle"}>
      <article aria-label={u.title}>
        <p className="flex min-w-0 items-baseline gap-2 text-2">
          <Link to={to} className="min-w-0 truncate text-ink-2 underline-offset-2 hover:underline">
            {u.title}
          </Link>
          {u.waiting > 0 && (
            <Link to={to} className="shrink-0 rounded-1 bg-signal-wash px-1.5 font-mono text-1 text-signal-ink tabular-nums">
              {count(u.waiting, "change")} waiting
            </Link>
          )}
        </p>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: catches clicks on the links inside, which keyboards reach and activate themselves */}
        <div className="mt-1 line-clamp-[12] text-3" onClick={links}>
          <Markdown text={u.text} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1">
          <Link to={to} className="press -ml-1.5 inline-flex h-8 items-center gap-1.5 rounded-1 px-1.5 text-2 text-ink-2">
            <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden /> {u.waiting ? "Review" : "Open"}
          </Link>
          <CopyButton text={u.text} label="Copy" />
        </div>
      </article>
    </Entry>
  );
}
