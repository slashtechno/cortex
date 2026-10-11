import { useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { api } from "../lib/api.ts";
import { useSessions } from "../lib/sessions.ts";
import { useAsyncResource } from "../lib/useAsyncResource.ts";
import { PageShell, PageHeader } from "../components/PageShell.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import type { HostedApp } from "../features/apps/types.ts";
import { buildInbox } from "../features/inbox/buildInbox.ts";
import { InboxSection } from "../features/inbox/InboxSection.tsx";
import { useLastVisit } from "../features/inbox/useLastVisit.ts";
import type { Job } from "../features/schedule/types.ts";

const PROPOSALS_POLL_MS = 10_000;

// Proposed tasks and apps change rarely, so they reload on a slower beat than the chat list.
async function loadProposals() {
  const [jobs, apps] = await Promise.all([api.jobs.$get(), api.apps.$get()]);
  if (!jobs.ok || !apps.ok) throw new Error("failed to load");
  return { jobs: (await jobs.json()) as Job[], apps: (await apps.json()) as HostedApp[] };
}

export default function InboxPage() {
  const [sessions] = useSessions();
  const since = useLastVisit();
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setBeat((n) => n + 1), PROPOSALS_POLL_MS);
    return () => clearInterval(timer);
  }, []);
  const proposals = useAsyncResource(loadProposals, "inbox", beat);

  const inbox = useMemo(
    () => buildInbox({ sessions, jobs: proposals.data?.jobs ?? [], apps: proposals.data?.apps ?? [], since }),
    [sessions, proposals.data, since]
  );
  const empty = inbox.needsYou.length + inbox.working.length + inbox.away.length === 0;

  return (
    <PageShell size="form">
      <PageHeader title="Inbox" description="What needs you, what is working now, and what finished since you were last here." />
      {!proposals.data && !proposals.error ? (
        <ListSkeleton rows={3} rowClassName="h-14" />
      ) : empty ? (
        <EmptyState icon={Inbox} title="Nothing needs you">
          Approvals, errors and proposals from the agent appear here.
        </EmptyState>
      ) : (
        <>
          <InboxSection title="Needs you" items={inbox.needsYou} />
          <InboxSection title="Working now" items={inbox.working} />
          <InboxSection title="While you were away" items={inbox.away} />
        </>
      )}
    </PageShell>
  );
}
