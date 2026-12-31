import type { Session } from "../lib/api.ts";
import { Dot } from "./ui.tsx";

export const stateOf = (session: Session) =>
  session.waiting
    ? { kind: "needs" as const, label: "Needs you" }
    : session.working
      ? { kind: "busy" as const, label: "Working" }
      : session.seen
        ? { kind: "off" as const, label: "Done" }
        : { kind: "new" as const, label: "New result" };

export const SessionDot = ({ session }: { session: Session }) => <Dot {...stateOf(session)} />;
