// Adding a calendar by its private .ics link. Read-only.
import { useState } from "react";
import type { ConnectionSummary } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { calendarUrl } from "../../lib/mail.ts";
import { Button, Field, TextInput, errorText } from "../Form.tsx";

export function CalendarForm({ onDone }: { onDone: (c: ConnectionSummary) => void }) {
  const [name, setName] = useState("calendar");
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          onDone(await api.addConnection({ name, url: calendarUrl(link), auth: "none" }));
        } catch (x) {
          setError(errorText(x));
        } finally {
          setBusy(false);
        }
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
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="min-w-0 flex-1 basis-48 text-2 text-ink-3">Cortex reads events. It cannot change the calendar.</p>
        <Button variant="primary" type="submit" disabled={busy || !name || !/^(https?|webcals?):\/\/\S+/i.test(link.trim())}>
          {busy ? "Connecting" : "Add calendar"}
        </Button>
      </div>
    </form>
  );
}
