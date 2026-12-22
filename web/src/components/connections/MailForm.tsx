// Adding a mail account: provider, address and app password, then a sign-in check that lists the folders to choose from.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { ConnectionSummary, MailboxInfo } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { MAIL_PRESETS, firstChoice, mailUrl } from "../../lib/mail.ts";
import { Field, fieldErrors, FormActions, Select, TextInput, FormError } from "../Form.tsx";
import { LocalSwitch, hostOf } from "./LocalSwitch.tsx";
import { AddressPicker } from "./AddressPicker.tsx";
import { MailboxPicker } from "./MailboxPicker.tsx";

export function MailForm({ onDone, onCancel }: { onDone: (c: ConnectionSummary) => void; onCancel: () => void }) {
  const [provider, setProvider] = useState("gmail");
  const [name, setName] = useState("mail");
  const [user, setUser] = useState("");
  const [pass, setPass] = useState("");
  const [server, setServer] = useState("");
  const [smtp, setSmtp] = useState("");
  const [local, setLocal] = useState(false);
  const [folders, setFolders] = useState<MailboxInfo[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [addresses, setAddresses] = useState<string[]>([]);
  const preset = MAIL_PRESETS.find((p) => p.id === provider)!;
  const host = preset.host || server.trim();
  const url = user.trim() && host ? mailUrl(user, host, preset.host ? preset.smtp : smtp) : "";
  const allowLocal = !preset.host && local && !!hostOf(url);
  const submit = useMutation({
    mutationFn: async () => {
      if (!folders) {
        const { mailboxes } = await api.probeMailboxes({ url, token: pass, ...(allowLocal ? { allowLocal } : {}) });
        setFolders(mailboxes);
        setChosen(firstChoice(mailboxes));
      } else onDone(await api.addConnection({ name, url, auth: "token", token: pass, mailboxes: chosen, addresses, ...(allowLocal ? { allowLocal } : {}) }));
    },
  });
  // Any change to the account means the folders must be read again.
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setFolders(null);
      submit.reset();
    };

  const errors = fieldErrors(submit.error, "name");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <Field label="Provider">{(id) => <Select id={id} value={provider} onChange={edit(setProvider)} options={MAIL_PRESETS.map((p) => ({ value: p.id, label: p.label }))} />}</Field>
        <Field label="Name" error={errors.name}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.name} value={name} onChange={(e) => setName(e.target.value.toLowerCase())} mono />}
        </Field>
      </div>
      {!preset.host && (
        <Field label="IMAP server" hint="Host, with a port if it is not 993.">
          {(id, d) => <TextInput id={id} aria-describedby={d} value={server} onChange={(e) => edit(setServer)(e.target.value)} mono placeholder="imap.example.com" />}
        </Field>
      )}
      {!preset.host && (
        <Field label="SMTP server" hint="For sending. Host, with a port if it is not 587.">
          {(id, d) => <TextInput id={id} aria-describedby={d} value={smtp} onChange={(e) => edit(setSmtp)(e.target.value)} mono placeholder="smtp.example.com" />}
        </Field>
      )}
      <Field label={preset.host ? "Email address" : "User name"}>
        {(id) => (
          <TextInput
            id={id}
            type={preset.host ? "email" : "text"}
            value={user}
            onChange={(e) => edit(setUser)(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder={preset.host ? "you@example.com" : ""}
          />
        )}
      </Field>
      <Field label="App password" hint={preset.hint}>
        {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={pass} onChange={(e) => edit(setPass)(e.target.value)} autoComplete="off" spellCheck={false} />}
      </Field>
      {!preset.host && <LocalSwitch name={name} host={hostOf(url)} checked={allowLocal} onChange={edit(setLocal)} />}
      {folders && <MailboxPicker all={folders} value={chosen} onChange={setChosen} hint={preset.folders} disabled={submit.isPending} />}
      {folders && <AddressPicker value={addresses} onChange={setAddresses} disabled={submit.isPending} />}
      <FormError error={errors.form} />
      <FormActions
        submit={folders ? "Add connection" : "Sign in and list folders"}
        busy={folders ? "Adding" : "Signing in"}
        pending={submit.isPending}
        disabled={!name || !url || !pass}
        onCancel={onCancel}
        note="Sending asks you before every message."
      />
    </form>
  );
}
