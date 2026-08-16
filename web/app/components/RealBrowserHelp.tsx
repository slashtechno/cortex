// Modal explaining how to enable CDP; browser/OS detection just preselects, doesn't gate.
import { useEffect, useState } from "react";
import { Info, X } from "lucide-react";

type OsId = "mac" | "windows" | "linux";

// Sniffs the browser rendering THIS page, purely to prefill the app-name field -- may not be
// the browser the user wants to enable CDP on, and isn't shown as a pick-a-brand list.
function detectAppName(): string | null {
  const ua = navigator.userAgent;
  if (/Brave/.test(ua) || (navigator as unknown as { brave?: unknown }).brave) return "Brave Browser";
  if (/Edg\//.test(ua)) return "Microsoft Edge";
  if (/Chrome\//.test(ua)) return "Google Chrome";
  return null;
}

function detectUnsupported(): "Firefox" | "Safari" | null {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return "Firefox";
  if (/^((?!chrome|android).)*safari/i.test(ua)) return "Safari";
  return null;
}

function detectOs(): OsId {
  const ua = navigator.userAgent;
  if (/Win/.test(ua)) return "windows";
  if (/Linux/.test(ua)) return "linux";
  return "mac";
}

const DEFAULT_BROWSER_CMD: Record<OsId, string> = {
  mac: "defaults read com.apple.LaunchServices/com.apple.launchservices.secure LSHandlers | grep -B3 '\"https\"' | grep -m1 LSHandlerRoleAll",
  windows: 'reg query "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice" /v ProgId',
  linux: "xdg-settings get default-web-browser",
};

function launchCommand(name: string, os: OsId): string {
  if (os === "windows") return `Find ${name || "your browser"}'s shortcut, right-click > Properties, append this to Target, then relaunch:\n --remote-debugging-port=9222`;
  if (os === "linux") return `${(name || "your-browser-binary").toLowerCase().replace(/\s+/g, "-")} --remote-debugging-port=9222`;
  return `open -a "${name || "Your Browser"}" --args --remote-debugging-port=9222`;
}

export function RealBrowserHelp() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [os, setOs] = useState<OsId>("mac");
  const unsupported = detectUnsupported();

  useEffect(() => {
    setName(detectAppName() ?? "");
    setOs(detectOs());
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="How to enable real browser mode"
        className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-muted"
      >
        <Info size={14} />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-md border border-border bg-background p-4 text-sm shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-start justify-between gap-2">
              <p className="font-medium">Enabling real browser mode</p>
              <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X size={16} />
              </button>
            </div>
            <p className="mb-3 text-muted-foreground">
              Real browser mode attaches to a Chromium-based browser on this machine over its remote-debugging port
              (CDP) — not supported for Firefox or Safari here.
            </p>
            {unsupported && (
              <p className="mb-3 text-amber-600 dark:text-amber-400">
                This page is loaded in {unsupported} — fine for viewing Cortex, but the browser you enable CDP on
                needs to be Chromium-based instead.
              </p>
            )}
            <div className="mb-3 flex items-center gap-2">
              {(Object.keys(DEFAULT_BROWSER_CMD) as OsId[]).map((id) => (
                <button
                  key={id}
                  onClick={() => setOs(id)}
                  className={`rounded-md border px-2 py-1 text-xs ${os === id ? "border-primary bg-primary/15" : "border-border text-muted-foreground hover:bg-muted"}`}
                >
                  {id === "mac" ? "macOS" : id === "windows" ? "Windows" : "Linux"}
                </button>
              ))}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your browser's name"
                className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 py-1 text-xs"
              />
            </div>
            <details className="mb-3 text-xs text-muted-foreground">
              <summary className="cursor-pointer">Not sure which browser is your default? (best effort)</summary>
              <pre className="mt-1 overflow-x-auto rounded bg-muted p-2">{DEFAULT_BROWSER_CMD[os]}</pre>
            </details>
            <ol className="list-decimal space-y-2 pl-4">
              <li>
                Fully quit it, then relaunch with the debugging flag —
                <pre className="mt-1 whitespace-pre-wrap overflow-x-auto rounded bg-muted p-2 text-xs">{launchCommand(name, os)}</pre>
                (an already-running instance ignores the flag; quitting fully is required).
              </li>
              <li>
                Some builds also expose an <code className="rounded bg-muted px-1">://inspect/#remote-debugging</code>{" "}
                page with an "Allow remote debugging" toggle as a no-relaunch alternative — unverified, try the flag
                above first.
              </li>
              <li>Turn on "real browser" below once the port is open.</li>
            </ol>
            <p className="mt-3 text-xs text-muted-foreground">
              Every action in this mode runs as your real, logged-in browser session — it's always risk-checked.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
