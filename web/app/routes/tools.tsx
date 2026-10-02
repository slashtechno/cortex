import { useEffect, useMemo, useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { Notice } from "../components/Notice.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Table, THead, TBody, TR, TH, TD } from "../components/ui/table.tsx";
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from "../components/ui/accordion.tsx";
import { ToolNameCode, ToolDescriptionText } from "../components/ToolText.tsx";
import { ListSkeleton } from "../components/ListSkeleton.tsx";
import { SafetyBadge } from "../features/shared/safety.tsx";

interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
  sourceDetail?: string;
}

const SOURCE_VARIANT = { builtin: "accent", skill: "warning", mcp: "default" } as const;
const SOURCE_LABEL = { builtin: "Built-in", skill: "Skills", mcp: "MCP" } as const;
const SOURCE_ORDER: ToolDescription["source"][] = ["builtin", "skill", "mcp"];

// Every tool that reaches the run loop, so this page answers "does the agent really have this tool".
export default function Tools() {
  const [tools, setTools] = useState<ToolDescription[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.tools
      .$get()
      .then(async (r) => {
        if (r.ok) setTools((await r.json()).tools);
        else setError(await extractError(r, "failed to load tools"));
      })
      .catch(() => setError("failed to load tools — check your connection"));
  }, []);

  const bySource = useMemo(() => {
    const groups = new Map<ToolDescription["source"], ToolDescription[]>();
    for (const t of tools ?? []) groups.set(t.source, [...(groups.get(t.source) ?? []), t]);
    return SOURCE_ORDER.filter((s) => groups.has(s)).map((s) => [s, groups.get(s)!] as const);
  }, [tools]);

  // Skill and MCP tools are grouped again by the skill or server they came from.
  function byDetail(sourceTools: ToolDescription[]) {
    const groups = new Map<string, ToolDescription[]>();
    for (const t of sourceTools) {
      const key = t.sourceDetail ?? "";
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  }

  return (
    <PageShell wide>
      <PageTitle>Tools</PageTitle>
      <p className="mb-6 text-sm text-muted-foreground">
        Tools available to the agent right now. <SafetyBadge safe /> tools run without approval;{" "}
        <SafetyBadge safe={false} /> tools cross out to a real destination. Each call is checked on its
        actual content and held for your approval when flagged.
      </p>

      {tools === null && !error && <ListSkeleton />}
      <Notice className="text-sm">{error}</Notice>
      {tools?.length === 0 && <p className="text-sm text-muted-foreground">No tools available.</p>}

      {tools && tools.length > 0 && (
        <Accordion type="multiple" defaultValue={["builtin"]}>
          {bySource.map(([source, sourceTools]) => (
            <AccordionItem key={source} value={source} className="border-b border-border">
              <AccordionTrigger>
                <span className="flex items-center gap-2">
                  <Badge variant={SOURCE_VARIANT[source]}>{SOURCE_LABEL[source]}</Badge>
                  <span className="text-muted-foreground">{sourceTools.length}</span>
                </span>
              </AccordionTrigger>
              <AccordionContent className="flex flex-col gap-4">
                {byDetail(sourceTools).map(([detail, detailTools]) => (
                  <div key={detail || source}>
                    {detail && (
                      <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                        {detail} <span className="font-normal">({detailTools.length})</span>
                      </h3>
                    )}
                    <Table>
                      <THead>
                        <TR>
                          <TH>Name</TH>
                          <TH>Safety</TH>
                          <TH>Description</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {detailTools.map((t) => (
                          <TR key={t.name}>
                            <TD>
                              <ToolNameCode name={t.name} />
                            </TD>
                            <TD>
                              <SafetyBadge safe={t.safe} />
                            </TD>
                            <TD className="max-w-md">
                              <ToolDescriptionText description={t.description} />
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                ))}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
    </PageShell>
  );
}
