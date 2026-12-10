// "Keep as app" on a running job's port: names the app, which then restarts when it exits or the box restarts.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { api, ApiError } from "../lib/api.ts";
import { Button, Dialog, Field, TextInput, FormError } from "./Form.tsx";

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
  const loopback = address.startsWith("127.") || address === "[::1]";

  const save = useMutation({
    mutationFn: async () => {
      const apps = await api.markApp(jobId, { name, port });
      await qc.invalidateQueries({ queryKey: ["activity"] });
      qc.setQueryData(["apps"], apps);
      setOpen(false);
    },
  });
  const e = save.error;
  const error = !e ? {} : e instanceof ApiError && e.status === 400 ? { name: e.message } : { form: e };

  return (
    <>
      <Button
        variant="quiet"
        className="h-8 text-2"
        onClick={() => {
          setName(suggest(title) || "app");
          save.reset();
          setOpen(true);
        }}
      >
        <AppWindow size={14} strokeWidth={1.75} aria-hidden /> Keep as app
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={`Keep port ${port} as an app`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" error={error.name} hint="Lowercase letters, digits and dashes.">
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
          <p className="text-2 text-ink-2">It restarts if it exits, and stops after the time set in Settings, Limits.</p>
          {loopback && <p className="text-2 text-signal-ink">It listens on {address} only; listen on 0.0.0.0 to be reachable.</p>}
          <FormError error={error.form} />
          <div className="flex justify-end gap-2">
            <Button variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={save.isPending || !name}>
              {save.isPending ? "Saving" : "Keep as app"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
