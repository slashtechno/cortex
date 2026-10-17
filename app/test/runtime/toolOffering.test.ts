import { expect, it } from "bun:test";
import { MODEL_PROFILES } from "@cortex/shared";
import { staticTools } from "../../src/runtime/index.ts";
import { deferredFor } from "../../src/runtime/toolSpec.ts";

it("lets a small model find only the rarely used built-ins with tool_search", async () => {
  const names = async (profile: keyof typeof MODEL_PROFILES) => (await staticTools()).filter((t) => deferredFor(t, MODEL_PROFILES[profile])).map((t) => t.name).sort();
  expect(await names("default")).toEqual([]);
  expect(await names("small")).toEqual(
    ["delete_artifact", "list_apps", "list_artifacts", "list_scheduled_tasks", "propose_app", "propose_job_update", "propose_scheduled_task", "set_heartbeat"].sort()
  );
});

it("offers the everyday built-ins up front to every model", async () => {
  const upfront = (await staticTools()).filter((t) => !deferredFor(t, MODEL_PROFILES.small)).map((t) => t.name);
  for (const name of ["render_artifact", "render_image", "browser_open", "browser_read", "search_chats"]) expect(upfront).toContain(name);
});

it("decides deferral from the tool's setting and the model's profile", () => {
  expect(deferredFor({}, MODEL_PROFILES.small)).toBe(false);
  expect(deferredFor({ defer: "small" }, MODEL_PROFILES.small)).toBe(true);
  expect(deferredFor({ defer: "small" }, MODEL_PROFILES.default)).toBe(false);
  expect(deferredFor({ defer: "always" }, MODEL_PROFILES.default)).toBe(true);
});
