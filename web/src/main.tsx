import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import "@mantine/notifications/styles.css";
import "./base.css";
import { MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { Notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./app.tsx";
import { queries } from "./lib/api.ts";
import { colours, theme } from "./theme.ts";

createRoot(document.getElementById("root")!).render(
  <MantineProvider theme={theme} cssVariablesResolver={colours} defaultColorScheme="auto">
    <QueryClientProvider client={queries}>
      <BrowserRouter>
        <ModalsProvider>
          <Notifications position="top-center" />
          <App />
        </ModalsProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </MantineProvider>,
);
