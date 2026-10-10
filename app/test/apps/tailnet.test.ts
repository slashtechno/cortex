import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetTailnetHost, tailnetHost } from "../../src/apps/tailnet.ts";

afterEach(forgetTailnetHost);

test("reads the node's name from tailscaled, without the trailing dot", async () => {
  const unix = join(mkdtempSync(join(tmpdir(), "ts-")), "t.sock");
  const server = Bun.serve({ unix, fetch: () => Response.json({ Self: { DNSName: "cortex-apps.tail1234.ts.net." } }) });
  expect(await tailnetHost(unix)).toBe("cortex-apps.tail1234.ts.net");
  await server.stop(true);
  expect(await tailnetHost(unix)).toBe("cortex-apps.tail1234.ts.net"); // remembered
});

test("is null when there is no sidecar", async () => {
  expect(await tailnetHost("/nonexistent/t.sock")).toBeNull();
});
