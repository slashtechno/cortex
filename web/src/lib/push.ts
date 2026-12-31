import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router";
import { api, send, useAction } from "./api.ts";

/** Safari on a phone only has these for an app on the home screen. */
export const canNotify = "serviceWorker" in navigator && "PushManager" in window;

const worker = () => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready);

/** Whether this browser gets notifications, and a way to change it. */
export function usePush() {
  const queries = useQueryClient();
  const state = useQuery({
    queryKey: ["push"],
    queryFn: async () => {
      const { on, key } = await send(api.push.$get());
      const subscription = await (await worker()).pushManager.getSubscription();
      return { key, on: on && subscription !== null };
    },
    enabled: canNotify,
  });
  const change = useAction(
    async (on: boolean) => {
      const { pushManager } = await worker();
      await (await pushManager.getSubscription())?.unsubscribe();
      if (!on) return send(api.push.$delete());
      if ((await Notification.requestPermission()) !== "granted")
        throw new Error(
          "This browser does not allow notifications from Cortex. Allow them in its site settings.",
        );
      const made = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: state.data!.key,
      });
      return send(
        api.push.$put({
          json: made.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } },
        }),
      );
    },
    { onSuccess: () => queries.invalidateQueries({ queryKey: ["push"] }), shown: true },
  );
  return { state, change };
}

/** Goes to the session of a notification that was tapped. */
export function useOpenedNotification() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!canNotify) return;
    const go = ({ data }: MessageEvent) => data.open && navigate(data.open);
    navigator.serviceWorker.addEventListener("message", go);
    return () => navigator.serviceWorker.removeEventListener("message", go);
  }, [navigate]);
}
