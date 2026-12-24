import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, loadError } from "../../lib/api.ts";
import { needsHomeScreen, pushSupported, usePush } from "../../lib/push.ts";
import { Button, Row, Switch, FormError } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function Notifications() {
  const qc = useQueryClient();
  const toast = useToast();
  const { state: push, toggle } = usePush();
  const supported = pushSupported();
  const homeScreen = needsHomeScreen();

  // A test the push service refused may have turned this device off, so the switch reads core again.
  const test = useMutation({ mutationFn: api.testPush, onSuccess: () => toast.add({ title: "Test sent" }), onError: () => void qc.invalidateQueries({ queryKey: ["push"] }) });

  return (
    <div>
      <SectionTitle>Notifications</SectionTitle>
      <FormError error={loadError(push)} />
      <Row
        aside={
          <>
            {push.data?.subscribed && (
              <Button size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
                {test.isPending ? "Sending" : "Send a test"}
              </Button>
            )}
            <Switch checked={!!push.data?.subscribed} onChange={(on) => toggle.mutate(on)} disabled={!supported || homeScreen || toggle.isPending || !push.data} label="Notifications on this device" />
          </>
        }
      >
        <p className="text-3 text-ink">Notifications on this device</p>
        <p className="text-2 text-ink-3">Decisions waiting for you, updates from scheduled runs, and failed runs.</p>
        {homeScreen && <p className="mt-1 text-2 text-signal-ink">On iPhone or iPad: Share, Add to Home Screen, then open it from there.</p>}
        {!supported && !homeScreen && <p className="mt-1 text-2 text-signal-ink">This browser does not support notifications.</p>}
      </Row>
      <FormError error={toggle.error ?? test.error} className="mt-2" />
    </div>
  );
}
