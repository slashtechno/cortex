import { boxUrl } from "./url.ts";

// Kills the chat's shell in the box now. A shell that is already gone is not an error.
export async function closeTerminal(sessionId: string): Promise<void> {
  await fetch(`${boxUrl()}/terminal/close?session=${encodeURIComponent(sessionId)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.EXEC_TOKEN ?? ""}` },
  }).catch(() => {});
}
