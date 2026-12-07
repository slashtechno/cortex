// Known refusals from the modules, answered as 4xx with their message; anything else is a 500.
import type { Context } from "hono";
import { NotAllowed } from "../lifecycle/index.ts";
import { Invalid as BadProject } from "../projects/index.ts";
import { Invalid as BadModel, NoModel } from "../models/index.ts";
import { Invalid as BadConnection } from "../connections/index.ts";
import { SecretRefused } from "../vault/index.ts";
import { Invalid as BadNote } from "../notes/index.ts";
import { Invalid as BadSchedule } from "../schedules/index.ts";
import { Invalid as BadSetting } from "../settings/index.ts";
import { BadEndpoint } from "../push/index.ts";

export function fail(c: Context, e: unknown) {
  if (
    e instanceof BadProject ||
    e instanceof BadModel ||
    e instanceof BadConnection ||
    e instanceof SecretRefused ||
    e instanceof BadNote ||
    e instanceof BadSchedule ||
    e instanceof BadSetting ||
    e instanceof BadEndpoint
  )
    return c.json({ error: e.message }, 400);
  if (e instanceof NoModel) return c.json({ error: e.message }, 409);
  if (e instanceof NotAllowed) return c.json({ error: e.message }, 409);
  throw e;
}
