// The one popup menu style, shared by the task, project and file menus.
import type { ReactNode } from "react";
import { Menu as Base } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { popupClass } from "../lib/control.ts";

const base = "flex h-[var(--row)] cursor-default items-center gap-2.5 rounded-1 px-2.5 text-3 outline-none select-none data-[highlighted]:bg-ink-wash data-[disabled]:text-ink-3";
export const menuItem = `${base} text-ink`;
export const menuDanger = `${base} text-fail`;
const popup = cn(popupClass, "max-h-[var(--available-height)] min-w-48 overflow-y-auto p-1");

export function MenuButton({ label, size = "md", children }: { label: string; size?: "sm" | "md"; children: ReactNode }) {
  return (
    <Base.Root>
      <Base.Trigger
        aria-label={label}
        className={`press hit inline-flex shrink-0 items-center justify-center rounded-1 text-ink-2 data-[popup-open]:bg-ink-wash ${size === "sm" ? "size-7" : "size-9"}`}
      >
        <Ellipsis size={size === "sm" ? 16 : 18} strokeWidth={1.75} aria-hidden />
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner sideOffset={4} align="end" className="z-40 outline-none">
          <Base.Popup className={popup}>{children}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export const MenuItem = Base.Item;
export const MenuSeparator = () => <Base.Separator className="mx-1 my-1 h-px bg-rule" />;
export const MenuGroupLabel = ({ children }: { children: ReactNode }) => <div className="px-2.5 pt-1.5 pb-1 text-1 font-medium text-ink-3">{children}</div>;
