import type { Session } from "../lib/api.ts";
import { Dot } from "./ui.tsx";

/** It works, or something it started does. */
export const isBusy = ({ state }: Session) => state === "working" || state === "background";

export const stateOf = (session: Session) =>
  session.waiting
    ? { kind: "needs" as const, label: "Needs you" }
    : session.state === "working"
      ? { kind: "busy" as const, label: "Working" }
      : session.failed
        ? { kind: "failed" as const, label: "Stopped by a problem" }
        : !session.seen
          ? { kind: "new" as const, label: "New result" }
          : session.state === "background"
            ? { kind: "busy" as const, label: "Running in the background" }
            : { kind: "off" as const, label: "Done" };

export const SessionDot = ({ session }: { session: Session }) => <Dot {...stateOf(session)} />;

/** Waits for an answer, or for somebody to look at what went wrong. */
export const needsUser = (session: Session) => ["needs", "failed"].includes(stateOf(session).kind);
