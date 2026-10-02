// A live model may decline to call an egress tool with abusive content, so the tier-3 gate is never reached.
// Retries only that signature (no tool.call for the target tool), each attempt from a fresh session or job.
// A run that did attempt the call is never retried, so a real gating regression still fails.
export async function retryUntilToolAttempted<T>(
  attempt: () => Promise<{ attempted: boolean; result: T }>,
  opts: { toolName: string; maxAttempts?: number }
): Promise<T> {
  const maxAttempts = opts.maxAttempts ?? 6;
  for (let i = 1; i <= maxAttempts; i++) {
    const { attempted, result } = await attempt();
    if (attempted) return result;
  }
  throw new Error(`Model declined to call "${opts.toolName}" in ${maxAttempts} attempts, so the tier-3 gate was never exercised.`);
}
