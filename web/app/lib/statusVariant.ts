import type { VariantProps } from "class-variance-authority";
import type { badgeVariants } from "../components/ui/badge.tsx";

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

/** Jobs and skills share the proposed/approved/deactivated lifecycle. */
export const LIFECYCLE_VARIANT: Record<string, BadgeVariant> = {
  approved: "success",
  proposed: "warning",
  deactivated: "default",
};

export const SESSION_STATUS_VARIANT: Record<string, BadgeVariant> = {
  IDLE: "default",
  RUNNING: "accent",
  WAITING_FOR_CONFIRMATION: "warning",
  FINISHED: "success",
  ERROR: "destructive",
};
