// The local network switch: turning it on names the host in a confirmation first.
import { useState } from "react";
import { Confirm } from "../Confirm.tsx";
import { Row, Switch } from "../Form.tsx";

export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : "");

export function LocalSwitch({ name, host, checked, onChange, disabled }: { name: string; host: string; checked: boolean; onChange: (on: boolean) => Promise<void> | void; disabled?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Row
      className="border-b-0 py-0"
      aside={<Switch label="Allow local network address" checked={checked} disabled={disabled || !host} onChange={(on) => (on ? setConfirm(true) : void onChange(false))} />}
    >
      <p className="text-3 text-ink">Allow local network address</p>
      <p className="text-2 text-ink-3">{checked ? `Only ${host} is allowed.` : "For a server on this machine or network."}</p>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Allow a local address?"
        path={host}
        detail={`${name || "This connection"} can reach ${host} only. Other local addresses stay blocked.`}
        action="Allow"
        onConfirm={async () => {
          await onChange(true);
        }}
      />
    </Row>
  );
}
