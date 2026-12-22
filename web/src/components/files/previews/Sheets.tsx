// A spreadsheet's sheets read in the browser, for the table view.
import { useQuery } from "@tanstack/react-query";
import readXlsxFile from "read-excel-file/browser";
import { Loading } from "../../Page.tsx";
import { FormError } from "../../Form.tsx";
import { Table } from "./Table.tsx";

const cell = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

export default function Sheets({ path, data }: { path: string; data: ArrayBuffer }) {
  const sheets = useQuery({
    queryKey: ["xlsx", path, data.byteLength],
    retry: false,
    queryFn: async () => (await readXlsxFile(new Blob([data]))).map((s) => ({ name: s.sheet, rows: s.data.map((r) => r.map(cell)) })),
  });
  if (sheets.error) return <FormError error={sheets.error} />;
  if (!sheets.data) return <Loading />;
  return <Table sheets={sheets.data} />;
}
