import { Group, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, ChevronsRight } from "lucide-react";
import { useState } from "react";
import { Empty, IconButton, Loaded } from "../components/ui.tsx";
import { api, type Session, send } from "../lib/api.ts";
import { fileUrl } from "../lib/files.ts";
import { fullTime } from "../lib/time.ts";
import classes from "./chat.module.css";

/** What the agent saw in the box's browser: the newest picture, and the ones before it. */
export function Browser({ session }: { session: Session }) {
  const { id, box } = session;
  const [chosen, setChosen] = useState<number>(); // none means the newest, also when more come
  const seen = useQuery({
    queryKey: ["browser", id],
    queryFn: () => send(api.sessions[":id"].browser.$get({ param: { id } })),
    staleTime: 0,
    refetchInterval: session.working ? 1500 : false,
  });
  return (
    <Loaded query={seen}>
      {({ folder, steps }) => {
        const at = chosen ?? steps.length - 1;
        const step = steps[at];
        if (!step) return <Empty>What the agent does in the box's browser shows here.</Empty>;
        const go = (to: number) => setChosen(to < steps.length - 1 ? to : undefined);
        return (
          <div className={classes.browser}>
            <img src={fileUrl(box, `${folder}/${step.time}.jpg`)} alt={`The page after: ${step.command}`} />
            <Group gap="xs" wrap="nowrap">
              <IconButton icon={ChevronLeft} label="Before" onClick={() => go(at - 1)} disabled={at === 0} />
              <IconButton
                icon={ChevronRight}
                label="After"
                onClick={() => go(at + 1)}
                disabled={at === steps.length - 1}
              />
              <Text size="sm" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                {at + 1} of {steps.length}
              </Text>
              <Text size="sm" truncate flex={1} title={fullTime(step.time)} className={classes.command}>
                {step.command}
              </Text>
              {chosen !== undefined && (
                <IconButton icon={ChevronsRight} label="Newest" onClick={() => setChosen(undefined)} />
              )}
            </Group>
          </div>
        );
      }}
    </Loaded>
  );
}
