import { useCallback, useEffect, useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { useVaultKeys } from "../lib/useVaultKeys.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH } from "../components/ui/table.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { SkillRow } from "../components/SkillRow.tsx";
import { SkillFilesPanel } from "../components/SkillFilesPanel.tsx";
import { Notice } from "../components/Notice.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { useLifecycleActions } from "../features/shared/useLifecycleActions.ts";

interface SkillEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
  integrityOk: boolean | null;
}

export default function Skills() {
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const { keys: vaultKeys, refresh: refreshVaultKeys } = useVaultKeys();
  const [openFiles, setOpenFiles] = useState<Record<string, string> | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [review, setReview] = useState<{ hosts: string[]; redFlags: { pattern: string; message: string }[] } | null>(
    null
  );
  const [editing, setEditing] = useState(false);
  const [draftFiles, setDraftFiles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pendingReject, setPendingReject] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await api.skills.$get();
      if (res.ok) setSkills(await res.json());
      else setError(await extractError(res, "failed to load skills"));
    } catch {
      setError("failed to load skills — check your connection");
    }
    setLoading(false);
  }, []);

  const act = useLifecycleActions(refresh, setError);

  useEffect(() => {
    refresh();
  }, [refresh]);

  function closeFiles() {
    setOpenFiles(null);
    setEditing(false);
    setReview(null);
  }

  async function viewFiles(name: string, status: string) {
    // Deactivated skills keep their files in the active dir, like approved ones; only a pending
    // proposal reads from the proposed dir.
    const query = { status: status === "proposed" ? ("proposed" as const) : ("approved" as const) };
    try {
      const res = await api.skills[":name"].files.$get({ param: { name }, query });
      if (!res.ok) return setError(await extractError(res, "failed to load files"));
      const files = (await res.json()) as Record<string, string>;
      setOpenFiles(files);
      setDraftFiles(files);
      setOpenName(name);
      setEditing(false);
      setError(null);

      const reviewRes = await api.skills[":name"].review.$get({ param: { name }, query });
      setReview(reviewRes.ok ? ((await reviewRes.json()) as NonNullable<typeof review>) : null);
    } catch {
      setError("failed to load files — check your connection");
    }
  }

  const approve = (name: string) => act("approve", () => api.skills[":name"].approve.$post({ param: { name } }));
  const deactivate = (name: string) => act("deactivate", () => api.skills[":name"].deactivate.$post({ param: { name } }));
  const reactivate = (name: string) => act("reactivate", () => api.skills[":name"].reactivate.$post({ param: { name } }));

  // Rejecting a proposal and deleting a skill are the same call; either closes its open file panel.
  async function remove(name: string) {
    const ok = await act("delete", () => api.skills[":name"].$delete({ param: { name } }));
    if (ok && openName === name) closeFiles();
  }

  // Reachable only from the files panel, after the current files were shown for review, so an
  // integrity-failing skill can't be re-trusted with one click.
  async function repair(name: string) {
    if (await act("repair", () => api.skills[":name"].repair.$post({ param: { name } }))) setOpenFiles(null);
  }

  async function saveEdit() {
    if (!openName) return;
    if (await act("save", () => api.skills[":name"].files.$put({ param: { name: openName }, json: { files: draftFiles } }))) {
      setOpenFiles(draftFiles);
      setEditing(false);
    }
  }

  const openSkill = skills.find((s) => s.name === openName);

  return (
    <PageShell wide>
      <PageTitle>Skills</PageTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        Agent-authored tools land here as <code className="text-xs">proposed</code> for review before
        they can run. Secrets can be set inline below; required ones must be set for the skill to
        work, optional ones don't need to be.
      </p>

      {!openFiles && <Notice className="mb-3 text-sm">{error}</Notice>}

      {loading ? (
        <ListSkeleton />
      ) : skills.length === 0 ? (
        <EmptyState message="No skills yet." />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Status</TH>
              <TH>Secrets</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {skills.map((s) => (
              <SkillRow
                key={s.name}
                skill={s}
                vaultKeys={vaultKeys}
                onSecretSaved={refreshVaultKeys}
                onViewFiles={() => viewFiles(s.name, s.status)}
                onApprove={() => approve(s.name)}
                onReject={() => setPendingReject(s.name)}
                onDeactivate={() => deactivate(s.name)}
                onReactivate={() => reactivate(s.name)}
                onDelete={() => setPendingDelete(s.name)}
              />
            ))}
          </TBody>
        </Table>
      )}

      {openFiles && openName && (
        <SkillFilesPanel
          name={openName}
          files={openFiles}
          draftFiles={draftFiles}
          editing={editing}
          editable={["proposed", "deactivated"].includes(openSkill?.status ?? "")}
          repairable={openSkill?.status === "approved" && openSkill?.integrityOk === false}
          error={error}
          hosts={review?.hosts ?? []}
          redFlags={review?.redFlags ?? []}
          onEdit={() => setEditing(true)}
          onSave={saveEdit}
          onCancel={() => {
            setDraftFiles(openFiles);
            setEditing(false);
            setError(null);
          }}
          onClose={closeFiles}
          onChangeFile={(path, content) => setDraftFiles((prev) => ({ ...prev, [path]: content }))}
          onRepair={() => repair(openName)}
        />
      )}

      <ConfirmDialog
        open={pendingReject !== null}
        title="Reject proposal"
        description={pendingReject ? `Reject the pending proposal "${pendingReject}"? This can't be undone.` : ""}
        confirmLabel="Reject"
        onConfirm={async () => {
          if (pendingReject) await remove(pendingReject);
          setPendingReject(null);
        }}
        onCancel={() => setPendingReject(null)}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete skill"
        description={pendingDelete ? `Permanently delete "${pendingDelete}"? This can't be undone.` : ""}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (pendingDelete) await remove(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PageShell>
  );
}
