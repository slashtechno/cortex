import type { Session } from "../lib/api.ts";
import { Dot } from "./ui.tsx";

export const stateOf = (session: Session) =>
  session.waiting
    ? { kind: "needs" as const, label: "Needs you" }
    : session.terminal !== null && session.working
      ? { kind: "busy" as const, label: "Open in a terminal" }
      : session.working
        ? { kind: "busy" as const, label: "Working" }
        : session.failed
          ? { kind: "failed" as const, label: "Stopped by a problem" }
          : session.seen
            ? { kind: "off" as const, label: "Done" }
            : { kind: "new" as const, label: "New result" };

export const SessionDot = ({ session }: { session: Session }) => <Dot {...stateOf(session)} />;
