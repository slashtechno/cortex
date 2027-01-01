import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import boxClasses from "../box/box.module.css";
import { shortPath } from "../box/choose-folder.tsx";
import { Empty, IconButton, Loaded, Section, Waiting } from "../components/ui.tsx";
import { api, type Session, send } from "../lib/api.ts";

const PatchView = lazy(() => import("./patch-view.tsx"));

/** What is different in the session's folder since the session began. */
export function Changes({ session }: { session: Session }) {
  const changes = useQuery({
    queryKey: ["changes", session.id, session.box],
    queryFn: () => send(api.sessions[":id"].changes.$get({ param: { id: session.id } })),
    staleTime: 0,
  });
  const { refetch } = changes;
  // Looks again when the agent starts or stops.
  useEffect(() => {
    refetch();
  }, [session.working, refetch]);
  return (
    <div className={boxClasses.padded}>
      <Section
        title="Changes"
        about={`In ${shortPath(session.folder)}, since this session began.`}
        action={
          <IconButton
            icon={RefreshCw}
            label="Look again"
            onClick={() => refetch()}
            loading={changes.isFetching}
          />
        }
      >
        <Loaded query={changes}>
          {({ diff }) =>
            diff ? (
              <Suspense fallback={<Waiting />}>
                <PatchView patch={diff} />
              </Suspense>
            ) : (
              <Empty>No files have changed.</Empty>
            )
          }
        </Loaded>
      </Section>
    </div>
  );
}
