// Home: start a task, what needs a decision, and the updates that scheduled runs post, newest first. Watching sits beside it, or in a sheet.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Moon } from "lucide-react";
import type { TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { closeStale } from "../lib/push.ts";
import { useLiveView } from "../components/Shell.tsx";
import { PageHeader, Empty, SectionTitle } from "../components/Page.tsx";
import { StartTask } from "../components/StartTask.tsx";
import { NeedsYou } from "../components/NeedsYou.tsx";
import { PostEntry } from "../components/Post.tsx";
import { StagedItem } from "../components/StagedItem.tsx";
import { Watching } from "../components/Watching.tsx";
import { Entry, Measure } from "../components/Entry.tsx";
import { StatusGlyph } from "../components/Status.tsx";
import { Button, Dialog } from "../components/Form.tsx";

/** The thread, newest first: posts, the staged calls they come with, and errors. A run's internal steps stay in the Updates task. */
export function Thread({ view, onLoadEarlier }: { view: TaskView; onLoadEarlier?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Newest block first; a post keeps the calls that follow it underneath.
  const blocks: ReactNode[][] = [];
  for (const item of view.items) {
    if (item.kind === "post") blocks.push([<PostEntry key={`p:${item.seq}`} item={item} />]);
    else if (item.kind === "tool" && (item.state === "staged" || item.gate?.verdict === "stage"))
      (blocks.at(-1) ?? (blocks.push([]), blocks.at(-1)!)).push(<StagedItem key={item.callId} item={item} compact />);
    else if (item.kind === "error")
      blocks.push([
        <Entry key={`e:${item.seq}`} label="error" state="failed">
          <p className="flex items-start gap-2 text-3 text-fail">
            <StatusGlyph state="failed" />
            {item.text}
          </p>
        </Entry>,
      ]);
  }
  const out = blocks.reverse().flat();
  const running = view.run && view.status === "running";
  return (
    <div>
      {running && (
        <Entry label="run" state="running">
          <p className="text-2 text-ink-2">
            Working through what came in <Measure>{view.run!.model}</Measure>
          </p>
        </Entry>
      )}
      {out.length ? out : !running && !view.earlier && <Empty title="No updates yet" detail="Scheduled runs post here." />}
      {view.earlier > 0 && onLoadEarlier && (
        <div className="flex flex-col items-center gap-1 py-4">
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              await onLoadEarlier().catch((e: Error) => setError(e.message));
              setBusy(false);
            }}
          >
            {busy ? "Loading" : "Load earlier"}
          </Button>
          {error && (
            <p role="alert" className="text-2 text-fail">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Posts on screen count as seen: their notifications close here and on the other devices. */
function useSeen(view: TaskView | null, taskId: string | undefined) {
  const needs = useQuery({ queryKey: ["needs"], queryFn: api.needs });
  const sent = useRef(0);
  const newest = view ? Math.max(0, ...view.items.filter((i) => i.kind === "post").map((i) => i.seq)) : 0;
  const pending = needs.data ? new Set(needs.data.actions.map((a) => a.actionId)) : null;
  const pendingKey = pending ? [...pending].sort().join(",") : null;
  useEffect(() => {
    if (!view || !taskId) return;
    const mark = () => {
      if (document.visibilityState !== "visible") return;
      void closeStale({ updatesTaskId: taskId, seenSeq: newest, pending }).catch(() => {});
      if (newest > sent.current) {
        sent.current = newest;
        void api.seen(newest).catch(() => (sent.current = 0));
      }
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
    // `pending` is rebuilt each render; its key says when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, !!view, newest, pendingKey]);
}

export function Home() {
  const { view, loadEarlier } = useLiveView();
  const updates = useQuery({ queryKey: ["updates"], queryFn: api.updates });
  useSeen(view, updates.data?.taskId);
  const [sheet, setSheet] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader title="Home">
        {updates.data?.quiet && (
          <span className="inline-flex items-center gap-1.5 font-mono text-1 text-ink-3" title="Quiet hours hold posts and notifications">
            <Moon size={14} strokeWidth={1.75} aria-hidden /> quiet hours
          </span>
        )}
        <Button className="lg:hidden" onClick={() => setSheet(true)}>
          <Eye size={16} strokeWidth={1.75} aria-hidden /> Watching
        </Button>
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-8">
            <div className="md:pl-[var(--margin)]">
              <StartTask />
            </div>
            <div className="mt-8">
              <NeedsYou />
              <SectionTitle>updates</SectionTitle>
              {view ? <Thread view={view} onLoadEarlier={loadEarlier} /> : <p className="py-10 text-center text-2 text-ink-3">Loading</p>}
            </div>
          </div>
        </div>
        <aside aria-label="Watching" className="sticky top-0 hidden h-[calc(100dvh-3.5rem)] w-80 shrink-0 overflow-y-auto border-l border-rule px-4 py-5 lg:block">
          <h2 className="mb-3 font-mono text-1 text-ink-3">watching</h2>
          <Watching />
        </aside>
      </div>
      <Dialog open={sheet} onOpenChange={setSheet} title="Watching">
        <Watching />
      </Dialog>
    </div>
  );
}
