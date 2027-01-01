import { Loader, Stack, Text } from "@mantine/core";
import { ListChecks } from "lucide-react";
import type { Item } from "../../../server/sessions/items.ts";
import type { Session } from "../lib/api.ts";
import { ChatItem, Row } from "./items.tsx";

const isWork = ({ type }: Item) => type === "step" || type === "thinking";

/** Puts steps and thoughts that follow each other in a list of their own. Everything else stays as it is. */
export function grouped(items: Item[]): (Item | Item[])[] {
  const groups: (Item | Item[])[] = [];
  for (const item of items) {
    const group = groups.at(-1);
    if (!isWork(item)) groups.push(item);
    else if (Array.isArray(group)) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** Steps and thoughts in a row: all of them while the agent is at it, and then one line that opens. */
export function Steps({ items, session, live }: { items: Item[]; session: Session; live: boolean }) {
  const rows = items.map((item) => <ChatItem key={item.id} item={item} session={session} last={false} />);
  const steps = items.flatMap((item) => (item.type === "step" ? [item.data] : []));
  if (live || steps.length < 2) return rows;
  const failed = steps.filter(({ status }) => status === "failed").length;
  const running = steps.some(({ status }) => status === "running"); // the agent can write while a step goes on
  return (
    <Row
      icon={running ? <Loader size={14} color="gray" /> : <ListChecks size={15} strokeWidth={1.75} />}
      line={
        <Text inherit truncate>
          {steps.length} steps{failed > 0 && `, ${failed} did not work`}
        </Text>
      }
    >
      <Stack gap="xs" pl="lg">
        {rows}
      </Stack>
    </Row>
  );
}
