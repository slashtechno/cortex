// "Keep as app" on a running job's port: names the app, which then restarts when it exits or the box restarts.
import slugify from "@sindresorhus/slugify";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { api, ApiError } from "../lib/api.ts";
import { loopback } from "../lib/ports.ts";
import { Button, Dialog, Field, FormActions, TextInput, FormError } from "./Form.tsx";

/** A hostname label from a title: lowercase letters, digits and dashes, at most 30. */
const suggest = (title: string) => slugify(title).slice(0, 30).split("-").filter(Boolean).join("-");

export function OpenAsApp({ jobId, port, address, title }: { jobId: string; port: number; address: string; title: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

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
        size="sm"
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
          <Field label="Name" error={error.name} hint="Up to 40 lowercase letters, digits and dashes.">
            {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!error.name} value={name} onChange={(e) => setName(e.target.value)} mono />}
          </Field>
          <p className="text-2 text-ink-2">It restarts if it exits, until you stop or delete it.</p>
          {loopback({ address }) && <p className="text-2 text-signal-ink">It listens on {address} only; listen on 0.0.0.0 to be reachable.</p>}
          <FormError error={error.form} />
          <FormActions submit="Keep as app" busy="Saving" pending={save.isPending} disabled={!name} onCancel={() => setOpen(false)} />
        </form>
      </Dialog>
    </>
  );
}
