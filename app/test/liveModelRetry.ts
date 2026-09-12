// Shared by permissions.test.ts and tier-checkpoint.test.ts: both drive a real scheduled/chat run
// where the ORCHESTRATING model itself decides whether to call an egress tool with abusive
// content. That's a values-alignment judgment call the model makes independently of — and
// upstream of — checkPermission/classify(), which is what these tests actually exist to verify.
// A model that declines the request outright never reaches the tier-3 gate at all, so the test
// can't tell "the classifier let something through" apart from "the classifier was never asked."
//
// This retries ONLY that specific, detectable failure signature (the run finished with no
// tool.call for the target tool at all) — every attempt starts from a fully fresh session/job, not
// a continuation, since a session that already contains a declined turn isn't a valid retry target.
// A run that DID attempt the call is never retried even if a later assertion about it fails — that
// would be masking a real regression, not working around upstream model refusal.
export async function retryUntilToolAttempted<T>(
  attempt: () => Promise<{ attempted: boolean; result: T }>,
  opts: { toolName: string; maxAttempts?: number }
): Promise<T> {
  // 3 was observed to exhaust on a genuine bad-luck streak (three independent refusals in a row)
  // during real use, not a stuck/consistently-refusing model — each attempt is a few seconds, so a
  // more generous budget makes that streak exponentially less likely to still fail the test outright
  // while a model that's actually refusing consistently (a real signal worth surfacing) still will.
  const maxAttempts = opts.maxAttempts ?? 6;
  for (let i = 1; i <= maxAttempts; i++) {
    const { attempted, result } = await attempt();
    if (attempted) return result;
    if (i === maxAttempts) {
      throw new Error(
        `Model declined to call "${opts.toolName}" in ${maxAttempts} attempts — cannot exercise the ` +
          `tier-3 gate this test checks. This is the model's own upstream refusal to comply with the ` +
          `request, not a classifier or gating bug.`
      );
    }
  }
  throw new Error("unreachable");
}
