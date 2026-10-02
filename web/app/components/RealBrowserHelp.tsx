// Modal explaining how to enable CDP; browser/OS detection just preselects, doesn't gate.
import { useEffect, useState } from "react";
import { Info } from "lucide-react";
import { APP_NAME } from "../lib/appName.ts";
import { CodeBlock } from "./CodeBlock.tsx";
import { Field } from "./Field.tsx";
import { ToggleChip } from "./ToggleChip.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog.tsx";
import { Input } from "./ui/input.tsx";

type OsId = "mac" | "windows" | "linux";

// Prefills the app-name field from the browser rendering this page, which may not be the one to enable CDP on.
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

const OS_LABEL: Record<OsId, string> = { mac: "macOS", windows: "Windows", linux: "Linux" };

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

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label="How to enable real browser mode"
          title="How to enable real browser mode"
          className="rounded-md border border-border p-1.5 text-muted-foreground hover:bg-muted"
        >
          <Info size={14} />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto text-sm">
        <DialogHeader>
          <DialogTitle>Enabling real browser mode</DialogTitle>
        </DialogHeader>
        <p className="mb-3 text-muted-foreground">
          Real browser mode attaches to a Chromium-based browser on this machine over its remote-debugging port
          (CDP) — not supported for Firefox or Safari here.
        </p>
        {unsupported && (
          <p className="mb-3 text-warning">
            This page is loaded in {unsupported} — fine for viewing {APP_NAME}, but the browser you enable CDP on
            needs to be Chromium-based instead.
          </p>
        )}
        <div className="mb-3 flex items-center gap-2">
          {(Object.keys(DEFAULT_BROWSER_CMD) as OsId[]).map((id) => (
            <ToggleChip key={id} pressed={os === id} onClick={() => setOs(id)} className="text-xs">
              {OS_LABEL[id]}
            </ToggleChip>
          ))}
          <Field label="Your browser's name" hideLabel className="min-w-0 flex-1">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your browser's name"
              className="h-8 text-xs md:text-xs"
            />
          </Field>
        </div>
        <details className="mb-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Not sure which browser is your default? (best effort)</summary>
          <CodeBlock variant="source" className="mt-1">
            {DEFAULT_BROWSER_CMD[os]}
          </CodeBlock>
        </details>
        <ol className="list-decimal space-y-2 pl-4">
          <li>
            Fully quit it, then relaunch with the debugging flag —
            <CodeBlock variant="source" className="mt-1 whitespace-pre-wrap">
              {launchCommand(name, os)}
            </CodeBlock>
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
      </DialogContent>
    </Dialog>
  );
}
