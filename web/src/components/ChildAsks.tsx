// A waiting child's approvals, answered from its parent's log.
import { useQuery } from "@tanstack/react-query";
import type { ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { messageNames } from "../lib/messages.ts";
import { useNeeds } from "../lib/ownership.ts";
import { ApprovalItem } from "./Slip.tsx";

export function ChildAsks({ childId }: { childId: string }) {
  const wait = useNeeds().data?.tasks.find((w) => w.taskId === childId);
  // Keyed by the wait, so a child that asks again is read again without a poll.
  const page = useQuery({ queryKey: ["childAsks", childId, wait?.since, wait?.count], queryFn: () => api.latestItems(childId), enabled: !!wait });
  const asks = (page.data?.items ?? []).filter((i): i is ToolItem => i.kind === "tool" && i.state === "waiting" && !!i.actionId);
  const names = messageNames(page.data?.items ?? []);
  if (!wait || !asks.length) return null;
  return (
    <div className="mt-1 mb-2 flex flex-col gap-2">
      {asks.map((t) => (
        <ApprovalItem key={t.callId} item={t} taskId={childId} names={names} />
      ))}
    </div>
  );
}
