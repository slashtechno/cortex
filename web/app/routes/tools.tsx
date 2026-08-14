import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";

interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
}

const SOURCE_VARIANT = { builtin: "accent", skill: "warning", mcp: "default" } as const;

// Every tool that actually reaches the run loop — built-in, skill, MCP —
// so this page doubles as the diagnostic for "does the agent really have
// this capability" instead of just "is it configured somewhere."
export default function Tools() {
  const [tools, setTools] = useState<ToolDescription[] | null>(null);

  useEffect(() => {
    api.tools.$get().then(async (r) => setTools((await r.json()).tools));
  }, []);

  return (
    <PageShell wide>
      <PageTitle>Tools</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        Tools available to the agent right now. <Badge variant="success">safe</Badge> tools run in every
        mode; <Badge variant="warning">needs approval</Badge> tools are gated per-capability in ask mode
        and unrestricted in dangerous mode.
      </p>

      {tools === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {tools?.length === 0 && <p className="text-sm text-muted-foreground">No tools available.</p>}

      {tools && tools.length > 0 && (
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Safety</TH>
              <TH>Source</TH>
              <TH>Description</TH>
            </TR>
          </THead>
          <TBody>
            {tools.map((t) => (
              <TR key={t.name}>
                <TD>
                  <code className="text-xs">{t.name}</code>
                </TD>
                <TD>
                  <Badge variant={t.safe ? "success" : "warning"}>{t.safe ? "safe" : "needs approval"}</Badge>
                </TD>
                <TD>
                  <Badge variant={SOURCE_VARIANT[t.source]}>{t.source}</Badge>
                </TD>
                <TD className="max-w-md text-xs text-muted-foreground">{t.description}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </PageShell>
  );
}
