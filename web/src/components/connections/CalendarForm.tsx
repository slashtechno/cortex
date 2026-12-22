// Adding a calendar by its private .ics link. Read-only.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { calendarUrl } from "../../lib/mail.ts";
import { Field, fieldErrors, FormActions, TextInput, FormError } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";

const CALENDAR_SCHEMES = new Set(["http:", "https:", "webcal:", "webcals:"]);
const isCalendarLink = (v: string) => URL.canParse(v.trim()) && CALENDAR_SCHEMES.has(new URL(v.trim()).protocol) && !!new URL(v.trim()).host;

export function CalendarForm({ onDone, onCancel }: { onDone: (c: ConnectionSummary) => void; onCancel: () => void }) {
  const [name, setName] = useState("calendar");
  const [link, setLink] = useState("");
  const [local, setLocal] = useState(false);
  const submit = useMutation({
    mutationFn: async () => {
      onDone(await api.addConnection({ name, url: calendarUrl(link), auth: "none", ...(local ? { allowLocal: true } : {}) }));
    },
  });
  const errors = fieldErrors(submit.error, "name", "url");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <Field label="Name" error={errors.name}>
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} mono />}
      </Field>
      <Field label="Calendar link (.ics)" error={errors.url} hint="Google: Settings, your calendar, Secret address in iCal format.">
        {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.url} type="password" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" mono />}
      </Field>
      <LocalSwitch name={name} host={hostOf(link.trim())} checked={local && !!hostOf(link.trim())} onChange={setLocal} />
      <FormError error={errors.form} />
      <FormActions
        submit="Add calendar"
        busy="Connecting"
        pending={submit.isPending}
        disabled={!name || !isCalendarLink(link)}
        onCancel={onCancel}
        note="Cortex reads events. It cannot change the calendar."
      />
    </form>
  );
}
