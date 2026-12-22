// Connecting the user's own browser: install the extension, then click it on this page, where it reads a one-time code.
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PAIR_ATTRIBUTE, type ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { Button, buttonClass, Field, fieldErrors, FormActions, FormError, TextInput, Warning } from "../Form.tsx";
import { Command } from "../CopyButton.tsx";

const EXTENSION = "/cortex-extension.zip";
export const ExtensionLink = ({ children }: { children: ReactNode }) => (
  <a href={EXTENSION} download className="underline underline-offset-2">
    {children}
  </a>
);

/** Whether the extension may connect to this address: encrypted, or this computer. */
const reachable = () => location.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

export function BrowserForm({ onDone, onCancel }: { onDone: (c: ConnectionSummary) => void; onCancel: () => void }) {
  const [name, setName] = useState("my-browser");
  const [expired, setExpired] = useState(false);
  const connections = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const before = useRef<Set<string> | null>(null);
  const start = useMutation({
    mutationFn: () => api.pairBrowser(name),
    onMutate: () => {
      before.current = new Set(connections.data?.map((c) => c.id));
      setExpired(false);
    },
  });
  const code = expired ? null : start.data;

  // The live connection reloads the list once the extension has paired.
  const paired = code && connections.data?.find((c) => c.kind === "browser" && !before.current?.has(c.id));
  useEffect(() => {
    if (paired) onDone(paired);
  }, [paired, onDone]);
  useEffect(() => {
    if (!code) return;
    const t = setTimeout(() => setExpired(true), code.expiresAt - Date.now());
    return () => clearTimeout(t);
  }, [code]);

  const errors = fieldErrors(start.error, "name");
  if (!reachable())
    return (
      <>
        <Warning>This address is not encrypted. Open Cortex over HTTPS, such as its Tailscale address, to connect a browser.</Warning>
        <div className="mt-4 flex justify-end">
          <Button variant="quiet" onClick={onCancel}>
            Close
          </Button>
        </div>
      </>
    );
  if (code)
    return (
      <div className="grid gap-4">
        <div role="status" {...{ [PAIR_ATTRIBUTE]: code.code }}>
          <p className="text-3 font-medium text-ink">Click the Cortex icon in this browser's toolbar</p>
          <p className="mt-1 text-2 text-ink-2">Then press Connect. The icon may be under the puzzle piece.</p>
        </div>
        <div className="flex justify-end">
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    );
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start.mutate();
      }}
    >
      <p className="text-2 text-ink-2">Tasks can use sites you are signed in to, in Chrome or another Chromium browser on a computer. Each site asks first.</p>
      <ol className="grid list-decimal gap-3 pl-5 text-3 text-ink marker:text-ink-3">
        <li>
          Download the extension and unzip it where it can stay.
          <a href={EXTENSION} download className={cn(buttonClass("outline", "sm"), "mt-2 flex w-fit")}>
            <Download size={14} strokeWidth={1.75} aria-hidden /> Download extension
          </a>
        </li>
        <li>
          Open this address and turn on Developer mode.
          <Command className="mt-2">chrome://extensions</Command>
        </li>
        <li>Press Load unpacked and choose the unzipped folder.</li>
      </ol>
      <Field label="Name" error={errors.name}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} mono />}
      </Field>
      {expired && <FormError error="The code expired. Start again." />}
      <FormError error={errors.form} />
      <FormActions submit="Connect" busy="Starting" pending={start.isPending} disabled={!name || !connections.data} onCancel={onCancel} />
    </form>
  );
}
