import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** One row of a panel list: an icon and name that open the item, a muted hint, and actions on the right. */
export function PanelRow({ icon: Icon, name, hint, badge, onOpen, children }: { icon: LucideIcon; name: string; hint?: string; badge?: ReactNode; onOpen: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-center gap-1 rounded-md hover:bg-muted">
      <button type="button" onClick={onOpen} className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {hint && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{hint}</span>}
        {badge}
      </button>
      {children && <div className="flex shrink-0 items-center pr-1">{children}</div>}
    </div>
  );
}
