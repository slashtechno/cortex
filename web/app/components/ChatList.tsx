import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Plus, X } from "lucide-react";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { groupSessions, type SessionSummary } from "../lib/groupSessions.ts";
import { onEnter } from "../lib/keys.ts";
import { isAwaitingApproval } from "../lib/sessionStatus.ts";
import { BatchApprovalDialog } from "./BatchApprovalDialog.tsx";
import { JobGroupRow } from "./chatList/JobGroupRow.tsx";
import { SessionRow } from "./chatList/SessionRow.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Notice } from "./Notice.tsx";
import { Button } from "./ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Input } from "./ui/input.tsx";

// "sidebar" is a persistent desktop column; "panel" is a toggle-revealed list for mobile.
export function ChatList({
  activeSessionId,
  variant = "panel",
}: {
  activeSessionId: string | null;
  variant?: "sidebar" | "panel";
}) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [jobNames, setJobNames] = useState<Map<string, string>>(new Map());
  const [open, setOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<SessionSummary | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<{ jobId: string; title: string; count: number } | null>(
    null
  );
  const [reviewTarget, setReviewTarget] = useState<{ jobId: string; title: string } | null>(null);
  const [error, setError] = useState("");
  const navigate = useNavigate();

  async function refresh() {
    try {
      const [sessionsRes, jobsRes] = await Promise.all([api.sessions.$get(), api.jobs.$get()]);
      if (sessionsRes.ok) setSessions(await sessionsRes.json());
      if (jobsRes.ok) setJobNames(new Map((await jobsRes.json()).map((j) => [j.id, j.name])));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  // The sidebar stays mounted, so it refreshes when the active session changes: that covers a
  // session created by the first send and switching chats elsewhere.
  useEffect(() => {
    if (variant === "sidebar" || open) refresh();
  }, [variant, open, activeSessionId]);

  // Runs a mutation; on failure shows the error and returns false.
  async function mutate(call: () => Promise<Response>, fallback: string): Promise<boolean> {
    setError("");
    try {
      const res = await call();
      if (res.ok) return true;
      setError(await extractError(res, fallback));
    } catch (err) {
      setError(errorMessage(err));
    }
    return false;
  }

  async function newChat() {
    setError("");
    try {
      const res = await api.sessions.$post({ json: {} });
      if (!res.ok) return setError(await extractError(res, "Couldn't create a chat."));
      const created = await res.json();
      setOpen(false);
      navigate(`/?session=${created.id}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function confirmRename() {
    if (!renameTarget || !renameDraft.trim()) return;
    const ok = await mutate(
      () => api.sessions[":id"].title.$patch({ param: { id: renameTarget.id }, json: { title: renameDraft.trim() } }),
      "Couldn't rename the chat."
    );
    if (ok) setRenameTarget(null);
    await refresh();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const ok = await mutate(() => api.sessions[":id"].$delete({ param: { id: deleteTarget.id } }), "Couldn't delete the chat.");
    const wasActive = deleteTarget.id === activeSessionId;
    setDeleteTarget(null);
    await refresh();
    if (ok && wasActive) navigate("/");
  }

  async function confirmDeleteGroup() {
    if (!deleteGroupTarget) return;
    const { jobId } = deleteGroupTarget;
    const wasActiveInGroup = sessions.some((s) => s.jobId === jobId && s.id === activeSessionId);
    const ok = await mutate(() => api.jobs[":id"].sessions.$delete({ param: { id: jobId } }), "Couldn't delete the chats.");
    setDeleteGroupTarget(null);
    await refresh();
    if (ok && wasActiveInGroup) navigate("/");
  }

  const pendingCount = sessions.filter((s) => isAwaitingApproval(s.status)).length;
  const rows = groupSessions(sessions, jobNames);

  const selectSession = (s: SessionSummary) => {
    setOpen(false);
    navigate(`/?session=${s.id}`);
  };
  const startRename = (s: SessionSummary) => {
    setRenameTarget(s);
    setRenameDraft(s.title ?? "");
  };

  const list = (
    <>
      <Notice className="px-2">{error}</Notice>
      {sessions.length === 0 && <p className="p-2 text-sm text-muted-foreground">No chats yet.</p>}
      {pendingCount > 0 && (
        <p className="px-2 pb-1 text-xs font-medium text-warning">{pendingCount} awaiting your approval</p>
      )}
      {rows.map((r) =>
        r.kind === "group" ? (
          <JobGroupRow
            key={r.jobId}
            title={r.title}
            sessions={r.sessions}
            activeSessionId={activeSessionId}
            onSelect={selectSession}
            onRename={startRename}
            onDelete={setDeleteTarget}
            onReview={() => setReviewTarget({ jobId: r.jobId, title: r.title })}
            onDeleteGroup={() => setDeleteGroupTarget({ jobId: r.jobId, title: r.title, count: r.sessions.length })}
          />
        ) : (
          <SessionRow
            key={r.s.id}
            s={r.s}
            active={r.s.id === activeSessionId}
            onSelect={() => selectSession(r.s)}
            onRename={() => startRename(r.s)}
            onDelete={() => setDeleteTarget(r.s)}
          />
        )
      )}
    </>
  );

  return (
    <>
      {variant === "sidebar" ? (
        <div className="flex h-full flex-col gap-2">
          <Button variant="outline" size="sm" onClick={newChat} className="w-full justify-start gap-2">
            <Plus className="h-4 w-4" /> New chat
          </Button>
          <div className="flex flex-1 flex-col gap-1 overflow-y-auto">{list}</div>
        </div>
      ) : (
        <div className="mb-3">
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)} className="gap-2">
              {open ? <X className="h-4 w-4" /> : null}
              {open ? "Hide chats" : "Chats"}
            </Button>
            <Button variant="outline" size="sm" onClick={newChat} className="gap-2">
              <Plus className="h-4 w-4" /> New chat
            </Button>
          </div>
          {open && (
            <div className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-border p-1">
              {list}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!renameTarget} onOpenChange={(v) => !v && setRenameTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Rename chat</DialogTitle>
          </DialogHeader>
          <Input
            autoFocus
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={onEnter(confirmRename)}
          />
          <Notice>{renameTarget ? error : ""}</Notice>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>
              Cancel
            </Button>
            <Button onClick={confirmRename} disabled={!renameDraft.trim()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Delete chat"
        description={`Delete "${deleteTarget?.title ?? "this chat"}"? This can't be undone.`}
        confirmLabel="Delete"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={!!deleteGroupTarget}
        title="Delete all chats from this job"
        description={`Delete all ${deleteGroupTarget?.count ?? 0} chat(s) from "${deleteGroupTarget?.title ?? "this job"}"? This can't be undone. The job itself keeps running and will create new chats on its own schedule.`}
        confirmLabel="Delete all"
        onConfirm={confirmDeleteGroup}
        onCancel={() => setDeleteGroupTarget(null)}
      />

      {reviewTarget && (
        <BatchApprovalDialog
          jobId={reviewTarget.jobId}
          jobTitle={reviewTarget.title}
          open={!!reviewTarget}
          onOpenChange={(v) => !v && setReviewTarget(null)}
          onDecided={refresh}
        />
      )}
    </>
  );
}
