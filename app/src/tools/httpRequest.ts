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
import { htmlToText, isHtmlContentType } from "../net/htmlToText.ts";
import { safeFetch } from "../net/safeFetch.ts";
import { classifyEgress } from "../permissions/tiers.ts";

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
  raw: z.boolean().optional().describe("Return an HTML response body as-is instead of converting it to readable text."),
});

export const httpRequestTool: ToolDef = {
  name: "http_request",
  description:
    "Make an HTTP(S) request to a public API or URL and return its response — use this instead of shelling out " +
    "to curl for anything that just needs raw HTTP access (a REST call, a public data feed, a webhook). " +
    "Follows redirects (up to 5 hops), refuses any destination (including a redirect target) that resolves to " +
    "an internal/private address, and drops Authorization/Cookie headers if a redirect crosses to a different " +
    "host. An HTML response is converted to readable text (links kept as \"text (url)\") unless raw is set; " +
    "the body is truncated past 1MB. Args: url (string, required), method " +
    '(GET|POST|PUT|PATCH|DELETE|HEAD, default GET), headers (object, optional), body (string, optional, ' +
    "ignored for GET/HEAD), raw (boolean, optional).",
  inputSchema: schema,
  trust: "egress",
  execute: async (rawArgs: unknown) => {
    const { url, method, headers, body, raw } = schema.parse(rawArgs);
    const result = await safeFetch(url, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      // checkPermission classified only the ORIGINAL url before execute() ever ran — a redirect
      // this call follows afterward would otherwise reach a destination that was never itself
      // reviewed, a gap between what was approved and what actually happened. Re-classifying every
      // redirect hop the same way the original call was closes it.
      onRedirectHop: async (hopUrl, hopMethod, hopBody) => {
        const verdict = await classifyEgress("http_request", { url: hopUrl.toString(), method: hopMethod, body: hopBody });
        return { allowed: !verdict.flagged, reason: verdict.flagged ? verdict.reason : undefined };
      },
    });
    if (!result.ok) return { error: result.error };
    const html = !raw && result.body !== undefined && isHtmlContentType(result.headers, result.body);
    const text = html ? htmlToText(result.body!) : result.body;
    const note =
      html && !text
        ? "The page has no readable text in what was fetched" +
          (result.truncated ? " (the response was cut off before its content)" : " (likely rendered by JavaScript)") +
          " — browser_open shows it as a browser would."
        : undefined;
    return {
      status: result.status,
      headers: result.headers,
      body: text,
      ...(html ? { bodyFormat: "text (converted from HTML; pass raw: true for the markup)" } : {}),
      ...(note ? { note } : {}),
      truncated: result.truncated,
    };
  },
};
