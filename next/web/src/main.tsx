import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { Shell } from "./components/Shell.tsx";
import { NewTask } from "./routes/NewTask.tsx";
import { Task } from "./routes/Task.tsx";
import { Gallery } from "./routes/Gallery.tsx";
import { Files } from "./routes/Files.tsx";
import { Activity } from "./routes/Activity.tsx";
import { Settings } from "./routes/Settings.tsx";
import { Setup } from "./routes/Setup.tsx";
import { Providers } from "./routes/settings/Providers.tsx";
import { Models } from "./routes/settings/Models.tsx";
import { Connections } from "./routes/settings/Connections.tsx";
import { Secrets } from "./routes/settings/Secrets.tsx";
import { Rules } from "./routes/settings/Rules.tsx";
import { Limits } from "./routes/settings/Limits.tsx";
import { Account } from "./routes/settings/Account.tsx";
import { Login } from "./routes/Login.tsx";
import { AuthGate } from "./components/AuthGate.tsx";
import { Toaster } from "./components/Toaster.tsx";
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
          { path: "/", element: <NewTask /> },
          { path: "/t/:taskId", element: <Task /> },
          { path: "/files", element: <Files /> },
          { path: "/activity", element: <Activity /> },
          {
            path: "/settings",
            element: <Settings />,
            children: [
              { index: true, element: <Navigate to="providers" replace /> },
              { path: "providers", element: <Providers /> },
              { path: "models", element: <Models /> },
              { path: "connections", element: <Connections /> },
              { path: "secrets", element: <Secrets /> },
              { path: "rules", element: <Rules /> },
              { path: "limits", element: <Limits /> },
              { path: "account", element: <Account /> },
            ],
          },
        ],
      },
    ],
  },
  ...(import.meta.env.DEV ? [{ path: "/gallery", element: <Gallery /> }] : []),
]);

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <Toast.Provider limit={3}>
        <RouterProvider router={router} />
        <Toaster />
      </Toast.Provider>
    </QueryClientProvider>
  </StrictMode>,
);
