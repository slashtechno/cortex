// Notifications on this device and a test.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { browserZone } from "../../lib/time.ts";
import { needsHomeScreen, pushSupported, subscribe, unsubscribe } from "../../lib/push.ts";
import { Button, Row, Switch, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function Notifications() {
  const qc = useQueryClient();
  const toast = useToast();
  const push = useQuery({ queryKey: ["push"], queryFn: api.push });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = pushSupported();
  const homeScreen = needsHomeScreen();

  async function toggle(on: boolean) {
    if (!push.data) return;
    setBusy(true);
    setError(null);
    try {
      qc.setQueryData(["push"], on ? await subscribe(push.data.publicKey) : await unsubscribe());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SectionTitle>notifications</SectionTitle>
      {push.error && (
        <p role="alert" className="text-2 text-fail">
          {push.error.message}
        </p>
      )}
      <Row
        aside={
          <>
            {push.data?.subscribed && (
              <Button
                onClick={() =>
                  void api.testPush().then(
                    () => toast.add({ title: "Test sent" }),
                    (e) => setError(errorText(e)),
                  )
                }
              >
                Send a test
              </Button>
            )}
            <Switch checked={!!push.data?.subscribed} onChange={(v) => void toggle(v)} disabled={!supported || homeScreen || busy || !push.data} label="Notifications on this device" />
          </>
        }
      >
        <p className="text-3 text-ink">Notifications on this device</p>
        <p className="text-2 text-ink-3">Approvals, staged actions and posts that notify.</p>
        {homeScreen && <p className="mt-1 text-2 text-signal-ink">On iPhone or iPad: Share, Add to Home Screen, then open it from there.</p>}
        {!supported && !homeScreen && <p className="mt-1 text-2 text-signal-ink">This browser does not support notifications.</p>}
      </Row>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      {push.data && <p className="mt-4 font-mono text-1 text-ink-3">time zone · {push.data.timeZone ?? browserZone()}</p>}
    </div>
  );
}
