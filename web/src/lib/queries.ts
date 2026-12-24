// The app's one query cache, so screens and plain functions read the same data.
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { api } from "./api.ts";

// `always`: core may be on this machine or network, so a browser that calls itself offline still asks it.
export const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, networkMode: "always" }, mutations: { networkMode: "always" } } });

/** Asks again until the first answer, so a page opened while core restarts loads once it is back. */
export const untilAnswered = (q: { state: { data: unknown } }) => (q.state.data === undefined ? 5_000 : false);

/** Settings, Limits, shared by every screen and helper that reads one. */
export const settingsQuery = queryOptions({ queryKey: ["settings"], queryFn: () => api.settings() });
