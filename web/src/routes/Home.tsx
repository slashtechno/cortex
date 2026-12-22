// Home: start a task, what needs a decision, what is working, and the updates scheduled runs left, newest first.
import { Fragment, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api, loadError } from "../lib/api.ts";
import { SearchButton } from "../components/Shell.tsx";
import { PageHeader, Empty, SectionTitle, Loading } from "../components/Page.tsx";
import { StartTask } from "../components/StartTask.tsx";
import { NeedsYou } from "../components/NeedsYou.tsx";
import { PushOff } from "../components/PushOff.tsx";
import { Working } from "../components/Working.tsx";
import { UpdateEntry } from "../components/UpdateEntry.tsx";
import { LoadEarlier } from "../components/LoadEarlier.tsx";
import { FormError } from "../components/Form.tsx";
import { DayDivider } from "../components/Entry.tsx";
import { dayBreak, useZone } from "../lib/time.ts";

/** Scheduled runs' updates, newest first, a page at a time. */
function Updates() {
  const zone = useZone();
  const q = useInfiniteQuery({
    queryKey: ["updates"],
    queryFn: ({ pageParam }) => api.updates(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.earlier ?? undefined,
  });
  if (loadError(q)) return <FormError error={loadError(q)} />;
  if (!q.data) return <Loading className="py-10 text-center md:pl-[var(--margin)]" />;
  const updates = q.data.pages.flatMap((p) => p.updates);
  return (
    <div>
      {updates.map((u, i) => {
        const day = dayBreak(u.at, updates[i - 1]?.at, zone);
        return (
          <Fragment key={u.taskId}>
            {day && <DayDivider label={day} />}
            <UpdateEntry update={u} />
          </Fragment>
        );
      })}
      {!updates.length && !q.hasNextPage && <Empty title="No updates yet" detail="Scheduled runs show here." className="md:pr-0 md:pl-[var(--margin)]" />}
      <LoadEarlier className="md:pl-[var(--margin)]" earlier={q.hasNextPage ? 1 : 0} load={() => q.fetchNextPage()} />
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

export function Home() {
  const [fill, setFill] = useState<{ text: string; key: number } | undefined>();
  useShared(setFill);
  return (
    <>
      <PageHeader title="Home">
        <SearchButton />
      </PageHeader>
      <div className="mx-auto w-full max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))] px-[var(--gutter)] pt-6 pb-8">
        <div className="mb-8 md:pl-[var(--margin)]">
          <StartTask fill={fill} />
        </div>
        <PushOff />
        <NeedsYou />
        <Working />
        <SectionTitle>Updates</SectionTitle>
        <Updates />
      </div>
    </>
  );
}
