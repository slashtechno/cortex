import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { needsHomeScreen, pushSupported, subscribe, unsubscribe } from "../../lib/push.ts";
import { Button, Row, Switch, FormError } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

export function Notifications() {
  const qc = useQueryClient();
  const toast = useToast();
  const push = useQuery({ queryKey: ["push"], queryFn: api.push });
  const supported = pushSupported();
  const homeScreen = needsHomeScreen();

  const toggle = useMutation({
    mutationFn: ({ on, key }: { on: boolean; key: string }) => (on ? subscribe(key) : unsubscribe()),
    onSuccess: (state) => qc.setQueryData(["push"], state),
  });
  const test = useMutation({ mutationFn: api.testPush, onSuccess: () => toast.add({ title: "Test sent" }) });

  return (
    <div>
      <SectionTitle>Notifications</SectionTitle>
      <FormError error={push.error} />
      <Row
        aside={
          <>
            {push.data?.subscribed && <Button onClick={() => test.mutate()}>Send a test</Button>}
            <Switch
              checked={!!push.data?.subscribed}
              onChange={(on) => push.data && toggle.mutate({ on, key: push.data.publicKey })}
              disabled={!supported || homeScreen || toggle.isPending || !push.data}
              label="Notifications on this device"
            />
          </>
        }
      >
        <p className="text-3 text-ink">Notifications on this device</p>
        <p className="text-2 text-ink-3">Approvals, staged actions, posts that notify, and runs that end off screen.</p>
        {homeScreen && <p className="mt-1 text-2 text-signal-ink">On iPhone or iPad: Share, Add to Home Screen, then open it from there.</p>}
        {!supported && !homeScreen && <p className="mt-1 text-2 text-signal-ink">This browser does not support notifications.</p>}
      </Row>
      <FormError error={toggle.error ?? test.error} className="mt-2" />
    </div>
  );
}
