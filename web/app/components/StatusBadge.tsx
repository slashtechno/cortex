import { Badge } from "./ui/badge.tsx";

const VARIANT_BY_STATUS: Record<string, "default" | "success" | "warning" | "danger" | "accent"> = {
  IDLE: "default",
  RUNNING: "accent",
  WAITING_FOR_CONFIRMATION: "warning",
  PAUSED: "warning",
  FINISHED: "success",
  ERROR: "danger",
};

// Single source of truth for status → color, used everywhere a session
// status is shown (chat header, settings) so they can never drift apart.
export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={VARIANT_BY_STATUS[status] ?? "default"}>{status}</Badge>;
}
