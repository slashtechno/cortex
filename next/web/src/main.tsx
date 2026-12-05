import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { Shell } from "./components/Shell.tsx";
import { NewTask } from "./routes/NewTask.tsx";
import { Task } from "./routes/Task.tsx";
import { Gallery } from "./routes/Gallery.tsx";
import { Files } from "./routes/Files.tsx";
import { Activity } from "./routes/Activity.tsx";
import { Settings } from "./routes/Settings.tsx";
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
      {
        element: <Shell />,
        children: [
          { path: "/", element: <NewTask /> },
          { path: "/t/:taskId", element: <Task /> },
          { path: "/files", element: <Files /> },
          { path: "/activity", element: <Activity /> },
          { path: "/settings", element: <Settings /> },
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
