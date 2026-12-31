import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Change } from "../../../server/changes.ts";
import type { Item } from "../../../server/sessions/items.ts";

/** Keeps everything on the page up to date, and catches up after the connection was lost. Says if it is lost now. */
export function useLiveUpdates() {
  const queries = useQueryClient();
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let source: EventSource;
    let silence: ReturnType<typeof setTimeout>;

    function connect() {
      source?.close();
      source = new EventSource(`/api/events?zone=${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
      // The first load is also covered: something may have changed between it and this.
      source.onopen = () => {
        setLost(false);
        queries.invalidateQueries();
      };
      source.onerror = () => setLost(true);
      source.addEventListener("alive", listen);
      source.onmessage = (message) => {
        listen();
        const change: Change = JSON.parse(message.data);
        if ("list" in change) queries.invalidateQueries({ queryKey: change.list.split("/") });
        else
          queries.setQueryData<Item[]>(["items", change.item.session_id], (items) => put(items, change.item));
      };
      listen();
    }

    // The server says something every 15 seconds. A phone that slept can hold a connection that is dead.
    function listen() {
      clearTimeout(silence);
      silence = setTimeout(connect, 35_000);
    }

    connect();
    return () => {
      clearTimeout(silence);
      source.close();
    };
  }, [queries]);
  return lost;
}

function put(items: Item[] | undefined, item: Item) {
  if (!items) return items; // not loaded, so not shown
  const at = items.findLastIndex(({ id }) => id === item.id);
  return at < 0 ? [...items, item] : items.with(at, item);
}
