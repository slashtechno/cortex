// General-purpose HTTP access, so "hit this API"/"read this feed" doesn't depend on the model
// thinking to shell out to curl via workspace_exec instead (confirmed missing the hard way: a
// small model asked for weather "based on IP" declared the request impossible rather than trying
// an HTTP call, even though workspace_exec had unrestricted shell/network access the whole time).
//
// trust: "egress", not "sandboxed" — unlike workspace_exec (which runs inside the sandbox
// container, behind sandbox/egressProxy.ts's own allowlist+classifier gate), this tool executes
// directly in `app`, which has full outbound network access. Every call is classified on
// destination+payload via checkPermission (permissions/tiers.ts's describeDestination already
// picks up this tool's own `url` arg). safeFetch's internal/private-address blocklist runs
// UNCONDITIONALLY on top of that, regardless of trust tier — classify() is a content judge, not
// an address-based SSRF guard, and an outbound call landing on the app container's own internal
// network (the vault, the DB, the Docker host) is a categorically different failure than a
// merely-abusive external payload.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { safeFetch } from "../net/safeFetch.ts";

const schema = z.object({
  url: z.string().describe("The URL to request. Must be http:// or https://."),
  method: z
    .enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"])
    .default("GET")
    .describe("HTTP method. Default GET."),
  headers: z
    .record(z.string(), z.string())
    .optional()
    .describe('Request headers as a plain object, e.g. {"Content-Type": "application/json"}.'),
  body: z.string().optional().describe("Request body, sent as-is (e.g. a JSON string). Ignored for GET/HEAD."),
});

export const httpRequestTool: ToolDef = {
  name: "http_request",
  description:
    "Make an HTTP(S) request to a public API or URL and return its response — use this instead of shelling out " +
    "to curl for anything that just needs raw HTTP access (a REST call, a public data feed, a webhook). " +
    "Follows redirects (up to 5 hops) and refuses any destination that resolves to an internal/private address. " +
    "Response body is truncated past 256KB. Args: url (string, required), method " +
    '(GET|POST|PUT|PATCH|DELETE|HEAD, default GET), headers (object, optional), body (string, optional, ' +
    "ignored for GET/HEAD).",
  inputSchema: schema,
  trust: "egress",
  execute: async (rawArgs: unknown) => {
    const { url, method, headers, body } = schema.parse(rawArgs);
    const result = await safeFetch(url, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
    });
    if (!result.ok) return { error: result.error };
    return { status: result.status, headers: result.headers, body: result.body, truncated: result.truncated };
  },
};
