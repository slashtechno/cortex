// Home: start a task, what needs a decision, what is working, and the results the user has yet to read.
import { useEffect } from "react";
import { useLocation, useSearchParams } from "react-router";
import { newTaskLink } from "../lib/nav.ts";
import { readStored, STORED, writeStored } from "../lib/stored.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCheck } from "lucide-react";
import type { Update } from "@cortex/shared";
import { api, loadError } from "../lib/api.ts";
import { refresh } from "../lib/queries.ts";
import { SearchButton } from "../components/Shell.tsx";
import { Button, FormError } from "../components/Form.tsx";
import { PageBody, PageHeader, SectionTitle } from "../components/Page.tsx";
import { useToast } from "../components/Toaster.tsx";
import { StartTask } from "../components/StartTask.tsx";
import { NeedsYou } from "../components/NeedsYou.tsx";
import { PushOff } from "../components/PushOff.tsx";
import { Working } from "../components/Working.tsx";
import { UpdateEntry } from "../components/UpdateEntry.tsx";

const said = (u: Update) => ({ id: u.taskId, seq: u.seq });

/** Results the user has yet to read, newest first; gone when there is nothing. */
function Updates() {
  const q = useQuery({ queryKey: ["updates"], queryFn: api.updates });
  const toast = useToast();
  const seen = useMutation({ mutationFn: api.seen, onSuccess: () => refresh("task"), onError: toast.failed("Could not mark it as read") });
  const error = loadError(q);
  if (error) return <FormError error={error} />;
  const updates = q.data ?? [];
  if (!updates.length) return null;
  return (
    <section aria-label="Updates">
      <SectionTitle
        aside={
          updates.length > 1 && (
            <Button variant="quiet" size="sm" className="-mr-2.5" disabled={seen.isPending} onClick={() => seen.mutate(updates.map(said))}>
              <CheckCheck size={14} strokeWidth={1.75} aria-hidden /> Mark all read
            </Button>
          )
        }
      >
        Updates · {updates.length}
      </SectionTitle>
      {updates.map((u) => (
        <UpdateEntry key={u.taskId} update={u} onSeen={() => seen.mutate([said(u)])} busy={seen.isPending} />
      ))}
    </section>
  );
}

/** Text shared to Cortex from another app arrives as ?title, ?text and ?url; it joins the unsent message and leaves the address. */
function useShared() {
  const [params, setParams] = useSearchParams();
  const shared = ["title", "text", "url"].map((k) => params.get(k)?.trim()).filter(Boolean);
  const text = [...new Set(shared)].join("\n");
  useEffect(() => {
    if (!text) return;
    const draft = STORED.draft("new");
    const had = readStored(draft).trim();
    if (!had.endsWith(text)) writeStored(draft, `${had ? `${had}\n\n` : ""}${text}\n\n`);
    setParams({}, { replace: true, state: newTaskLink().state });
  }, [text, setParams]);
}

export function Home() {
  const { key } = useLocation();
  useShared();
  return (
    <>
      <PageHeader title="Home">
        <SearchButton />
      </PageHeader>
      <PageBody className="max-w-[calc(var(--margin)+var(--measure)+2*var(--gutter))]">
        <div className="mb-8 md:pl-[var(--margin)]">
          <StartTask key={key} />
        </div>
        <PushOff />
        <NeedsYou />
        <Working />
        <Updates />
      </PageBody>
    </>
  );
}
