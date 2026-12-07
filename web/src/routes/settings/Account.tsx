// Settings, Account: change the password (any length; other devices are signed out), passkeys and two-factor sign-in.
import { useState } from "react";
import { api, ApiError } from "../../lib/api.ts";
import { Button, Field, TextInput, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";
import { TwoFactor } from "../../components/TwoFactor.tsx";
import { Passkeys } from "../../components/Passkeys.tsx";

export function Account() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ current?: string; confirm?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    if (next !== confirm) return setErrors({ confirm: "The two new passwords differ." });
    setBusy(true);
    setErrors({});
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setConfirm("");
      toast.add({ title: "Password changed", description: "Other devices were signed out." });
    } catch (e) {
      setErrors(e instanceof ApiError && e.field === "current" ? { current: e.message } : { form: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SectionTitle>change password</SectionTitle>
      <form
        className="grid max-w-md gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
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
        {errors.form && (
          <p role="alert" className="text-2 text-fail">
            {errors.form}
          </p>
        )}
        <div>
          <Button variant="primary" type="submit" disabled={busy || !current || !next || !confirm}>
            {busy ? "Changing" : "Change password"}
          </Button>
        </div>
        <p className="text-2 text-ink-3">Signs out every other device.</p>
      </form>
      <SectionTitle>passkeys</SectionTitle>
      <Passkeys />
      <SectionTitle>two-factor sign-in</SectionTitle>
      <TwoFactor />
    </>
  );
}
