import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { Button } from "../components/ui/button.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";

interface SkillEntry {
  name: string;
  status: string;
  requiredSecrets: string[];
  proposedAt: string;
  approvedAt: string | null;
}

interface RejectionEntry {
  name: string;
  reason: string | null;
  rejectedAt: string;
}

const STATUS_VARIANT: Record<string, "success" | "warning" | "default"> = {
  approved: "success",
  proposed: "warning",
  deactivated: "default",
};

export default function Skills() {
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [rejections, setRejections] = useState<RejectionEntry[]>([]);
  const [showRejections, setShowRejections] = useState(false);
  const [openFiles, setOpenFiles] = useState<Record<string, string> | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftFiles, setDraftFiles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await api.skills.$get();
    setSkills(await res.json());
  }

  async function refreshRejections() {
    const res = await api.skills.rejected.$get();
    setRejections(await res.json());
  }

  useEffect(() => {
    refresh();
  }, []);

  async function viewFiles(name: string, status: string) {
    const res = await api.skills[":name"].files.$get({
      param: { name },
      query: { status: status === "approved" ? "approved" : "proposed" },
    });
    const files = await res.json();
    setOpenFiles(files);
    setDraftFiles(files);
    setOpenName(name);
    setEditing(false);
    setError(null);
  }

  async function approve(name: string) {
    const res = await api.skills[":name"].approve.$post({ param: { name } });
    if (!res.ok) alert((await res.json()).error ?? "approve failed");
    await refresh();
  }

  async function reject(name: string) {
    const reason = window.prompt(`Why is "${name}" being rejected? (kept for reference on re-proposal)`) ?? undefined;
    await api.skills[":name"].reject.$post({ param: { name }, json: { reason } });
    await refresh();
    if (showRejections) await refreshRejections();
  }

  async function deleteProposal(name: string) {
    if (!window.confirm(`Delete the pending proposal "${name}"? This won't be kept anywhere — use Reject instead if you want a reason on record.`)) return;
    const res = await api.skills[":name"].$delete({ param: { name } });
    if (!res.ok) alert((await res.json()).error ?? "delete failed");
    await refresh();
  }

  async function deactivate(name: string) {
    const res = await api.skills[":name"].deactivate.$post({ param: { name } });
    if (!res.ok) alert((await res.json()).error ?? "deactivate failed");
    await refresh();
  }

  async function reactivate(name: string) {
    const res = await api.skills[":name"].reactivate.$post({ param: { name } });
    if (!res.ok) alert((await res.json()).error ?? "reactivate failed");
    await refresh();
  }

  async function saveEdit() {
    if (!openName) return;
    setError(null);
    const res = await api.skills[":name"].files.$put({ param: { name: openName }, json: { files: draftFiles } });
    if (!res.ok) {
      setError((await res.json()).error ?? "save failed");
      return;
    }
    setOpenFiles(draftFiles);
    setEditing(false);
    await refresh();
  }

  return (
    <PageShell>
      <PageTitle>Skills</PageTitle>
      <p className="mb-3 text-sm text-muted-foreground">
        Agent-authored tools land here as <code className="text-xs">proposed</code> for review before
        they can run. Approving hashes the skill's files — any later change to an approved skill's
        files fails that integrity check at load time. Required secrets (if any) still need setting
        under <code className="text-xs">Vault</code>.
      </p>
      <Table>
        <THead>
          <TR>
            <TH>Name</TH>
            <TH>Status</TH>
            <TH>Required secrets</TH>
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
              <TD className="text-muted-foreground">{s.requiredSecrets.join(", ") || "—"}</TD>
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
                      <Button size="sm" variant="destructive" onClick={() => reject(s.name)}>
                        Reject
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => deleteProposal(s.name)}>
                        Delete
                      </Button>
                    </>
                  )}
                  {s.status === "approved" && (
                    <Button size="sm" variant="destructive" onClick={() => deactivate(s.name)}>
                      Deactivate
                    </Button>
                  )}
                  {s.status === "deactivated" && (
                    <Button size="sm" onClick={() => reactivate(s.name)}>
                      Reactivate
                    </Button>
                  )}
                </div>
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>

      <div className="mt-4">
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            const next = !showRejections;
            setShowRejections(next);
            if (next) await refreshRejections();
          }}
        >
          {showRejections ? "Hide" : "Show"} recently rejected
        </Button>
        {showRejections && (
          <Card className="mt-2">
            <CardContent className="pt-4">
              {rejections.length === 0 ? (
                <p className="text-sm text-muted-foreground">No rejections recorded.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {rejections.map((r, i) => (
                    <li key={i} className="border-b border-border pb-2 last:border-0">
                      <span className="font-medium">{r.name}</span>{" "}
                      <span className="text-xs text-muted-foreground">{new Date(r.rejectedAt).toLocaleString()}</span>
                      {r.reason && <div className="text-muted-foreground">{r.reason}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {openFiles && (
        <Card className="mt-4">
          <CardContent className="pt-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-semibold">{openName}</h3>
              <div className="flex gap-2">
                {skills.find((s) => s.name === openName)?.status === "proposed" && !editing && (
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
