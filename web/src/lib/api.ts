import { notifications } from "@mantine/notifications";
import { MutationCache, QueryClient, queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { type ClientResponse, hc, type InferResponseType } from "hono/client";
import type { Api } from "../../../server/api.ts";
import { startWith } from "../../../server/sessions/defaults.ts";

export const api = hc<Api>("/api");

type Failure = { error: string };
type Answer<R> = R extends ClientResponse<infer Body, number, string> ? Exclude<Body, Failure> : never;

/** Sends a request and gives back its answer, or fails with the words the server used. */
export async function send<R extends ClientResponse<unknown>>(request: Promise<R>): Promise<Answer<R>> {
  const response = await request.catch(() => {
    throw new Error("Cortex cannot be reached. Check your connection.");
  });
  if (response.status === 401) queries.invalidateQueries({ queryKey: ["me"] });
  if (!response.ok) {
    const failure = (await response.json().catch(() => null)) as Failure | null;
    throw Object.assign(new Error(failure?.error ?? `Something went wrong in Cortex (${response.status})`), {
      status: response.status,
    });
  }
  return (await response.json()) as Answer<R>;
}

/** A name for what is sent, so that the same one sent again after a lost answer is not done twice. */
export const newKey = () => `${Date.now()}-${Math.random()}`;

export const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false } },
  // An error nothing else shows still has to be seen.
  mutationCache: new MutationCache({
    onError(error, _input, _context, mutation) {
      if (!mutation.meta?.shown) notifications.show({ message: error.message, color: "red" });
    },
  }),
});

/** Does something on the server. Give shown when the caller shows the error itself. */
export function useAction<Input = void, Output = unknown>(
  action: (input: Input) => Promise<Output>,
  options: {
    onSuccess?: (output: Output, input: Input) => unknown;
    onError?: (error: Error) => unknown;
    shown?: boolean;
  } = {},
) {
  const { onSuccess, onError, shown } = options;
  return useMutation({ mutationFn: action, onSuccess, onError, meta: { shown } });
}

export type Session = InferResponseType<typeof api.sessions.$get, 200>[number];
export type Account = InferResponseType<typeof api.accounts.$get, 200>[number];
export type Connection = InferResponseType<typeof api.connections.$get, 200>[number];
export type Memory = InferResponseType<typeof api.memories.$get, 200>[number];
export type Schedule = InferResponseType<typeof api.schedules.$get, 200>[number];
export type Choices = InferResponseType<(typeof api.boxes)[":box"]["choices"]["$get"], 200>;
export type Box = InferResponseType<typeof api.boxes.$get, 200>[number];

// ---- what several screens show. The key is the name the server uses when it changes. ----

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => send(api.me.$get()), retry: false });
export const useSessions = () =>
  useQuery({ queryKey: ["sessions"], queryFn: () => send(api.sessions.$get()) });
export const useAccounts = () =>
  useQuery({ queryKey: ["accounts"], queryFn: () => send(api.accounts.$get()) });
/** What an account offers, asked in a box if it is signed in to there. Without a box, what it said last. */
export const modelsOf = (id: string, box: string | null) =>
  queryOptions({
    queryKey: ["models", id, box],
    queryFn: () =>
      send(api.accounts[":id"].models.$get({ param: { id }, query: box ? { box } : {} } as never)),
    staleTime: box ? 10 * 60_000 : 0,
    retry: false,
  });
/** What "Ask before …" covers. An agent that the user added decides by itself what it asks about in the box. */
export function useAsksAbout(accountId: string | null | undefined) {
  const kind = useAccounts().data?.find(({ id }) => id === accountId)?.kind;
  return kind === "agent" ? "every change outside the box" : "every change";
}
export const useConnections = () =>
  useQuery({ queryKey: ["connections"], queryFn: () => send(api.connections.$get()) });
export const useMemories = () =>
  useQuery({ queryKey: ["memories"], queryFn: () => send(api.memories.$get()) });
export const useSchedules = () =>
  useQuery({ queryKey: ["schedules"], queryFn: () => send(api.schedules.$get()) });
export const useDefaults = () =>
  useQuery({ queryKey: ["defaults"], queryFn: () => send(api.defaults.$get()) });
/** Names of boxes that are not on the pouch server any more, but have chats or settings here. */
export const useGoneBoxes = () =>
  useQuery({ queryKey: ["boxes", "gone"], queryFn: () => send(api["gone-boxes"].$get()) });

/** The host of the login server people sign in through, if Cortex has one. */
export const useLoginServer = () =>
  useQuery({ queryKey: ["login-server"], queryFn: () => send(api["login-server"].$get()) });

export const useChoices = (box: string | null) =>
  useQuery({
    queryKey: ["boxes", box, "choices"],
    queryFn: () => send(api.boxes[":box"].choices.$get({ param: { box: box! } })),
    enabled: box !== null,
  });

/** What a new session in a box starts with. Undefined until that is known. */
export function useStart(box: string | null) {
  const [settings, own, accounts] = [useDefaults().data, useChoices(box).data, useAccounts().data];
  if (!settings || !accounts || !own) return;
  const { model, mode } = startWith(settings, own.start);
  // With its account removed, none is chosen. Another one in its place could send private work elsewhere.
  return { mode, model: accounts.some(({ id }) => id === model?.account_id) ? model : null };
}

export const usePouch = () => useQuery({ queryKey: ["pouch"], queryFn: () => send(api.pouch.$get()) });

export function useBoxes() {
  const connected = Boolean(usePouch().data?.url);
  return useQuery({ queryKey: ["boxes"], queryFn: () => send(api.boxes.$get()), enabled: connected });
}
