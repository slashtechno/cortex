import { useEffect, useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH } from "../components/ui/table.tsx";
import { Skeleton } from "../components/ui/skeleton.tsx";
import { EmptyState } from "../components/EmptyState.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { SkillRow } from "../components/SkillRow.tsx";
import { SkillFilesPanel } from "../components/SkillFilesPanel.tsx";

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
  const [vaultKeys, setVaultKeys] = useState<string[]>([]);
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

  async function refresh() {
    const res = await api.skills.$get();
    setSkills(await res.json());
    setLoading(false);
  }

  async function refreshVaultKeys() {
    const res = await api.vault.$get();
    setVaultKeys((await res.json()).keys);
  }

  useEffect(() => {
    refresh();
    refreshVaultKeys();
  }, []);

  async function viewFiles(name: string, status: string) {
    // Deactivated skills' files still live in the active dir (same as approved) —
    // only a genuinely pending proposal reads from the proposed dir.
    const res = await api.skills[":name"].files.$get({
      param: { name },
      query: { status: status === "proposed" ? "proposed" : "approved" },
    });
    const files = (await res.json()) as Record<string, string>;
    setOpenFiles(files);
    setDraftFiles(files);
    setOpenName(name);
    setEditing(false);
    setError(null);

    const reviewRes = await api.skills[":name"].review.$get({
      param: { name },
      query: { status: status === "proposed" ? "proposed" : "approved" },
    });
    setReview(
      reviewRes.ok
        ? ((await reviewRes.json()) as { hosts: string[]; redFlags: { pattern: string; message: string }[] })
        : null
    );
  }

  async function approve(name: string) {
    const res = await api.skills[":name"].approve.$post({ param: { name } });
    if (!res.ok) setError(await extractError(res, "approve failed"));
    await refresh();
  }

  async function deleteProposal(name: string) {
    const res = await api.skills[":name"].$delete({ param: { name } });
    if (!res.ok) setError(await extractError(res, "delete failed"));
    await refresh();
  }

  async function deleteSkill(name: string) {
    const res = await api.skills[":name"].$delete({ param: { name } });
    if (!res.ok) {
      setError(await extractError(res, "delete failed"));
      return;
    }
    if (openName === name) setOpenFiles(null);
    await refresh();
  }

  async function deactivate(name: string) {
    const res = await api.skills[":name"].deactivate.$post({ param: { name } });
    if (!res.ok) setError(await extractError(res, "deactivate failed"));
    await refresh();
  }

  async function reactivate(name: string) {
    const res = await api.skills[":name"].reactivate.$post({ param: { name } });
    if (!res.ok) setError(await extractError(res, "reactivate failed"));
    await refresh();
  }

  // Only ever called from inside the SkillFilesPanel, after the current files have actually been
  // shown for review — never wired directly to a row action, so an integrity-failing skill can't
  // be re-trusted with one click sight-unseen.
  async function repair(name: string) {
    const res = await api.skills[":name"].repair.$post({ param: { name } });
    if (!res.ok) {
      setError(await extractError(res, "repair failed"));
      return;
    }
    setOpenFiles(null);
    await refresh();
  }

  async function saveEdit() {
    if (!openName) return;
    setError(null);
    const res = await api.skills[":name"].files.$put({ param: { name: openName }, json: { files: draftFiles } });
    if (!res.ok) {
      setError(await extractError(res, "save failed"));
      return;
    }
    setOpenFiles(draftFiles);
    setEditing(false);
    await refresh();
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

      {error && !openFiles && <p className="mb-3 text-sm text-destructive">{error}</p>}

      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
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
          onClose={() => {
            setOpenFiles(null);
            setEditing(false);
            setReview(null);
          }}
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
          if (pendingReject) await deleteProposal(pendingReject);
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
          if (pendingDelete) await deleteSkill(pendingDelete);
          setPendingDelete(null);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </PageShell>
  );
}
