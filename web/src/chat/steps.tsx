import { Loader, Stack, Text } from "@mantine/core";
import { ListChecks } from "lucide-react";
import { useState } from "react";
import type { Item } from "../../../server/sessions/items.ts";
import type { Session } from "../lib/api.ts";
import { ChatItem, Row } from "./items.tsx";

/** An approval or a question that the user has not answered. */
export const waits = ({ type, data }: Item) =>
  (type === "approval" || type === "question") && data.answer === "waiting";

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

/** Where the agent is now: the last of them, or what led to the questions that wait at the end. */
export const currentOf = (groups: (Item | Item[])[]) =>
  groups.findLastIndex((group) => Array.isArray(group) || !waits(group));

/** Steps and thoughts in a row: all of them while the agent is at it, and then one line that opens. */
export function Steps({ items, session, live }: { items: Item[]; session: Session; live: boolean }) {
  const [reading, setReading] = useState(false); // or what the user opened would close when the agent goes on
  const rows = items.map((item) => <ChatItem key={item.id} item={item} session={session} last={false} />);
  const steps = items.flatMap((item) => (item.type === "step" ? [item.data] : []));
  if (live || reading || steps.length < 2)
    return (
      <Stack gap="md" onClick={() => setReading(true)}>
        {rows}
      </Stack>
    );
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
