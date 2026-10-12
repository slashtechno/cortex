import { useState } from "react";
import type { RealBrowserStatus } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { useAsyncResource } from "../../lib/useAsyncResource.ts";
import { Dot } from "../../components/Dot.tsx";
import { CodeBlock } from "../../components/CodeBlock.tsx";
import { ToggleChip } from "../../components/ToggleChip.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../components/ui/dialog.tsx";

type OsId = "mac" | "windows" | "linux";
const OS_LABEL: Record<OsId, string> = { mac: "macOS", windows: "Windows", linux: "Linux" };

// The browser rendering this page is usually the one the user will start, so its OS is preselected.
function detectOs(): OsId {
  const ua = navigator.userAgent;
  return /Win/.test(ua) ? "windows" : /Linux/.test(ua) ? "linux" : "mac";
}

const FLAGS = (port: string) => `--remote-debugging-port=${port} --user-data-dir=`;
const LAUNCH: Record<OsId, (port: string) => string> = {
  mac: (p) => `open -na "Google Chrome" --args ${FLAGS(p)}"$HOME/.cortex-browser"`,
  linux: (p) => `google-chrome ${FLAGS(p)}"$HOME/.cortex-browser"`,
  windows: (p) => `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" ${FLAGS(p)}"%USERPROFILE%\\.cortex-browser"`,
};

async function loadStatus(): Promise<RealBrowserStatus> {
  const res = await api.browser.real.$get();
  if (!res.ok) throw new Error("status unavailable");
  return res.json();
}

function StatusLine({ status, failed }: { status: RealBrowserStatus | null; failed: boolean }) {
  if (failed) return <p className="text-muted-foreground">Could not check whether a browser answers.</p>;
  if (!status) return <p className="text-muted-foreground">Checking…</p>;
  const where = status.endpoint ?? "no address";
  return (
    <p className="flex items-center gap-2">
      <Dot color={status.reachable ? "bg-success" : "bg-muted-foreground/50"} />
      {status.reachable
        ? `Connected to ${status.browser ?? "a browser"} at ${where}`
        : status.endpoint
          ? `Nothing answers at ${where}`
          : "No debugging port is configured"}
    </p>
  );
}

/** Mounted only while the dialog is open, so the status is read fresh each time. */
function HelpBody() {
  const [os, setOs] = useState<OsId>(detectOs);
  const { data: status, error } = useAsyncResource(loadStatus, "real-browser");
  const port = status?.endpoint ? new URL(status.endpoint).port || "9222" : "9222";

  return (
    <>
      <DialogHeader>
        <DialogTitle>Use my browser</DialogTitle>
      </DialogHeader>
      <p className="text-muted-foreground">
        Browser tools drive a Chromium-based browser on your machine through its remote-debugging port. Firefox and Safari are not supported. Its actions ask
        like any other change: always in Strict, as the decision model decides in Auto.
      </p>
      <StatusLine status={status} failed={!!error} />
      <div className="flex gap-2">
        {(Object.keys(OS_LABEL) as OsId[]).map((id) => (
          <ToggleChip key={id} pressed={os === id} onClick={() => setOs(id)} className="text-xs">
            {OS_LABEL[id]}
          </ToggleChip>
        ))}
      </div>
      <ol className="stack list-decimal gap-3 pl-4">
        <li>
          Start the browser with debugging on. The command opens its own profile folder, so sign in to your sites there once.
          <CodeBlock variant="source" className="mt-1.5">
            {LAUNCH[os](port)}
          </CodeBlock>
        </li>
        <li>Turn on “Use my browser” in this chat’s options.</li>
      </ol>
    </>
  );
}

/** How to start a browser the agent can drive, and whether one answers now. Controlled, so it can outlive the popover that opens it. */
export function RealBrowserHelp({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="stack max-h-[85vh] gap-3 overflow-y-auto text-sm">
        <HelpBody />
      </DialogContent>
    </Dialog>
  );
}
