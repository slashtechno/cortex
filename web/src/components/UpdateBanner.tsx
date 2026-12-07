// A newer Cortex release: its notes, the command that updates, and Dismiss.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpCircle, Copy, X } from "lucide-react";
import type { UpdateNotice } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { useToast } from "./Toaster.tsx";

export function UpdateBanner() {
  const qc = useQueryClient();
  const toast = useToast();
  const notice = useQuery({ queryKey: ["update-notice"], queryFn: api.updateNotice, staleTime: 3_600_000 });
  if (!notice.data) return null;
  return (
    <UpdateBar
      notice={notice.data}
      onDismiss={() =>
        api.dismissUpdate().then(
          () => qc.setQueryData(["update-notice"], null),
          (e: Error) => toast.add({ title: "Dismiss failed", description: e.message, type: "error" }),
        )
      }
    />
  );
}

export function UpdateBar({ notice: n, onDismiss }: { notice: NonNullable<UpdateNotice>; onDismiss: () => void }) {
  const toast = useToast();
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-paper-sunk px-[var(--gutter)] py-2 text-2">
      <ArrowUpCircle size={16} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-2" />
      <span className="text-ink">
        Cortex {n.version} is out.{" "}
        <a href={n.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          Release notes
        </a>
      </span>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(n.command).then(
            () => toast.add({ title: "Command copied" }),
            () => {},
          )
        }
        className="press inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-1 px-1.5 py-0.5 font-mono text-1 text-ink-2"
        title="Copy the command"
      >
        <span className="truncate">{n.command}</span>
        <Copy size={12} strokeWidth={1.75} aria-hidden className="shrink-0" />
      </button>
      <button type="button" aria-label="Dismiss" onClick={onDismiss} className="press ml-auto inline-flex size-7 items-center justify-center rounded-1 text-ink-3">
        <X size={14} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}
