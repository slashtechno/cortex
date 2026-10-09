import type { SessionStatus } from "@cortex/shared";

/** How a chat's state is drawn: a label, a dot colour, and whether the dot pulses. State is never a fill. */
export function statusLook(status: SessionStatus): { label: string; dot: string; ring: boolean } {
  switch (status) {
    case "RUNNING":
      return { label: "Working", dot: "bg-running", ring: true };
    case "WAITING_FOR_CONFIRMATION":
      return { label: "Needs approval", dot: "bg-warning", ring: true };
    case "FINISHED":
      return { label: "Done", dot: "bg-success", ring: false };
    case "ERROR":
      return { label: "Error", dot: "bg-destructive", ring: false };
    default:
      return { label: "New", dot: "bg-muted-foreground/50", ring: false };
  }
}
