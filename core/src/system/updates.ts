// The daily release check: GitHub's latest release for the build's repository, shown as a banner when newer than this image.
import type { ReleaseInfo, UpdateNotice } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import { UPDATE_COMMAND } from "./version.ts";

const DAY = 86_400_000;

export type Updates = ReturnType<typeof createUpdates>;

export function createUpdates(o: { store: Store; version: string; repo: string | null; fetch?: typeof fetch; now?: () => number }) {
  const { store } = o;
  const now = o.now ?? Date.now;
  const get = o.fetch ?? fetch;
  const latest = (): ReleaseInfo | null => {
    const r = store.home().latestRelease;
    return r ? (JSON.parse(r) as ReleaseInfo) : null;
  };
  const enabled = () => !!o.repo && !!store.home().updateCheck;
  const newer = (r: ReleaseInfo | null) => !!r && Bun.semver.order(r.version, o.version) > 0;

  return {
    enabled,
    latest,
    state: () => ({ enabled: enabled(), repo: o.repo, latest: latest(), checkedAt: store.home().releaseCheckedAt, available: newer(latest()) }),

    /** Asks GitHub at most once a day; off when switched off or when the build names no repository. */
    async tick(force = false): Promise<void> {
      if (!enabled()) return;
      const at = store.home().releaseCheckedAt;
      if (!force && at && now() - at < DAY) return;
      store.setHome({ releaseCheckedAt: now() });
      const res = await get(`https://api.github.com/repos/${o.repo}/releases/latest`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "cortex-release-check" },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`The release check answered ${res.status}.`);
      const b = (await res.json()) as { tag_name?: string; html_url?: string };
      const version = b.tag_name?.replace(/^v/, "");
      if (!version || !b.html_url?.startsWith("https://github.com/")) throw new Error("The release check's answer had no version.");
      store.setHome({ latestRelease: JSON.stringify({ version, url: b.html_url } satisfies ReleaseInfo) });
      store.changed("access", "release");
    },

    notice(): UpdateNotice {
      const r = latest();
      if (!enabled() || !r || !newer(r) || store.home().dismissedRelease === r.version) return null;
      return { version: r.version, url: r.url, command: UPDATE_COMMAND };
    },

    dismiss() {
      const r = latest();
      if (r) store.setHome({ dismissedRelease: r.version });
    },

    setEnabled(on: boolean) {
      store.setHome({ updateCheck: on ? 1 : 0 });
    },
  };
}
