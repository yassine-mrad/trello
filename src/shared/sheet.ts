import * as XLSX from 'xlsx';
import { type Cell, decodeText, detectHeaderRow } from './importMapping.js';

export interface ParsedSheet {
  name: string;
  /** 0-based index of the header row in the spreadsheet (row 1 = 0). */
  headerRow: number;
  headers: string[];
  /** Data rows below the header, blank rows kept so indexes match spreadsheet rows. */
  rows: Cell[][];
  /** Number of non-blank data rows. */
  dataRows: number;
}

export interface ParsedWorkbook {
  sheets: ParsedSheet[];
}

export const MAX_IMPORT_ROWS = 5000;

/** Parses .xlsx / .xls / .csv / .tsv / .ods bytes into header + data rows per sheet. */
export function parseWorkbook(bytes: Uint8Array, fileName: string): ParsedWorkbook {
  const isText = /\.(csv|tsv|txt)$/i.test(fileName);
  const wb = isText
    ? // raw: keep text as-is; ambiguous dd/mm vs mm/dd dates are resolved by our own parser.
      XLSX.read(decodeText(bytes), { type: 'string', raw: true, dense: true })
    : XLSX.read(bytes, { type: 'array', cellDates: true, dense: true });

  const sheets: ParsedSheet[] = [];
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const all = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
    const isBlank = (r: Cell[] | undefined) => !r || r.every((c) => c === null || c === '');
    while (all.length && isBlank(all[all.length - 1])) all.pop();
    if (!all.length) continue;
    const firstRow = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0; // sheets may not start at row 1
    const local = detectHeaderRow(all);
    const width = Math.max(...all.slice(local, local + 200).map((r) => r.length));
    const headers = Array.from({ length: width }, (_, i) => {
      const h = all[local]?.[i];
      return h === null || h === undefined ? '' : String(h).trim();
    });
    const rows = all.slice(local + 1, local + 1 + MAX_IMPORT_ROWS).map((r) => Array.from({ length: width }, (_, i) => r?.[i] ?? null));
    const dataRows = rows.filter((r) => !isBlank(r)).length;
    sheets.push({ name, headerRow: firstRow + local, headers, rows, dataRows });
  }
  return { sheets };
}
