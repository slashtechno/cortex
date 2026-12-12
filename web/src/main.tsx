import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import "./styles.css";
import { Shell } from "./components/Shell.tsx";
import { Home } from "./routes/Home.tsx";
import { Tasks } from "./routes/Tasks.tsx";
import { Scheduled } from "./routes/Scheduled.tsx";
import { SkillEditor } from "./routes/settings/Skills.tsx";
import { General, MemoryAndSkills, NewSkill, Permissions } from "./routes/settings/Combined.tsx";
import { Account } from "./routes/settings/Account.tsx";
import { Notifications } from "./routes/settings/Notifications.tsx";
import { Storage } from "./routes/settings/Storage.tsx";
import { registerWorker } from "./lib/push.ts";
import { Task } from "./routes/Task.tsx";
import { Files } from "./routes/Files.tsx";
import { Activity } from "./routes/Activity.tsx";
import { Settings } from "./routes/Settings.tsx";
import { Setup } from "./routes/Setup.tsx";
import { Models } from "./routes/settings/Models.tsx";
import { Connections } from "./routes/settings/Connections.tsx";
import { Limits } from "./routes/settings/Limits.tsx";
import { Access } from "./routes/settings/Access.tsx";
import { Login } from "./routes/Login.tsx";
import { NotFound, RouteError } from "./routes/RouteError.tsx";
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
  { path: "/login", element: <Login />, errorElement: <RouteError /> },
  {
    element: <AuthGate />,
    errorElement: <RouteError />,
    children: [
      { path: "/setup", element: <Setup /> },
      {
        element: <Shell />,
        children: [
          // A screen that fails keeps the navigation around it.
          {
            errorElement: <RouteError />,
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
                  { path: "models", element: <Models /> },
                  { path: "connections", element: <Connections /> },
                  { path: "memory", element: <MemoryAndSkills /> },
                  { path: "skills", element: <NewSkill /> },
                  { path: "skills/:name", element: <SkillEditor /> },
                  { path: "permissions", element: <Permissions /> },
                  { path: "general", element: <General /> },
                  { path: "access", element: <Access /> },
                  { path: "storage", element: <Storage /> },
                  { path: "limits", element: <Limits /> },
                  { path: "account", element: <Account /> },
                  { path: "notifications", element: <Notifications /> },
                ],
              },
              { path: "*", element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
]);

registerWorker();
window.addEventListener("vite:preloadError", (e) => reloadForMissingChunk(e));

// A pending mutation renders before the next click or key press, so a busy button cannot be pressed twice.
notifyManager.setScheduler(queueMicrotask);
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
