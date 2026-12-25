// Rows as a table with a sticky first row: CSV and TSV text, or each sheet of a spreadsheet behind tabs.
import { useState } from "react";
import { Segmented } from "../../Segmented.tsx";

/** Rows past this are left out; the file itself has them all. */
const MAX_ROWS = 2000;

export type Sheet = { name: string; rows: string[][] };

function Grid({ rows }: { rows: string[][] }) {
  const [head, ...body] = rows.slice(0, MAX_ROWS);
  // The widest row's, since an export often starts with a one-cell title.
  const columns = Array.from({ length: rows.slice(0, MAX_ROWS).reduce((n, r) => Math.max(n, r.length), 0) }, (_, i) => i);
  if (!head) return <p className="text-2 text-ink-3">No rows.</p>;
  return (
    <>
      <div className="max-h-[70dvh] overflow-auto rounded-1 border border-rule">
        <table className="min-w-full border-collapse font-mono text-1 tabular-nums">
          <thead className="sticky top-0 bg-paper-sunk">
            <tr>
              {columns.map((i) => (
                <th key={i} className="border-b border-rule px-2.5 py-1.5 text-left font-medium whitespace-nowrap text-ink">
                  {head[i]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, i) => (
              <tr key={i} className="even:bg-ink-wash/40">
                {columns.map((j) => (
                  <td key={j} className="max-w-80 truncate border-b border-rule px-2.5 py-1 text-ink-2" title={r[j]}>
                    {r[j]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > MAX_ROWS && <p className="mt-3 text-2 text-ink-3">Showing the first {MAX_ROWS} rows. Download the file for all of them.</p>}
    </>
  );
}

export function Table({ sheets }: { sheets: Sheet[] }) {
  const [at, setAt] = useState(0);
  const sheet = sheets[Math.min(at, sheets.length - 1)];
  if (!sheet) return <p className="text-2 text-ink-3">No sheets.</p>;
  return (
    <div className="flex flex-col gap-3">
      {sheets.length > 1 && (
        <Segmented
          label="Sheet"
          value={String(at)}
          onChange={(v) => setAt(Number(v))}
          options={sheets.map((s, i) => ({ value: String(i), label: s.name }))}
          className="w-fit max-w-full overflow-x-auto"
        />
      )}
      <Grid rows={sheet.rows} />
    </div>
  );
}
