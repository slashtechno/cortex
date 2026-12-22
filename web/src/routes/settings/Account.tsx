// Settings, Account: change the password (any length; other devices are signed out), passkeys and two-factor sign-in.
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../lib/api.ts";
import { Field, fieldErrors, FormActions, TextInput, FormError } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { TwoFactor } from "../../components/TwoFactor.tsx";
import { Passkeys } from "../../components/Passkeys.tsx";

export function Account() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      if (next !== confirm) throw new ApiError("The two new passwords differ.", 400, "confirm");
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.add({ title: "Password changed", description: "Other devices were signed out." });
    },
  });
  const errors = fieldErrors(save.error, "current", "confirm");

  return (
    <>
      <SectionTitle>Change password</SectionTitle>
      <form
        className="grid max-w-md gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Current password" error={errors.current}>
          {(id, d) => (
            <TextInput id={id} aria-describedby={d} invalid={!!errors.current} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          )}
        </Field>
        <Field label="New password" hint={next && next.length < 12 ? "Short passwords are easier to guess." : undefined}>
          {(id, d) => <TextInput id={id} aria-describedby={d} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
        </Field>
        <Field label="Confirm new password" error={errors.confirm}>
          {(id, d) => <TextInput id={id} aria-describedby={d} invalid={!!errors.confirm} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />}
        </Field>
        <FormError error={errors.form} />
        <FormActions submit="Change password" busy="Changing" pending={save.isPending} disabled={!current || !next || !confirm} note="Signs out every other device." />
      </form>
      <Passkeys />
      <SectionTitle>Two-factor sign-in</SectionTitle>
      <TwoFactor />
    </>
  );
}
