import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { Button } from "../components/ui/button.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { SecretField } from "../components/SecretField.tsx";

interface SkillEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  optionalSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
}

const STATUS_VARIANT: Record<string, "success" | "warning" | "default"> = {
  approved: "success",
  proposed: "warning",
  deactivated: "default",
};

export default function Skills() {
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [vaultKeys, setVaultKeys] = useState<string[]>([]);
  const [openFiles, setOpenFiles] = useState<Record<string, string> | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftFiles, setDraftFiles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await api.skills.$get();
    setSkills(await res.json());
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
  }

  async function approve(name: string) {
    const res = await api.skills[":name"].approve.$post({ param: { name } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "approve failed");
    await refresh();
  }

  async function deleteProposal(name: string) {
    if (!window.confirm(`Reject the pending proposal "${name}"? This can't be undone.`)) return;
    const res = await api.skills[":name"].$delete({ param: { name } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "delete failed");
    await refresh();
  }

  async function deleteSkill(name: string) {
    if (!window.confirm(`Permanently delete "${name}"? This can't be undone.`)) return;
    const res = await api.skills[":name"].$delete({ param: { name } });
    if (!res.ok) {
      alert(((await res.json()) as { error?: string }).error ?? "delete failed");
      return;
    }
    if (openName === name) setOpenFiles(null);
    await refresh();
  }

  async function deactivate(name: string) {
    const res = await api.skills[":name"].deactivate.$post({ param: { name } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "deactivate failed");
    await refresh();
  }

  async function reactivate(name: string) {
    const res = await api.skills[":name"].reactivate.$post({ param: { name } });
    if (!res.ok) alert(((await res.json()) as { error?: string }).error ?? "reactivate failed");
    await refresh();
  }

  async function saveEdit() {
    if (!openName) return;
    setError(null);
    const res = await api.skills[":name"].files.$put({ param: { name: openName }, json: { files: draftFiles } });
    if (!res.ok) {
      setError(((await res.json()) as { error?: string }).error ?? "save failed");
      return;
    }
    setOpenFiles(draftFiles);
    setEditing(false);
    await refresh();
  }

  return (
    <PageShell wide>
      <PageTitle>Skills</PageTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        Agent-authored tools land here as <code className="text-xs">proposed</code> for review before
        they can run. Approving hashes the skill's files — any later change to an approved skill's
        files fails that integrity check at load time. Secrets can be set inline below; required
        ones must be set for the skill to work, optional ones don't need to be.
      </p>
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
            <TR key={s.name}>
              <TD className="font-medium">{s.name}</TD>
              <TD>
                <Badge variant={STATUS_VARIANT[s.status] ?? "default"}>{s.status}</Badge>
              </TD>
              <TD>
                {s.requiredSecrets.length === 0 && s.optionalSecrets.length === 0 ? (
                  <span className="text-muted-foreground">—</span>
                ) : (
                  <div className="flex flex-col gap-1">
                    {s.requiredSecrets.map((secretName) => (
                      <SecretField
                        key={secretName}
                        name={secretName}
                        set={vaultKeys.includes(secretName)}
                        onSaved={refreshVaultKeys}
                      />
                    ))}
                    {s.optionalSecrets.map((secretName) => (
                      <SecretField
                        key={secretName}
                        name={secretName}
                        set={vaultKeys.includes(secretName)}
                        optional
                        onSaved={refreshVaultKeys}
                      />
                    ))}
                  </div>
                )}
              </TD>
              <TD>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => viewFiles(s.name, s.status)}>
                    View files
                  </Button>
                  {s.status === "proposed" && (
                    <>
                      <Button size="sm" onClick={() => approve(s.name)}>
                        Approve
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => deleteProposal(s.name)}>
                        Reject
                      </Button>
                    </>
                  )}
                  {s.status === "approved" && (
                    <Button size="sm" variant="destructive" onClick={() => deactivate(s.name)}>
                      Deactivate
                    </Button>
                  )}
                  {s.status === "deactivated" && (
                    <>
                      <Button size="sm" onClick={() => reactivate(s.name)}>
                        Reactivate
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => deleteSkill(s.name)}>
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>

      {openFiles && (
        <Card className="mt-4">
          <CardContent className="pt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">{openName}</h3>
              <div className="flex gap-2">
                {["proposed", "deactivated"].includes(skills.find((s) => s.name === openName)?.status ?? "") &&
                  !editing && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                )}
                {editing && (
                  <>
                    <Button size="sm" onClick={saveEdit}>
                      Save
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDraftFiles(openFiles);
                        setEditing(false);
                        setError(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setOpenFiles(null);
                    setEditing(false);
                  }}
                >
                  close
                </Button>
              </div>
            </div>
            {error && <p className="mb-2 text-xs text-destructive">{error}</p>}
            {Object.entries(editing ? draftFiles : openFiles).map(([path, content]) => (
              <div key={path} className="mb-3">
                <div className="mb-1 text-xs font-semibold text-muted-foreground">{path}</div>
                {editing ? (
                  <textarea
                    value={draftFiles[path]}
                    onChange={(e) => setDraftFiles((prev) => ({ ...prev, [path]: e.target.value }))}
                    rows={Math.min(20, content.split("\n").length + 2)}
                    className="w-full rounded-md border border-border bg-muted p-2 font-mono text-xs"
                  />
                ) : (
                  <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">{content}</pre>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
