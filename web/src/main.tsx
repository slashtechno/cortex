import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { Shell } from "./components/Shell.tsx";
import { Home } from "./routes/Home.tsx";
import { Tasks } from "./routes/Tasks.tsx";
import { Scheduled } from "./routes/Scheduled.tsx";
import { SkillEditor } from "./routes/settings/Skills.tsx";
import { AccountPage, MemoryAndSkills, NewSkill, Permissions, System } from "./routes/settings/Combined.tsx";
import { registerWorker } from "./lib/push.ts";
import { Task } from "./routes/Task.tsx";
import { Gallery } from "./routes/Gallery.tsx";
import { Files } from "./routes/Files.tsx";
import { Activity } from "./routes/Activity.tsx";
import { Settings } from "./routes/Settings.tsx";
import { Setup } from "./routes/Setup.tsx";
import { Models } from "./routes/settings/Models.tsx";
import { Connections } from "./routes/settings/Connections.tsx";
import { Limits } from "./routes/settings/Limits.tsx";
import { Access } from "./routes/settings/Access.tsx";
import { Login } from "./routes/Login.tsx";
import { AuthGate } from "./components/AuthGate.tsx";
import { Toaster } from "./components/Toaster.tsx";
import { NewBuild } from "./components/NewBuild.tsx";
import { reloadForMissingChunk } from "./lib/build.ts";
import { Toast } from "@base-ui/react/toast";

// The theme follows the system; there is no transition when it changes.
const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches);
applyTheme();
dark.addEventListener("change", applyTheme);

const router = createBrowserRouter([
  { path: "/login", element: <Login /> },
  {
    element: <AuthGate />,
    children: [
      { path: "/setup", element: <Setup /> },
      {
        element: <Shell />,
        children: [
          { path: "/", element: <Home /> },
          { path: "/tasks", element: <Tasks /> },
          { path: "/scheduled", element: <Scheduled /> },
          { path: "/t/:taskId", element: <Task /> },
          { path: "/files", element: <Files /> },
          { path: "/activity", element: <Activity /> },
          {
            path: "/settings",
            element: <Settings />,
            children: [
              { index: true, element: null },
              { path: "providers", element: <Navigate to="/settings/models" replace /> },
              { path: "models", element: <Models /> },
              { path: "connections", element: <Connections /> },
              { path: "memory", element: <MemoryAndSkills /> },
              { path: "skills", element: <NewSkill /> },
              { path: "skills/:name", element: <SkillEditor /> },
              { path: "permissions", element: <Permissions /> },
              { path: "rules", element: <Navigate to="/settings/permissions" replace /> },
              { path: "secrets", element: <Navigate to="/settings/permissions" replace /> },
              { path: "account", element: <AccountPage /> },
              { path: "notifications", element: <Navigate to="/settings/account" replace /> },
              { path: "access", element: <Access /> },
              { path: "limits", element: <Limits /> },
              { path: "system", element: <System /> },
              { path: "storage", element: <Navigate to="/settings/system" replace /> },
              { path: "about", element: <Navigate to="/settings/system" replace /> },
            ],
          },
        ],
      },
    ],
  },
  ...(import.meta.env.DEV ? [{ path: "/gallery", element: <Gallery /> }] : []),
]);

registerWorker();
window.addEventListener("vite:preloadError", (e) => reloadForMissingChunk(e));

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <Toast.Provider limit={3}>
        <RouterProvider router={router} />
        <Toaster />
        <NewBuild />
      </Toast.Provider>
    </QueryClientProvider>
  </StrictMode>,
);
