import type { ReactNode } from "react";
import type { Session } from "../lib/api.ts";
import { when } from "../lib/time.ts";
import { SessionDot, stateOf } from "./session-dot.tsx";
import { Row } from "./ui.tsx";

export const SessionRow = ({ session, right }: { session: Session; right?: ReactNode }) => (
  <Row
    icon={<SessionDot session={session} />}
    title={session.title}
    about={`${stateOf(session).label}, in ${session.box}, ${when(session.updated_at)}`}
    to={`/session/${session.id}`}
    right={right}
  />
);
