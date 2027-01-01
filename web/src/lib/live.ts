import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Change } from "../../../server/changes.ts";
import type { Item } from "../../../server/sessions/items.ts";
import { api, send } from "./api.ts";
import { browserZone } from "./time.ts";

const loading = new Set<{ session: string; arrived: Item[] }>();

/** Loads a chat, with what changes while it loads put on top. */
export async function loadItems(session: string) {
  const load = { session, arrived: [] as Item[] };
  loading.add(load);
  try {
    const items = (await send(api.sessions[":id"].items.$get({ param: { id: session } }))) as Item[];
    return load.arrived.reduce(put, items);
  } finally {
    loading.delete(load);
  }
}

/** Keeps everything on the page up to date, and catches up after the connection was lost. Says if it is lost now. */
export function useLiveUpdates() {
  const queries = useQueryClient();
  const [lost, setLost] = useState(false);
  useEffect(() => {
    let source: EventSource;
    let next: ReturnType<typeof setTimeout>;

    function connect() {
      source?.close();
      source = new EventSource(`/api/events?zone=${encodeURIComponent(browserZone)}`);
      // The first load is also covered: something may have changed between it and this.
      source.onopen = () => {
        setLost(false);
        queries.invalidateQueries();
      };
      source.onerror = () => {
        setLost(true);
        // The browser tries again by itself, unless something in between answered for a Cortex that restarts.
        if (source.readyState === EventSource.CLOSED) connectIn(3000);
      };
      source.addEventListener("alive", listen);
      source.onmessage = (message) => {
        listen();
        const change: Change = JSON.parse(message.data);
        if ("list" in change) queries.invalidateQueries({ queryKey: change.list.split("/") });
        else {
          const { item } = change;
          for (const { session, arrived } of loading) if (session === item.session_id) arrived.push(item);
          queries.setQueryData<Item[]>(["items", item.session_id], (items) => items && put(items, item));
        }
      };
      listen();
    }

    // The server says something every 15 seconds. A phone that slept can hold a connection that is dead.
    const listen = () => connectIn(35_000);

    function connectIn(time: number) {
      clearTimeout(next);
      next = setTimeout(connect, time);
    }

    connect();
    return () => {
      clearTimeout(next);
      source.close();
    };
  }, [queries]);
  return lost;
}

function put(items: Item[], item: Item) {
  const at = items.findLastIndex(({ id }) => id === item.id);
  return at < 0 ? [...items, item] : items.with(at, item);
}
