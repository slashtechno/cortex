// Throwaway local HTTP servers.

// A server that answers every request with a 302 to `location`, passed to fn; stopped afterwards.
export async function withRedirect<T>(location: string, fn: (url: string) => Promise<T>): Promise<T> {
  const server = Bun.serve({ port: 0, fetch: () => new Response(null, { status: 302, headers: { Location: location } }) });
  try {
    return await fn(`http://localhost:${server.port}/`);
  } finally {
    server.stop(true);
  }
}

// Runs fn against a server with the given handler; stopped afterwards.
export async function withLocalServer<T>(
  handler: (req: Request) => Response | Promise<Response>,
  fn: (server: ReturnType<typeof Bun.serve>) => Promise<T>
): Promise<T> {
  const server = Bun.serve({ port: 0, fetch: handler });
  try {
    return await fn(server);
  } finally {
    server.stop(true);
  }
}
