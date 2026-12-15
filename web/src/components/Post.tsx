// A post on Home: a mono header (kind · title · time), the text with in-app links, a watch's matches as plain text, and Reply.
import { useMutation } from "@tanstack/react-query";
import type { MouseEvent } from "react";
import { useNavigate } from "react-router";
import { ArrowUpRight, CornerDownRight } from "lucide-react";
import type { TaskItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { clock, useZone } from "../lib/time.ts";
import { Entry } from "./Entry.tsx";
import { Markdown } from "./Markdown.tsx";
import { Link } from "react-router";
import { FormError } from "./Form.tsx";
import { CopyButton } from "./CopyButton.tsx";

export type PostItem = Extract<TaskItem, { kind: "post" }>;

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

export function PostEntry({ item }: { item: PostItem }) {
  const navigate = useNavigate();
  const links = useInAppLinks();
  const zone = useZone();
  const reply = useMutation({ mutationFn: () => api.reply(item.seq), onSuccess: ({ taskId }) => navigate(`/t/${taskId}`) });
  // Stays busy until the task opens.
  const busy = reply.isPending || reply.isSuccess;

  return (
    <Entry label={item.label}>
      <article aria-label={`${item.label}: ${item.title}`}>
        <p className="flex min-w-0 items-baseline gap-1.5 text-2 text-ink-3">
          <span className="md:hidden">{item.label} ·</span>
          {item.scheduleId ? (
            <Link to={`/scheduled#${item.scheduleId}`} className="min-w-0 truncate text-ink-2 underline-offset-2 hover:underline">
              {item.title}
            </Link>
          ) : (
            <span className="min-w-0 truncate text-ink-2">{item.title}</span>
          )}
          <span className="shrink-0">· {clock(item.at, zone)}</span>
        </p>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: catches clicks on the links inside, which keyboards reach and activate themselves */}
        <div className="mt-1 text-3" onClick={links}>
          <Markdown text={item.text} />
        </div>
        {!!item.items?.length && (
          <ul className="mt-1 grid gap-1 text-3">
            {item.items.map((line, i) => (
              <li key={i} className="border-l border-rule-strong pl-2.5 break-words whitespace-pre-wrap text-ink-2">
                {line}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1">
          <button type="button" onClick={() => reply.mutate()} disabled={busy} className="press -ml-1.5 inline-flex h-8 items-center gap-1.5 rounded-1 px-1.5 text-2 text-ink-2 disabled:opacity-50">
            <CornerDownRight size={14} strokeWidth={1.75} aria-hidden /> {busy ? "Opening" : "Reply"}
          </button>
          <CopyButton text={item.text} label="Copy post" />
          {item.taskId && (
            <Link to={`/t/${item.taskId}`} className="press inline-flex h-8 items-center gap-1.5 rounded-1 px-1.5 text-2 text-ink-2">
              <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden /> Open task
            </Link>
          )}
        </div>
        <FormError error={reply.error} />
      </article>
    </Entry>
  );
}
