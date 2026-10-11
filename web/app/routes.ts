import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/shell.tsx", [
    index("routes/chat.tsx"),
    route("inbox", "routes/inbox.tsx"),
    route("projects/:id", "routes/project.tsx"),
    route("settings", "routes/settings.tsx"),
    route("schedule", "routes/schedule.tsx"),
    route("apps", "routes/apps.tsx"),
    route("vault", "routes/vault.tsx"),
    route("mcp", "routes/mcp.tsx"),
  ]),
  // The pop-out browser window has no nav; /home is the old Inbox address.
  route("browser", "routes/browser.tsx"),
  route("home", "routes/home.tsx"),
] satisfies RouteConfig;
