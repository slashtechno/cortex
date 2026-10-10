// Hosted mini-apps. A proposed app does nothing until a person approves it on the Apps page.
import { z } from "zod";
import { appUrl, describeApps } from "../../apps/status.ts";
import { proposeApp } from "../../apps/store.ts";
import { loadConfig } from "../../config/load.ts";
import type { ToolSpec } from "../toolSpec.ts";

const proposeSchema = z.object({
  name: z.string(),
  command: z.string().describe("Shell command that starts the server and keeps running"),
  port: z.number().describe("The port the server listens on, on all interfaces (0.0.0.0). Each app needs its own"),
  directory: z.string().optional().describe("Where the command runs, inside /workspace. Default /workspace/apps/<name>"),
});

const proposeAppTool: ToolSpec<typeof proposeSchema> = {
  name: "propose_app",
  description:
    "Publish a small web app you built so the user can open it from their devices. " +
    "It does nothing until the user approves it on the Apps page; once approved it runs in the box and restarts whenever it stops. " +
    "Proposing the same name again updates it; changing the command, port or directory needs approval again. " +
    "Anyone who can reach the port can open the app, so give it a password if it shows anything private.",
  schema: proposeSchema,
  run: async (a, ctx) => {
    const app = proposeApp({ ...a, sessionId: ctx.sessionId });
    const url = appUrl((await loadConfig()).apps?.host?.trim() || undefined, app.port);
    return { text: JSON.stringify({ id: app.id, status: app.status, directory: app.directory, url }) };
  },
};

const listAppsTool: ToolSpec = {
  name: "list_apps",
  description: "List the hosted apps: id, name, port, directory, status (proposed, running, stopped), whether each is up, and its address.",
  schema: z.object({}),
  replay: "safe",
  run: async () => ({
    text: JSON.stringify(
      (await describeApps()).map(({ id, name, port, directory, status, state, url }) => ({ id, name, port, directory, status, state, url }))
    ),
  }),
};

export const appTools: ToolSpec[] = [proposeAppTool as ToolSpec, listAppsTool];
