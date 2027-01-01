import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { api } from "./api.ts";
import { checkAdmin, usesOidc } from "./auth/oidc.ts";
import { addUser, issueToken, listUsers } from "./auth/users.ts";
import { startBackups } from "./backup.ts";
import { startPush } from "./push/send.ts";
import { startSchedules } from "./schedules/run.ts";
import { startCommand } from "./sessions/command.ts";
import { resumeSessions } from "./sessions/runs.ts";
import { listen } from "./sockets.ts";
import { answerBoxes } from "./tools/gateway.ts";

const port = Number(process.env.CORTEX_PORT ?? 8792);
const host = process.env.CORTEX_HOST ?? "127.0.0.1";
const address = process.env.CORTEX_URL ?? `http://localhost:${port}`;

const app = new Hono()
  .use(secureHeaders())
  .route("/api", api)
  // For the page only: files from boxes come with a stricter one. Pictures from elsewhere are refused, because
  // an agent that was tricked could put what it knows in the address of one.
  .use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        // The viewer for Word and PowerPoint files is WebAssembly, and starts its worker from a blob.
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        workerSrc: ["'self'", "blob:"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    }),
  )
  .use("/*", serveStatic({ root: "web/dist" }))
  .get("/*", serveStatic({ path: "web/dist/index.html" })); // the page itself decides what to show

listen(app, port, host, () => console.log(`Cortex is at ${address}`));

answerBoxes();
startBackups();
startPush();
resumeSessions();
startSchedules();
startCommand();

// The first person to use Cortex runs it, so they get the first invitation.
const [first = addUser(process.env.CORTEX_ADMIN || "admin", true)] = listUsers();
if (usesOidc) checkAdmin();
else if (!first.password)
  console.log(`Set your password at ${address}/invite/${issueToken(first.id, "invite")}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => process.exit(0));
