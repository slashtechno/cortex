import type { ComponentType, ReactNode } from "react";

/** `action` is the clear next step: a button or link. */
export function EmptyState({
  title,
  icon: Icon,
  children,
  action,
}: {
  title: string;
  icon?: ComponentType<{ className?: string }>;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-12 text-center">
      {Icon && <Icon className="size-8 text-muted-foreground" />}
      <h3 className="font-medium">{title}</h3>
      {children && <div className="max-w-sm text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
