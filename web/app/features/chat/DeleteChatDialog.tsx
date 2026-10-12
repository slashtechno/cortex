import { useState } from "react";
import { deleteChat } from "../../lib/chatActions.ts";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";

/** Confirms, deletes, then reports back so the caller can leave the chat if it was open. */
export function DeleteChatDialog({ chatId, title, onClose, onDeleted }: { chatId: string | null; title: string; onClose: () => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  async function confirm() {
    if (!chatId) return;
    setBusy(true);
    const ok = await deleteChat(chatId);
    setBusy(false);
    if (ok) {
      onClose();
      onDeleted();
    }
  }
  return (
    <ConfirmDialog
      open={chatId !== null}
      title={`Delete "${title || "New chat"}"?`}
      description="Its messages and its folder are removed for good. Apps it built keep running unless they are stored in that folder."
      confirmLabel="Delete chat"
      busyLabel="Deleting…"
      destructive
      busy={busy}
      onConfirm={() => void confirm()}
      onCancel={onClose}
    />
  );
}
