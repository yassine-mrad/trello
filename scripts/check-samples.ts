/** Prints how each file in ./samples is auto-mapped (npx tsx scripts/check-samples.ts). */
import fs from 'node:fs';
import { parseWorkbook } from '../src/shared/sheet';
import { autoMap, detectDateOrder, prepareRows } from '../src/shared/importMapping';

for (const f of fs.readdirSync('samples')) {
  const wb = parseWorkbook(new Uint8Array(fs.readFileSync('samples/' + f)), f);
  const s = [...wb.sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
  const { mapping } = autoMap(s.headers, s.rows);
  const rows = prepareRows(s.headers, s.rows, { mapping, dateOrder: detectDateOrder(s.rows.flat()) });
  const mapped = Object.entries(mapping).filter(([, v]) => v !== null).map(([k, v]) => `${k}<-${s.headers[v as number]}`);
  console.log(`\n${f} [${s.name}] header row ${s.headerRow + 1}: ${mapped.join(', ')}`);
  for (const r of rows) console.log(`  ${r.task.status.padEnd(11)} ${r.task.priority.padEnd(8)} ${String(r.task.assignee).padEnd(8)} ${r.task.dueDate ?? '-'}  ${r.task.title.slice(0, 40)} ${r.warnings.join(' | ')}`);
}
