// One of the user's own browsers in its row: the sites it allows, and its extension.
import type { LinkState } from "@cortex/shared";
import { Button } from "../Form.tsx";
import { ExtensionDownload } from "./BrowserForm.tsx";

export function BrowserDetails({ link, onReconnect }: { link: LinkState; onReconnect: () => void }) {
  const { now = [], always = [] } = link.sites ?? {};
  return (
    <>
      <div>
        <p className="text-2 text-ink-3">Allowed sites</p>
        {[...now, ...always].map((s, i) => (
          <p key={s} className="mt-1 font-mono text-2 break-all text-ink">
            {s} {i < now.length && <span className="font-sans text-ink-3">for now</span>}
          </p>
        ))}
        <p className="mt-1 text-2 text-ink-2">{link.sites ? "Allow or remove a site from the Cortex icon in that browser." : "Shown once this browser connects."}</p>
      </div>
      <div>
        <p className="text-2 text-ink-3">Extension</p>
        <p className="mt-1 text-2 text-ink-2">
          {link.outdated ? "Out of date. " : ""}To update or repair it, replace its folder with a new download, then press Reload in chrome://extensions.
          {!link.online && " If you installed it again, press Connect again."}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <ExtensionDownload />
          {!link.online && (
            <Button size="sm" onClick={onReconnect}>
              Connect again
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
