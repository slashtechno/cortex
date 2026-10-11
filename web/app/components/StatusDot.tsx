import type { SessionStatus } from "@cortex/shared";
import { statusLook } from "../lib/status.ts";
import { Dot } from "./Dot.tsx";

/** A chat's state as a dot: coloured by status, pulsing while it works or waits. */
export function StatusDot({ status, className }: { status: SessionStatus; className?: string }) {
  const look = statusLook(status);
  return <Dot color={look.dot} pulse={look.ring} label={look.label} className={className} />;
}
