import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/chat.tsx"),
  route("settings", "routes/settings.tsx"),
  route("skills", "routes/skills.tsx"),
  route("schedule", "routes/schedule.tsx"),
  route("vault", "routes/vault.tsx"),
  route("tools", "routes/tools.tsx"),
  route("mcp", "routes/mcp.tsx"),
] satisfies RouteConfig;
