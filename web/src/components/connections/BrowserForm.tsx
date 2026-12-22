// Connecting the user's own browser: install the extension, then click it on this page, which offers it the name.
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CONNECT_ATTRIBUTE, CONNECTION_ATTRIBUTE, CONNECTION_NAME, LINK_VERSION, VERSION_ATTRIBUTE, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { errorText } from "../../lib/format.ts";
import { Button, buttonClass, Field, FormError, TextInput, Warning } from "../Form.tsx";
import { Command } from "../CopyButton.tsx";

const EXTENSION = "/cortex-extension.zip";
export const ExtensionLink = ({ children }: { children: ReactNode }) => (
  <a href={EXTENSION} download className="underline underline-offset-2">
    {children}
  </a>
);

/** Whether the extension may connect to this address: encrypted, or this computer. */
const reachable = () => location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

/** `again`: the browser to connect again, as after its extension was reinstalled; otherwise a new one. */
export function BrowserForm({ again, onDone, onCancel }: { again?: ConnectionSummary; onDone: (c: ConnectionSummary) => void; onCancel: () => void }) {
  const [name, setName] = useState(again?.name ?? "my-browser");
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const before = useRef<Set<string> | null>(null);

  // The live stream reloads the list once the extension has connected.
  useEffect(() => {
    if (!connections.data) return;
    // One to connect again counts once it is online.
    const there = connections.data.filter((c) => c.kind === "browser" && (c.id !== again?.id || c.link?.online));
    before.current ??= new Set(there.map((c) => c.id));
    const added = there.find((c) => !before.current!.has(c.id));
    if (!added) return;
    // Once: the dialog renders again as it closes.
    before.current.add(added.id);
    onDone(added);
  }, [connections.data, onDone, again?.id]);

  const close = (
    <div className="flex justify-end">
      <Button variant="quiet" onClick={onCancel}>
        Close
      </Button>
    </div>
  );
  if (!reachable())
    return (
      <div className="grid gap-4">
        <Warning>This address is not encrypted. Open Cortex over HTTPS, such as its Tailscale address, to connect a browser.</Warning>
        {close}
      </div>
    );
  const valid = CONNECTION_NAME.test(name);
  return (
    <div className="grid gap-4" {...{ [VERSION_ATTRIBUTE]: LINK_VERSION }} {...(valid ? { [CONNECT_ATTRIBUTE]: name } : {})} {...(again ? { [CONNECTION_ATTRIBUTE]: again.id } : {})}>
      {again ? (
        <p className="text-2 text-ink-2">Open this page in that browser. Its tasks and schedules stay as they are, but you allow its sites again.</p>
      ) : (
        <>
          <p className="text-2 text-ink-2">Tasks can use sites you are signed in to, in Chrome or another Chromium browser on a computer. Each site asks first.</p>
          <Field label="Name" error={valid ? undefined : "Use lowercase letters, digits, - or _, starting with a letter (at most 24)."}>
            {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!valid} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} mono />}
          </Field>
        </>
      )}
      <ol className="grid list-decimal gap-3 pl-5 text-3 text-ink marker:text-ink-3">
        <li>
          Download the extension and unzip it where it can stay.
          <a href={EXTENSION} download className={cn(buttonClass("outline", "sm"), "mt-2 flex w-fit")}>
            <Download size={14} strokeWidth={1.75} aria-hidden /> Download extension
          </a>
          <p className="mt-1 text-2 text-ink-2">Already installed? Replace its folder with this one, then press Reload in chrome://extensions.</p>
        </li>
        <li>
          Open this address and turn on Developer mode.
          <Command className="mt-2">chrome://extensions</Command>
        </li>
        <li>Press Load unpacked and choose the unzipped folder.</li>
        <li>
          Back on this page, click the Cortex icon in the toolbar and press Connect.
          <p className="mt-1 text-2 text-ink-2">The icon may be under the puzzle piece. Chrome asks to allow this address.</p>
        </li>
      </ol>
      <p className="text-2 text-ink-2">Keep Cortex open in a tab there while tasks use the browser.</p>
      <FormError error={connections.error ? errorText(connections.error) : undefined} />
      {close}
    </div>
  );
}
