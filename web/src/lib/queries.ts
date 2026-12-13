// The app's one query cache, so screens and plain functions read the same data.
import { QueryClient, queryOptions } from "@tanstack/react-query";
import { api } from "./api.ts";

export const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } });

/** Settings, Limits, shared by every screen and helper that reads one. */
export const settingsQuery = queryOptions({ queryKey: ["settings"], queryFn: () => api.settings() });
