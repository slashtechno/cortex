// Known refusals from the modules, answered as 4xx with their message; anything else is a 500.
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { FieldError } from "@cortex/shared";
import { AccessRefused } from "../access/index.ts";
import { AppRefused } from "../jobs/index.ts";
import { NotAllowed, Refused } from "../lifecycle/index.ts";
import { Invalid as BadProject } from "../projects/index.ts";
import { NoModel } from "../models/index.ts";
import { Invalid as BadNote } from "../notes/index.ts";
import { SkillRefused } from "../ports/skills.ts";
import { NotFound } from "../runner/index.ts";
import { Invalid as BadSchedule } from "../schedules/index.ts";
import { Invalid as BadSetting } from "../settings/index.ts";
import { BadEndpoint } from "../push/index.ts";

const REFUSALS: [ContentfulStatusCode, (new (...a: never[]) => Error)[]][] = [
  [400, [FieldError, BadProject, BadNote, BadSchedule, BadSetting, BadEndpoint, AppRefused]],
  [403, [Refused]],
  [409, [NoModel, NotAllowed, NotFound, AccessRefused]],
];

/** The API's error handler, so a route need not catch what it only passes on. */
export function onError(e: Error, c: Context) {
  const status = e instanceof SkillRefused ? e.status : REFUSALS.find(([, kinds]) => kinds.some((k) => e instanceof k))?.[0];
  return c.json({ error: e.message, ...(e instanceof FieldError ? { field: e.field } : {}) }, status ?? 500);
}
