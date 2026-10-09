import { useEffect, useState } from "react";
import type { ChatView } from "@cortex/shared";
import { api, buildUrl } from "./api.ts";
import { followChatView } from "./chatViewStream.ts";

/** The chat's current view, kept live. A reload and the stream deliver the same value. */
export function useChatView(sessionId: string | null): { view: ChatView | null; connected: boolean } {
  const [view, setView] = useState<ChatView | null>(null);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    setView(null);
    setConnected(true);
    if (!sessionId) return;
    let live = false;
    // The view paints at once; the stream's first event replaces it with the same value.
    api.sessions[":id"].view
      .$get({ param: { id: sessionId } })
      .then(async (r) => {
        if (r.ok && !live) setView((await r.json()) as ChatView);
      })
      .catch(() => {});
    return followChatView(buildUrl(["sessions", sessionId, "stream"]), {
      onView: (v) => {
        live = true;
        setView(v);
      },
      onConnection: setConnected,
    });
  }, [sessionId]);

  return { view, connected };
}
