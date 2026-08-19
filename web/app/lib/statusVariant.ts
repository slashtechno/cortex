import type { VariantProps } from "class-variance-authority";
import type { badgeVariants } from "../components/ui/badge.tsx";

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

// Shared by schedule.tsx and skills.tsx — both jobs and skills use the same
// proposed/approved/deactivated lifecycle. Typed against Badge's actual
// variant union so an unhandled status falls back to `default` explicitly,
// not silently.
export const STATUS_VARIANT: Record<string, BadgeVariant> = {
  approved: "success",
  proposed: "warning",
  deactivated: "default",
};
