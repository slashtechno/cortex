// The one popup menu style, shared by the task, project and file menus.
import type { ReactNode } from "react";
import { Menu as Base } from "@base-ui/react/menu";
import { Ellipsis } from "lucide-react";

const base = "flex h-[var(--row)] cursor-default items-center gap-2.5 rounded-1 px-2.5 text-3 outline-none select-none data-[highlighted]:bg-ink-wash data-[disabled]:text-ink-3";
export const menuItem = `${base} text-ink`;
export const menuDanger = `${base} text-fail`;
export const popup =
  "max-h-[var(--available-height)] min-w-48 overflow-y-auto origin-[var(--transform-origin)] rounded-2 border border-rule-strong bg-raised p-1 shadow-float outline-none transition-[opacity,scale] duration-[var(--dur-fast)] ease-[var(--ease-out)] data-[ending-style]:scale-96 data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--dur-instant)] data-[starting-style]:scale-96 data-[starting-style]:opacity-0";

export function MenuButton({ label, size = "md", children }: { label: string; size?: "sm" | "md"; children: ReactNode }) {
  return (
    <Base.Root>
      <Base.Trigger aria-label={label} className={`press inline-flex shrink-0 items-center justify-center rounded-1 text-ink-2 data-[popup-open]:bg-ink-wash ${size === "sm" ? "size-7" : "size-9"}`}>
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

/** A nested menu, such as "Move to". */
export function SubMenu({ label, icon, children }: { label: string; icon: ReactNode; children: ReactNode }) {
  return (
    <Base.SubmenuRoot>
      <Base.SubmenuTrigger className={menuItem}>
        {icon} {label}
      </Base.SubmenuTrigger>
      <Base.Portal>
        <Base.Positioner sideOffset={4} alignOffset={-4} className="z-40 outline-none">
          <Base.Popup className={popup}>{children}</Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.SubmenuRoot>
  );
}

export const MenuItem = Base.Item;
export const MenuSeparator = () => <Base.Separator className="mx-1 my-1 h-px bg-rule" />;
export const MenuGroupLabel = ({ children }: { children: ReactNode }) => <div className="px-2.5 pt-1.5 pb-1 font-mono text-1 text-ink-3">{children}</div>;
