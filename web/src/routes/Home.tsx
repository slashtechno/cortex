// Home: start a task, what needs a decision, what is working, and the updates that scheduled runs post, newest first.
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { closeStale } from "../lib/push.ts";
import { useLiveView, SearchButton } from "../components/Shell.tsx";
import { PageHeader, Empty, SectionTitle, Loading } from "../components/Page.tsx";
import { StartTask } from "../components/StartTask.tsx";
import { NeedsYou } from "../components/NeedsYou.tsx";
import { PushOff } from "../components/PushOff.tsx";
import { Working } from "../components/Working.tsx";
import { PostEntry } from "../components/Post.tsx";
import { LoadEarlier } from "../components/LoadEarlier.tsx";

/** The feed, newest first. */
function Thread({ view, loadEarlier }: { view: TaskView; loadEarlier: () => Promise<boolean> }) {
  const posts = view.items.filter((i) => i.kind === "post").reverse();
  return (
    <div>
      {posts.length ? posts.map((item) => <PostEntry key={item.seq} item={item} />) : !view.earlier && <Empty title="No updates yet" detail="Routines and watches post here." />}
      <LoadEarlier earlier={view.earlier} load={loadEarlier} />
    </div>
  );
}

/** Text shared to Cortex from another app arrives as ?title, ?text and ?url; it goes in the composer and leaves the address. */
function useShared(fill: (f: { text: string; key: number }) => void) {
  const [params, setParams] = useSearchParams();
  const shared = ["title", "text", "url"].map((k) => params.get(k)?.trim()).filter(Boolean);
  const text = [...new Set(shared)].join("\n");
  useEffect(() => {
    if (!text) return;
    fill({ text: `${text}\n\n`, key: Date.now() });
    setParams({}, { replace: true });
    // Runs once per shared text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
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
      void closeStale({ homeTaskId: taskId, seenSeq: newest, pending }).catch(() => {});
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
  const home = useQuery({ queryKey: ["home"], queryFn: api.home });
  useSeen(view, home.data?.taskId);
  const [fill, setFill] = useState<{ text: string; key: number } | undefined>();
  useShared(setFill);
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader title="Home">
        <SearchButton />
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-8">
            <div className="md:pl-[var(--margin)]">
              <StartTask {...(fill ? { fill } : {})} />
            </div>
            <div className="mt-8">
              <PushOff />
              <NeedsYou />
              <Working />
              <SectionTitle>Updates</SectionTitle>
              {view ? <Thread view={view} loadEarlier={loadEarlier} /> : <Loading className="py-10 text-center" />}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
