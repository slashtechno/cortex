// The link port: a program the user connected from another device, reached by request and reply. It may be away, asleep or restarted at any time.

/** The connection dropped during a request, so what it asked for may or may not have happened. */
export class LinkLost extends Error {}

export interface Link {
  online(connection: string): boolean;
  /** Resolves once the program is connected; rejects only when `signal` aborts or the connection is removed. */
  whenOnline(connection: string, signal: AbortSignal): Promise<void>;
  /** Fails with the program's own words, or `LinkLost`. Never sent twice. */
  request<T>(connection: string, body: unknown, signal?: AbortSignal): Promise<T>;
  onEvent(fn: (connection: string, body: unknown) => void): () => void;
  /** The program connected; `fresh`: it restarted since, so anything it was holding is gone. */
  onReady(fn: (connection: string, fresh: boolean) => void): () => void;
}
