// A device sign-in in progress: the code to type at the provider's page, with copy and a link there.
import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import type { DeviceSignIn } from "@cortex/shared";
import { Button } from "../Form.tsx";

export function DeviceCode({ device }: { device: DeviceSignIn }) {
  const [copied, setCopied] = useState(false);
  const raw = device.verificationUriComplete ?? device.verificationUri;
  // Core keeps only https; checked again so no other scheme becomes a link.
  const page = URL.canParse(raw) && new URL(raw).protocol === "https:" ? raw : null;
  const host = page ? new URL(page).host : raw;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2 border border-signal bg-signal-wash px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-mono text-5 font-medium tracking-widest text-ink select-all">{device.userCode}</p>
        <p role="status" className="text-2 text-signal-ink">
          {device.waiting ? `Enter this code at ${host}. Waiting for it.` : "Cortex stopped waiting for this code. Start again."}
        </p>
      </div>
      {device.waiting && (
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            onClick={async () => {
              await navigator.clipboard.writeText(device.userCode);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check size={14} strokeWidth={1.75} aria-hidden /> : <Copy size={14} strokeWidth={1.75} aria-hidden />} {copied ? "Copied" : "Copy code"}
          </Button>
          {page && (
            <a href={page} target="_blank" rel="noreferrer" className="press inline-flex h-9 items-center gap-1.5 rounded-1 bg-ink px-3 text-3 font-medium text-paper">
              <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Open {host}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
