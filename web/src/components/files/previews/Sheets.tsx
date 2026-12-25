// A spreadsheet's sheets read in the browser, for the table view.
import { useQuery } from "@tanstack/react-query";
import readXlsxFile from "read-excel-file/browser";
import { Loading } from "../../Page.tsx";
import { FormError } from "../../Form.tsx";
import { Table } from "./Table.tsx";

/** A date, with its time unless that is midnight; a time alone, which a sheet keeps as a moment on its day zero. */
function moment(v: Date): string {
  const [day, clock] = v.toISOString().slice(0, 19).replace(/:00$/, "").split("T") as [string, string];
  return v.getUTCFullYear() < 1900 ? clock : clock === "00:00" ? day : `${day} ${clock}`;
}
export const cell = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? moment(v) : String(v));

export default function Sheets({ path, data, version }: { path: string; data: ArrayBuffer; version: number }) {
  const sheets = useQuery({
    queryKey: ["xlsx", path, version],
    retry: false,
    queryFn: async () => (await readXlsxFile(new Blob([data]))).map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(cell)) })),
  });
  if (sheets.error) return <FormError error={sheets.error} />;
  if (!sheets.data) return <Loading />;
  return <Table sheets={sheets.data} />;
}
