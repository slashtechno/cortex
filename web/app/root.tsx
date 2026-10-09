import { useEffect, type ReactNode } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { Toaster } from "sonner";
import { APP_NAME } from "./lib/appName.ts";
import { useTheme } from "./lib/theme.ts";
import { AuthGate } from "./components/AuthGate.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import "./app.css";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <title>{APP_NAME}</title>
        {/* react-router builds index.html itself, so vite-plugin-pwa can't inject these; they are wired by hand. */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {/* The browser chrome colour follows the theme; theme.js sets it before first paint, lib/theme.ts keeps it in step. */}
        <meta name="theme-color" content="#fafafa" />
        <meta name="color-scheme" content="light dark" />
        <meta name="apple-mobile-web-app-title" content={APP_NAME} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        {/* Blocking on purpose: a dark-mode visitor must not see a light flash. */}
        <script src="/theme.js" />
        <Meta />
        <Links />
      </head>
      <body className="bg-background text-foreground antialiased">
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function Root() {
  const { resolved } = useTheme();
  useEffect(() => {
    import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true }));
  }, []);

  return (
    <TooltipProvider delayDuration={300}>
      <AuthGate>
        <Outlet />
      </AuthGate>
      <Toaster theme={resolved} position="bottom-right" closeButton toastOptions={{ classNames: { toast: "border border-border" } }} />
    </TooltipProvider>
  );
}
