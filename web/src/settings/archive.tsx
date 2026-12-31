import { Button } from "@mantine/core";
import { SessionRow } from "../components/session-row.tsx";
import { Empty, Loaded, Rows, Section } from "../components/ui.tsx";
import { api, send, useAction, useSessions } from "../lib/api.ts";

export function ArchiveSettings() {
  const sessions = useSessions();
  const restore = useAction((id: string) =>
    send(api.sessions[":id"].archive.$post({ param: { id }, json: { archived: false } })),
  );
  return (
    <Section title="Archived sessions" about="Writing in one brings it back.">
      <Loaded query={sessions}>
        {(all) => {
          const archived = all.filter((session) => session.archived);
          if (archived.length === 0) return <Empty>Nothing is archived.</Empty>;
          return (
            <Rows>
              {archived.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  right={<Button onClick={() => restore.mutate(session.id)}>Restore</Button>}
                />
              ))}
            </Rows>
          );
        }}
      </Loaded>
    </Section>
  );
}
