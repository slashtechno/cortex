// "Open as app" on a running job's port: names the app, which then restarts with the box and has its own address.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { api, ApiError } from "../lib/api.ts";
import { Button, Dialog, Field, TextInput, errorText } from "./Form.tsx";

/** A hostname label from a title: lowercase letters, digits and dashes. */
const suggest = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/, "");

export function OpenAsApp({ jobId, port, address, title }: { jobId: string; port: number; address: string; title: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<{ name?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const loopback = address === "127.0.0.1" || address === "::1";

  async function save() {
    setBusy(true);
    setError({});
    try {
      const apps = await api.markApp(jobId, { name, port });
      await qc.invalidateQueries({ queryKey: ["activity"] });
      qc.setQueryData(["apps"], apps);
      setOpen(false);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 400 ? { name: e.message } : { form: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="quiet"
        className="h-8 text-2"
        onClick={() => {
          setName(suggest(title) || "app");
          setError({});
          setOpen(true);
        }}
      >
        <AppWindow size={14} strokeWidth={1.75} aria-hidden /> Open as app
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={`Open port ${port} as an app`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="Name" error={error.name} hint="Lowercase letters, digits and dashes. It becomes the first part of the app's address.">
            {(id, d) => (
              <TextInput
                id={id}
                aria-describedby={d}
                invalid={!!error.name}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-2"
              />
            )}
          </Field>
          <p className="text-2 text-ink-2">An app restarts when it exits or the box restarts, and stops after the time set in Settings, Limits. Opening it signs this browser in to it alone.</p>
          {loopback && <p className="text-2 text-signal-ink">It listens on {address} only. Under Docker the gateway reaches servers listening on 0.0.0.0.</p>}
          {error.form && (
            <p role="alert" className="text-2 text-fail">
              {error.form}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={busy || !name}>
              {busy ? "Saving" : "Keep as app"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
