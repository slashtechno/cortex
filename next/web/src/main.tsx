import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./styles.css";
import { Shell } from "./components/Shell.tsx";
import { NewTask } from "./routes/NewTask.tsx";
import { Task } from "./routes/Task.tsx";
import { Gallery } from "./routes/Gallery.tsx";

// The theme follows the system; there is no transition when it changes.
const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches);
applyTheme();
dark.addEventListener("change", applyTheme);

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: "/", element: <NewTask /> },
      { path: "/t/:taskId", element: <Task /> },
    ],
  },
  ...(import.meta.env.DEV ? [{ path: "/gallery", element: <Gallery /> }] : []),
]);

const queries = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
