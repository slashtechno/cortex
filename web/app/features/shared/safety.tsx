import { Badge } from "../../components/ui/badge.tsx";

/** One vocabulary for tool safety across the Tools page and MCP settings. */
export const SAFETY = {
  safe: { label: "safe", variant: "success" },
  needsApproval: { label: "needs approval", variant: "warning" },
} as const;

export function SafetyBadge({ safe, title, className }: { safe: boolean; title?: string; className?: string }) {
  const s = safe ? SAFETY.safe : SAFETY.needsApproval;
  return (
    <Badge variant={s.variant} title={title} className={className}>
      {s.label}
    </Badge>
  );
}

/** Per-tool trust choices on an MCP server, keyed by the stored trust value. */
export const TRUST_LABEL = {
  sandboxed: "Safe — runs without approval",
  egress: "Needs approval — checked on each call",
} as const;
