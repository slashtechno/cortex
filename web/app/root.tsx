import { useEffect, type ReactNode } from "react";
import { Links, Meta, Outlet, Scripts, ScrollRestoration } from "react-router";
import { AuthGate } from "./components/AuthGate.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import "./app.css";

// <Links/> is what actually injects the collected stylesheet <link> tags
// (from this file's `import "./app.css"` and any route's `links()` export)
// into the built HTML — the import alone only makes Vite bundle the CSS,
// it doesn't wire up a tag to load it.
export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Cortex</title>
        {/* vite-plugin-pwa's injectRegister:"auto" only patches an HTML file
            Vite itself transforms — react-router build generates index.html
            through its own SPA-mode step (same reason <Links/> above has to
            be explicit), so the manifest link and SW registration below are
            wired by hand instead of relying on that auto-injection. */}
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" href="/icon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="32x32" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="theme-color" content="#150e09" />
        <meta name="apple-mobile-web-app-title" content="Cortex" />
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
