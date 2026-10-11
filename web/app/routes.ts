import { type RouteConfig, index, layout, route } from "@react-router/dev/routes";

export default [
  layout("routes/shell.tsx", [
    index("routes/chat.tsx"),
    route("home", "routes/home.tsx"),
    route("projects/:id", "routes/project.tsx"),
    route("settings", "routes/settings.tsx"),
    route("schedule", "routes/schedule.tsx"),
    route("apps", "routes/apps.tsx"),
    route("vault", "routes/vault.tsx"),
    route("mcp", "routes/mcp.tsx"),
  ]),
  // The pop-out browser window has no nav.
  route("browser", "routes/browser.tsx"),
] satisfies RouteConfig;
