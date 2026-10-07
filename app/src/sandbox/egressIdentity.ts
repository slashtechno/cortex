// Which session a proxy request came from: each sandbox command is given credentials in its proxy URL.
import { createHmac, timingSafeEqual } from "node:crypto";

const tokenFor = (sessionId: string) =>
  createHmac("sha256", process.env.EXEC_TOKEN ?? "").update(`egress:${sessionId}`).digest("hex");

export const proxyUrlFor = (sessionId: string, port: number) => `http://${sessionId}:${tokenFor(sessionId)}@app:${port}`;

// The session named by a valid Proxy-Authorization header, or null (absent, malformed or forged).
export function sessionFromProxyAuth(header: Buffer): string | null {
  const match = /^proxy-authorization:[ \t]*basic[ \t]+(\S+)/im.exec(header.toString("latin1"));
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, "base64").toString("latin1");
  const split = decoded.indexOf(":");
  if (split < 1) return null;
  const sessionId = decoded.slice(0, split);
  const given = Buffer.from(decoded.slice(split + 1));
  const expected = Buffer.from(tokenFor(sessionId));
  return given.length === expected.length && timingSafeEqual(given, expected) ? sessionId : null;
}
