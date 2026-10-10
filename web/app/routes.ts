import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/chat.tsx"),
  route("home", "routes/home.tsx"),
  route("projects/:id", "routes/project.tsx"),
  route("settings", "routes/settings.tsx"),
  route("schedule", "routes/schedule.tsx"),
  route("apps", "routes/apps.tsx"),
  route("vault", "routes/vault.tsx"),
  route("mcp", "routes/mcp.tsx"),
] satisfies RouteConfig;
