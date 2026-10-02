import { Table, THead, TBody, TR, TH } from "../../components/ui/table.tsx";
import { McpServerCard } from "./McpServerCard.tsx";
import { McpServerRow, MCP_TABLE_COLUMNS } from "./McpServerRow.tsx";
import type { McpServerCtx, McpServerEntry } from "./types.ts";

// Table at md and up, stacked cards below it: the auth cell needs more room than a phone's table gives.
export function McpServerTable({ servers, ctx }: { servers: McpServerEntry[]; ctx: McpServerCtx }) {
  if (servers.length === 0) {
    return <p className="py-4 text-center text-sm text-muted-foreground">No MCP servers configured.</p>;
  }
  return (
    <>
      <div className="flex flex-col gap-3 md:hidden">
        {servers.map((s) => (
          <McpServerCard key={s.id} server={s} ctx={ctx} />
        ))}
      </div>
      <div className="hidden md:block">
        <Table>
          <THead>
            <TR>
              <TH>ID</TH>
              <TH>URL</TH>
              <TH title="Manual: one row per header this server needs. OAuth: the MCP authorization spec's login flow.">Auth</TH>
              <TH>Status</TH>
              <TH>Default</TH>
              <TH>Test connection</TH>
              <TH>Tools</TH>
              <TH></TH>
            </TR>
          </THead>
          <TBody>
            {servers.map((s) => (
              <McpServerRow key={s.id} server={s} ctx={ctx} />
            ))}
          </TBody>
        </Table>
      </div>
    </>
  );
}
