// Signing in again for one change: the password, and a code when two-factor asks for one.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Field, fieldErrors, FormActions, FormError, TextInput } from "./Form.tsx";

/** The password, and a code when `needsCode`, for a change that must not come from a borrowed signed-in browser. */
export function ReauthForm({
  needsCode,
  verb,
  busyVerb,
  onSubmit,
  onCancel,
}: {
  needsCode: boolean;
  verb: string;
  busyVerb: string;
  onSubmit: (password: string, code?: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const submit = useMutation({ mutationFn: () => onSubmit(password, needsCode ? code : undefined) });
  const errors = fieldErrors(submit.error, "password", "code");
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
    >
      <Field label="Password" error={errors.password}>
        {(id, d) => (
          <TextInput
            id={id}
            aria-describedby={d}
            invalid={!!errors.password}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      {needsCode && (
        <Field label="Code" error={errors.code} hint="From the authenticator app, or a recovery code.">
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.code} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} mono />}
        </Field>
      )}
      <FormError error={errors.form} />
      <FormActions submit={verb} busy={busyVerb} pending={submit.isPending} disabled={!password || (needsCode && !code)} onCancel={onCancel} />
    </form>
  );
}
