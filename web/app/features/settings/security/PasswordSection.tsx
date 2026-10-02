import { useEffect, useState } from "react";
import { api, extractError } from "../../../lib/api.ts";
import { FormSection } from "../../../components/FormSection.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Notice } from "../../../components/Notice.tsx";

export function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [overrideActive, setOverrideActive] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    api.auth.status
      .$get()
      .then((res) => res.json())
      .then((data) => setOverrideActive(data.passwordOverrideActive))
      .catch(() => {});
  }, []);

  async function submit() {
    setError("");
    setSuccess(false);
    try {
      const res = await api.auth.password.$post({ json: { currentPassword, newPassword } });
      if (!res.ok) return setError(await extractError(res, "failed to change password"));
      setCurrentPassword("");
      setNewPassword("");
      setSuccess(true);
    } catch {
      setError("failed to change password — check your connection");
    }
  }

  return (
    <FormSection title="Password" error={error}>
      {overrideActive && (
        <Notice variant="warning" className="mb-2">
          CORTEX_PASSWORD_OVERRIDE is set in your environment. It reapplies on every restart, so a change
          here is overwritten the next time the app boots unless you remove it from .env.
        </Notice>
      )}
      <div className="flex max-w-sm flex-col gap-2">
        <Input
          type="password"
          placeholder="Current password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <Input
          type="password"
          placeholder="New password (min. 8 characters)"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        <Button size="sm" onClick={submit} disabled={!currentPassword || !newPassword} className="self-start">
          Change password
        </Button>
        {success && <Notice variant="success">Password changed.</Notice>}
      </div>
    </FormSection>
  );
}
