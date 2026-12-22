// The sites a connected browser may be used on: each with its reach, when it was last used, and a button that takes it back.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { ConnectionSummary, Grant } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { Button, Field, fieldErrors, FormError, IconButton, Row, TextInput } from "../Form.tsx";

function useSaved() {
  const qc = useQueryClient();
  return (next: ConnectionSummary) => void qc.setQueryData<ConnectionSummary[]>(["connections"], (all) => all?.map((c) => (c.id === next.id ? next : c)));
}

export function SiteList({ connectionId, grants, empty }: { connectionId: string; grants: Grant[]; empty?: string }) {
  const onSuccess = useSaved();
  const remove = useMutation({ mutationFn: (g: Grant) => api.removeSite(connectionId, g.id), onSuccess });
  return (
    <>
      {!grants.length && empty && <p className="mt-1 text-2 text-ink-2">{empty}</p>}
      {grants.map((g) => (
        <Row key={g.id} className="flex-nowrap py-2 last-of-type:border-b-0" aside={<IconButton icon={X} label={`Remove ${g.scope}`} disabled={remove.isPending} onClick={() => remove.mutate(g)} />}>
          <p className="font-mono text-2 break-all text-ink">{g.scope}</p>
          <p className="text-2 break-words text-ink-3">
            {g.task ? (
              <>
                Only in{" "}
                <Link to={`/t/${g.task.id}`} className="underline underline-offset-2">
                  {g.task.title}
                </Link>
              </>
            ) : (
              "Always"
            )}
            {" · "}
            {g.usedAt ? `used ${ago(g.usedAt)}` : "not used yet"}
          </p>
        </Row>
      ))}
      <FormError error={remove.error} />
    </>
  );
}

/** Allows a site always, ahead of a task asking. */
export function AllowSite({ connectionId }: { connectionId: string }) {
  const [site, setSite] = useState("");
  const saved = useSaved();
  const allow = useMutation({ mutationFn: () => api.allowSite(connectionId, site), onSuccess: (c) => (saved(c), setSite("")) });
  const errors = fieldErrors(allow.error, "site");
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        allow.mutate();
      }}
    >
      <div className="min-w-0 flex-1 basis-56">
        <Field label="Always allow a site" error={errors.site}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              invalid={!!errors.site}
              value={site}
              onChange={(e) => setSite(e.target.value)}
              placeholder="mail.example.com"
              inputMode="url"
              autoCapitalize="none"
              mono
            />
          )}
        </Field>
      </div>
      <Button type="submit" disabled={!site.trim() || allow.isPending}>
        Allow
      </Button>
      <FormError error={errors.form} className="w-full" />
    </form>
  );
}
