// Adding a calendar by its private .ics link. Read-only.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { calendarUrl } from "../../lib/mail.ts";
import { Button, Field, TextInput, FormError } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";

const CALENDAR_SCHEMES = new Set(["http:", "https:", "webcal:", "webcals:"]);
const isCalendarLink = (v: string) => URL.canParse(v.trim()) && CALENDAR_SCHEMES.has(new URL(v.trim()).protocol) && !!new URL(v.trim()).host;

export function CalendarForm({ onDone }: { onDone: (c: ConnectionSummary) => void }) {
  const [name, setName] = useState("calendar");
  const [link, setLink] = useState("");
  const [local, setLocal] = useState(false);
  const submit = useMutation({
    mutationFn: async () => {
      onDone(await api.addConnection({ name, url: calendarUrl(link), auth: "none", ...(local ? { allowLocal: true } : {}) }));
    },
  });
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <Field label="Name">
        {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} className="font-mono text-2" spellCheck={false} autoComplete="off" />}
      </Field>
      <Field label="Calendar link (.ics)" hint="Google: Settings, your calendar, Secret address in iCal format.">
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            type="password"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            inputMode="url"
            className="font-mono text-2"
            spellCheck={false}
            autoComplete="off"
          />
        )}
      </Field>
      <LocalSwitch name={name} host={hostOf(link.trim())} checked={local && !!hostOf(link.trim())} onChange={setLocal} />
      <FormError error={submit.error} />
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="min-w-0 flex-1 basis-48 text-2 text-ink-3">Cortex reads events. It cannot change the calendar.</p>
        <Button variant="primary" type="submit" disabled={submit.isPending || !name || !isCalendarLink(link)}>
          {submit.isPending ? "Connecting" : "Add calendar"}
        </Button>
      </div>
    </form>
  );
}
