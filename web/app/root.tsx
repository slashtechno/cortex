import { useEffect, type ReactNode } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { APP_NAME } from "./lib/appName.ts";
import { AuthGate } from "./components/AuthGate.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import "./app.css";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{APP_NAME}</title>
        {/* react-router builds index.html itself, so vite-plugin-pwa can't inject these; they are wired by hand. */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {/* sRGB copy of --color-background in app.css; update both together. */}
        <meta name="theme-color" content="#150e09" />
        <meta name="apple-mobile-web-app-title" content={APP_NAME} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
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
  useEffect(() => {
    import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true }));
  }, []);

  return (
    <TooltipProvider delayDuration={300}>
      <AuthGate>
        <Outlet />
      </AuthGate>
    </TooltipProvider>
  );
}
