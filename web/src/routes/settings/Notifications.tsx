// Notifications on this device, a test, and quiet hours, which hold posts, pushes and wakes until they end.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PushState } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { browserZone } from "../../lib/time.ts";
import { needsHomeScreen, pushSupported, subscribe, unsubscribe } from "../../lib/push.ts";
import { Button, Field, Row, Switch, TextInput, errorText } from "../../components/Form.tsx";
import { SectionTitle } from "../../components/Page.tsx";
import { useToast } from "../../components/Toaster.tsx";

function Quiet({ state }: { state: PushState }) {
  const qc = useQueryClient();
  const [on, setOn] = useState(!!state.quiet);
  const [start, setStart] = useState(state.quiet?.start ?? "22:00");
  const [end, setEnd] = useState(state.quiet?.end ?? "07:00");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const zone = browserZone();

  async function save(next: boolean) {
    setError(null);
    setSaved(false);
    try {
      qc.setQueryData(["push"], await api.setQuiet(next ? { start, end } : null, zone));
      void qc.invalidateQueries({ queryKey: ["updates"] });
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <>
      <SectionTitle>quiet hours</SectionTitle>
      <Row aside={<Switch checked={on} onChange={(v) => (setOn(v), void save(v))} label="Quiet hours" />}>
        <p className="text-3 text-ink">Quiet hours</p>
        <p className="text-2 text-ink-3">Watches and routines wait, and notifications are held. When they end, one notification sums up what waited.</p>
      </Row>
      {on && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
          className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[9rem_9rem_auto] sm:items-end"
        >
          <Field label="From">{(id) => <TextInput id={id} type="time" value={start} onChange={(e) => setStart(e.target.value)} required />}</Field>
          <Field label="Until">{(id) => <TextInput id={id} type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />}</Field>
          <Button type="submit" className="col-span-2 sm:col-span-1">
            Save
          </Button>
        </form>
      )}
      <p className="mt-2 font-mono text-1 text-ink-3">
        time zone · {state.timeZone ?? zone}
        {state.timeZone && state.timeZone !== zone && <span> · this device is in {zone}</span>}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      {saved && !error && (
        <p role="status" className="mt-2 text-2 text-ok">
          Saved
        </p>
      )}
    </>
  );
}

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
      <SectionTitle>this device</SectionTitle>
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
        <p className="text-2 text-ink-3">For calls waiting for you, staged actions and posts that notify. A call's notification clears on every device once it is handled.</p>
        {homeScreen && <p className="mt-1 text-2 text-signal-ink">On iPhone and iPad, add Cortex to the Home Screen from the Share menu, then open it from there to turn notifications on.</p>}
        {!supported && !homeScreen && <p className="mt-1 text-2 text-signal-ink">This browser does not support notifications.</p>}
      </Row>
      {error && (
        <p role="alert" className="mt-2 text-2 text-fail">
          {error}
        </p>
      )}
      {push.data && <Quiet state={push.data} />}
    </div>
  );
}
