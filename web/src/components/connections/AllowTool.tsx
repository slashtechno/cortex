// Confirms Allow for a connection tool that Auto asks before by default, such as sending mail.
import { Confirm } from "../Confirm.tsx";

export const AllowTool = (o: { tool: string; action: string; open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => Promise<void> }) => (
  <Confirm
    open={o.open}
    onOpenChange={o.onOpenChange}
    title="Allow without asking"
    path={o.tool}
    detail="Every task in Auto that has this connection can then use it without asking, scheduled runs too. A page or message it reads could mislead it into doing so."
    action={o.action}
    onConfirm={o.onConfirm}
  />
);
