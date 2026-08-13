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

export default function Skills() {
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [openFiles, setOpenFiles] = useState<Record<string, string> | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);

  async function refresh() {
    const res = await api.skills.$get();
    setSkills(await res.json());
  }

  useEffect(() => {
    refresh();
  }, []);

  async function viewFiles(name: string, status: string) {
    const res = await api.skills[":name"].files.$get({
      param: { name },
      query: { status: status === "approved" ? "approved" : "proposed" },
    });
    setOpenFiles(await res.json());
    setOpenName(name);
  }

  async function approve(name: string) {
    const res = await api.skills[":name"].approve.$post({ param: { name } });
    if (!res.ok) {
      const body = await res.json();
      alert(body.error ?? "approve failed");
    }
    await refresh();
  }

  async function reject(name: string) {
    await api.skills[":name"].reject.$post({ param: { name } });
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
                <Badge variant={s.status === "approved" ? "success" : "warning"}>{s.status}</Badge>
              </TD>
              <TD className="text-muted-foreground">{s.requiredSecrets.join(", ") || "—"}</TD>
              <TD>
                <div className="flex gap-2">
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
              <Button size="sm" variant="ghost" onClick={() => setOpenFiles(null)}>
                close
              </Button>
            </div>
            {Object.entries(openFiles).map(([path, content]) => (
              <div key={path} className="mb-3">
                <div className="mb-1 text-xs font-semibold text-muted-foreground">{path}</div>
                <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs">{content}</pre>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
