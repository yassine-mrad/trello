import { useMemo, useRef, useState, type DragEvent } from 'react';
import { DEFAULT_STATUS, type ImportResult, PRIORITIES, PRIORITY_LABELS, type Priority, STATUSES, STATUS_LABELS, type Status, normalizeTitle } from '../../shared/domain';
import {
  type Cell,
  type DateOrder,
  FIELDS,
  type FieldKey,
  type Mapping,
  autoMap,
  detectDateOrder,
  distinctValues,
  normalizePriority,
  normalizeStatus,
  prepareRows,
} from '../../shared/importMapping';
import { MAX_IMPORT_ROWS, type ParsedWorkbook, parseWorkbook } from '../../shared/sheet';
import { post } from '../lib/api';
import { useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { Icon, PageHeader, PriorityBadge, Spinner, StatusBadge } from '../components/ui';

const MAX_BYTES = 15 * 1024 * 1024;
const BATCH = 100;
const ACCEPT = '.xlsx,.xls,.xlsm,.csv,.tsv,.ods';

type Stage = 'pick' | 'map' | 'importing' | 'done';

export default function ImportPage() {
  const { tasks, refresh } = useStore();
  const [stage, setStage] = useState<Stage>('pick');
  const [fileName, setFileName] = useState('');
  const [book, setBook] = useState<ParsedWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [confidence, setConfidence] = useState<Partial<Record<FieldKey, number>>>({});
  const [dateOrder, setDateOrder] = useState<DateOrder>('dmy');
  const [statusOverrides, setStatusOverrides] = useState<Record<string, Status>>({});
  const [priorityOverrides, setPriorityOverrides] = useState<Record<string, Priority>>({});
  const [defaultStatus, setDefaultStatus] = useState<Status>(DEFAULT_STATUS);
  const [defaultPriority, setDefaultPriority] = useState<Priority>('medium');
  const [appendUnmapped, setAppendUnmapped] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<ImportResult | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const sheet = book?.sheets[sheetIdx];

  function selectSheet(b: ParsedWorkbook, idx: number) {
    const s = b.sheets[idx];
    setSheetIdx(idx);
    const auto = autoMap(s.headers, s.rows.slice(0, 50));
    setMapping(auto.mapping);
    setConfidence(auto.confidence);
    const dateCols = [auto.mapping.dueDate, auto.mapping.startDate].filter((c): c is number => c !== null);
    setDateOrder(detectDateOrder(s.rows.flatMap((r) => dateCols.map((c) => r[c]))));
    setStatusOverrides({});
    setPriorityOverrides({});
    setExcluded(new Set());
  }

  async function loadFile(file: File) {
    setError(null);
    if (!/\.(xlsx|xls|xlsm|csv|tsv|ods)$/i.test(file.name)) return setError('Unsupported file type. Use .xlsx, .xls, .csv or .ods.');
    if (file.size > MAX_BYTES) return setError('File is too large (max 15 MB).');
    setParsing(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Parsing happens in the browser; only the mapped rows are sent to the server.
      const b = parseWorkbook(bytes, file.name);
      const usable = b.sheets.filter((s) => s.dataRows > 0);
      if (!usable.length) throw new Error('No data found in this file.');
      const parsed = { sheets: usable };
      setBook(parsed);
      setFileName(file.name);
      // Prefer the sheet whose headers look most like a task list.
      const best = usable
        .map((s, i) => ({ i, n: Object.values(autoMap(s.headers).mapping).filter((v) => v !== null).length }))
        .sort((a, b2) => b2.n - a.n)[0].i;
      selectSheet(parsed, best);
      setStage('map');
    } catch (e) {
      setError(`Could not read this file: ${(e as Error).message}`);
    } finally {
      setParsing(false);
    }
  }

  const prepared = useMemo(() => {
    if (!sheet || !mapping) return [];
    return prepareRows(sheet.headers, sheet.rows, { mapping, dateOrder, statusOverrides, priorityOverrides, defaultStatus, defaultPriority, appendUnmapped });
  }, [sheet, mapping, dateOrder, statusOverrides, priorityOverrides, defaultStatus, defaultPriority, appendUnmapped]);

  const dup = useMemo(() => {
    const existing = new Set(tasks.map((t) => normalizeTitle(t.title)));
    const seen = new Set<string>();
    const res = new Map<number, 'existing' | 'file'>();
    for (const r of prepared) {
      const k = normalizeTitle(r.task.title);
      if (!k) continue;
      if (existing.has(k)) res.set(r.source, 'existing');
      else if (seen.has(k)) res.set(r.source, 'file');
      seen.add(k);
    }
    return res;
  }, [prepared, tasks]);

  const valid = prepared.filter((r) => !r.errors.length && !excluded.has(r.source));
  const toSend = skipDuplicates ? valid.filter((r) => !dup.has(r.source)) : valid;
  const invalidCount = prepared.filter((r) => r.errors.length).length;
  const warnCount = prepared.filter((r) => r.warnings.length && !r.errors.length).length;

  async function runImport() {
    setStage('importing');
    setProgress({ done: 0, total: toSend.length });
    const total: ImportResult = { created: 0, skipped: [], failed: [] };
    for (let i = 0; i < toSend.length; i += BATCH) {
      const chunk = toSend.slice(i, i + BATCH);
      try {
        const r = await post<ImportResult>('/import', { rows: chunk.map((c) => c.task), skipDuplicates, source: fileName.slice(0, 200) });
        total.created += r.created;
        // Map batch indexes back to spreadsheet row numbers.
        total.skipped.push(...r.skipped.map((s) => ({ ...s, index: chunk[s.index].source })));
        total.failed.push(...r.failed.map((f) => ({ ...f, index: chunk[f.index].source })));
      } catch (e) {
        total.failed.push(...chunk.map((c) => ({ index: c.source, title: c.task.title, error: (e as Error).message })));
      }
      setProgress({ done: Math.min(i + BATCH, toSend.length), total: toSend.length });
    }
    // Rows rejected locally are reported too.
    for (const r of prepared) if (r.errors.length) total.failed.push({ index: r.source, title: r.task.title || '(empty)', error: r.errors.join(', ') });
    if (skipDuplicates) for (const r of valid) if (dup.has(r.source)) total.skipped.push({ index: r.source, title: r.task.title, reason: dup.get(r.source) === 'existing' ? 'Already exists' : 'Duplicate row in file' });
    total.failed.sort((a, b) => a.index - b.index);
    total.skipped.sort((a, b) => a.index - b.index);
    setResult(total);
    setStage('done');
    void refresh();
  }

  function reset() {
    setStage('pick');
    setBook(null);
    setMapping(null);
    setResult(null);
    setError(null);
    if (input.current) input.current.value = '';
  }

  const rowNo = (source: number) => (sheet ? sheet.headerRow + source + 2 : source + 1);

  return (
    <div>
      <PageHeader title="Import from Excel" subtitle="Upload a spreadsheet, check how its columns map to task fields, then import." />

      {stage === 'pick' && (
        <div
          onDragOver={(e) => (e.preventDefault(), setDragOver(true))}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e: DragEvent) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files[0];
            if (f) void loadFile(f);
          }}
          className={`card flex flex-col items-center justify-center border-2 border-dashed px-6 py-16 text-center transition ${dragOver ? 'border-accent bg-accent/5' : ''}`}
        >
          <div className="mb-3 rounded-full bg-accent/10 p-3 text-accent">
            <Icon name="upload" className="size-7" />
          </div>
          <h2 className="font-semibold">Drop your spreadsheet here</h2>
          <p className="mt-1 max-w-md text-sm text-ink-2">
            .xlsx, .xls, .csv or .ods — any layout. Column names like <i>Task, Title, Status, Assignee, Owner, Deadline, Module</i> (English or French) are recognized automatically, and you can
            adjust the mapping.
          </p>
          <button className="btn-primary mt-5" onClick={() => input.current?.click()} disabled={parsing}>
            {parsing ? <Spinner /> : <Icon name="file" />} {parsing ? 'Reading file…' : 'Choose a file'}
          </button>
          <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])} />
          {error && <p className="mt-4 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
        </div>
      )}

      {stage === 'map' && sheet && mapping && (
        <div className="space-y-4">
          <div className="card flex flex-wrap items-center gap-3 p-4">
            <Icon name="file" className="size-5 text-accent" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{fileName}</div>
              <div className="text-xs text-ink-3">
                {sheet.dataRows} data rows · header found on row {sheet.headerRow + 1}
                {sheet.rows.length >= MAX_IMPORT_ROWS && ` · limited to the first ${MAX_IMPORT_ROWS} rows`}
              </div>
            </div>
            {book!.sheets.length > 1 && (
              <select className="input w-auto" value={sheetIdx} onChange={(e) => selectSheet(book!, Number(e.target.value))} aria-label="Sheet">
                {book!.sheets.map((s, i) => (
                  <option key={s.name} value={i}>
                    Sheet: {s.name} ({s.dataRows} rows)
                  </option>
                ))}
              </select>
            )}
            <button className="btn-ghost" onClick={reset}>
              Choose another file
            </button>
          </div>

          <section className="card p-4">
            <h2 className="font-semibold">1. Column mapping</h2>
            <p className="mb-3 text-sm text-ink-2">We matched your columns to task fields. Change any of them if needed.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map((f) => {
                const col = mapping[f.key];
                const sample = col === null ? '' : sheet.rows.map((r) => r[col]).find((v) => v !== null && v !== '');
                const conf = confidence[f.key];
                return (
                  <label key={f.key} className="block rounded-lg border border-line p-3">
                    <span className="mb-1 flex items-center gap-2 text-sm font-medium">
                      {f.label}
                      {f.required && <span className="text-danger">*</span>}
                      {col !== null && conf !== undefined && (
                        <span className={`chip ml-auto ${conf >= 0.75 ? 'bg-st-completed/15 text-ink' : 'bg-st-in_progress/15 text-ink'}`}>{conf >= 0.75 ? 'Auto-matched' : 'Best guess'}</span>
                      )}
                    </span>
                    <select
                      className={`input ${f.required && col === null ? 'border-danger' : ''}`}
                      value={col ?? ''}
                      onChange={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        setMapping((m) => {
                          const next = { ...m! };
                          // A column feeds one field: unassign it elsewhere.
                          if (v !== null) for (const k of Object.keys(next) as FieldKey[]) if (next[k] === v) next[k] = null;
                          next[f.key] = v;
                          return next;
                        });
                        setConfidence((c) => ({ ...c, [f.key]: undefined }));
                      }}
                    >
                      <option value="">— Not imported —</option>
                      {sheet.headers.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `Column ${colName(i)} (no header)`}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block truncate text-xs text-ink-3">{sample !== undefined && sample !== '' ? `e.g. ${preview(sample)}` : ' '}</span>
                  </label>
                );
              })}
            </div>
            {mapping.title === null && <p className="mt-3 text-sm text-danger">Choose which column contains the task title.</p>}
          </section>

          <ValueMapping
            title="2. Status values"
            values={distinctValues(sheet.rows, mapping.status)}
            options={STATUSES.map((s) => [s, STATUS_LABELS[s]])}
            auto={(v) => normalizeStatus(v)}
            overrides={statusOverrides}
            setOverride={(k, v) => setStatusOverrides((o) => ({ ...o, [k]: v as Status }))}
            fallback={defaultStatus}
            setFallback={(v) => setDefaultStatus(v as Status)}
            noColumn="No status column: every task will get the default status."
          />
          <ValueMapping
            title="3. Priority values"
            values={distinctValues(sheet.rows, mapping.priority)}
            options={PRIORITIES.map((p) => [p, PRIORITY_LABELS[p]])}
            auto={(v) => normalizePriority(v)}
            overrides={priorityOverrides}
            setOverride={(k, v) => setPriorityOverrides((o) => ({ ...o, [k]: v as Priority }))}
            fallback={defaultPriority}
            setFallback={(v) => setDefaultPriority(v as Priority)}
            noColumn="No priority column: every task will get the default priority."
          />

          <section className="card p-4">
            <h2 className="mb-3 font-semibold">4. Options</h2>
            <div className="flex flex-col gap-3 text-sm">
              {(mapping.dueDate !== null || mapping.startDate !== null) && (
                <label className="flex flex-wrap items-center gap-2">
                  Dates like 03/04/2026 mean
                  <select className="input w-auto py-1" value={dateOrder} onChange={(e) => setDateOrder(e.target.value as DateOrder)}>
                    <option value="dmy">day/month/year (3 April)</option>
                    <option value="mdy">month/day/year (March 4)</option>
                  </select>
                </label>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={skipDuplicates} onChange={(e) => setSkipDuplicates(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                Skip duplicates (same title as an existing task or an earlier row)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={appendUnmapped} onChange={(e) => setAppendUnmapped(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                Add the other (unmapped) columns to the description
              </label>
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-line p-4">
              <h2 className="mr-auto font-semibold">5. Preview</h2>
              <span className="chip bg-st-completed/15 text-ink">{valid.length} ready</span>
              {dup.size > 0 && <span className="chip bg-st-in_progress/15 text-ink">{dup.size} possible duplicates</span>}
              {warnCount > 0 && <span className="chip bg-st-in_progress/15 text-ink">{warnCount} with warnings</span>}
              {invalidCount > 0 && <span className="chip bg-danger/12 text-danger">{invalidCount} invalid (will be skipped)</span>}
            </div>
            <div className="scroll-thin max-h-[28rem] overflow-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-surface text-left text-ink-2 shadow-[0_1px_0_var(--color-line)]">
                  <tr>
                    <th className="px-3 py-2">
                      <span className="sr-only">Include</span>
                    </th>
                    <th className="px-2 py-2">Row</th>
                    <th className="px-2 py-2">Title</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">Priority</th>
                    <th className="px-2 py-2">Assignee</th>
                    <th className="px-2 py-2">Due</th>
                    <th className="px-2 py-2">Module</th>
                    <th className="px-2 py-2">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {prepared.slice(0, 300).map((r) => {
                    const bad = r.errors.length > 0;
                    const d = dup.get(r.source);
                    const off = excluded.has(r.source) || bad || (skipDuplicates && !!d);
                    return (
                      <tr key={r.source} className={`border-b border-line/60 align-top ${off ? 'opacity-45' : ''}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--color-accent)]"
                            disabled={bad}
                            checked={!bad && !excluded.has(r.source)}
                            aria-label={`Include row ${rowNo(r.source)}`}
                            onChange={(e) =>
                              setExcluded((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.delete(r.source);
                                else n.add(r.source);
                                return n;
                              })
                            }
                          />
                        </td>
                        <td className="px-2 py-2 text-ink-3 tabular-nums">{rowNo(r.source)}</td>
                        <td className="max-w-xs px-2 py-2 font-medium">
                          <span className="line-clamp-2">{r.task.title || <i className="text-ink-3">empty</i>}</span>
                        </td>
                        <td className="px-2 py-2">
                          <StatusBadge status={r.task.status} />
                        </td>
                        <td className="px-2 py-2">
                          <PriorityBadge priority={r.task.priority} />
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">{r.task.assignee ?? <span className="text-ink-3">—</span>}</td>
                        <td className="px-2 py-2 whitespace-nowrap">{r.task.dueDate ?? <span className="text-ink-3">—</span>}</td>
                        <td className="max-w-40 truncate px-2 py-2">{r.task.category ?? <span className="text-ink-3">—</span>}</td>
                        <td className="max-w-64 px-2 py-2">
                          {r.errors.map((e) => (
                            <div key={e} className="text-danger">
                              ✕ {e}
                            </div>
                          ))}
                          {d && <div className="text-ink-2">⧉ {d === 'existing' ? 'Already exists' : 'Duplicate row in file'}</div>}
                          {r.warnings.map((w) => (
                            <div key={w} className="text-ink-3">
                              ⚠ {w}
                            </div>
                          ))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {prepared.length > 300 && <p className="p-3 text-center text-xs text-ink-3">Showing the first 300 of {prepared.length} rows. All rows will be imported.</p>}
            </div>
          </section>

          <div className="sticky bottom-16 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur md:bottom-4">
            <span className="mr-auto text-sm text-ink-2">
              <b className="text-ink">{toSend.length}</b> task{toSend.length === 1 ? '' : 's'} will be created
            </span>
            <button className="btn-outline" onClick={reset}>
              Cancel
            </button>
            <button className="btn-primary" disabled={!toSend.length || mapping.title === null} onClick={runImport}>
              Import {toSend.length} task{toSend.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      )}

      {stage === 'importing' && (
        <div className="card p-8 text-center">
          <h2 className="font-semibold">Importing…</h2>
          <div className="mx-auto mt-4 h-2 max-w-md overflow-hidden rounded-full bg-black/5 dark:bg-white/10">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
          </div>
          <p className="mt-2 text-sm text-ink-2 tabular-nums">
            {progress.done} / {progress.total} rows
          </p>
        </div>
      )}

      {stage === 'done' && result && (
        <div className="card p-6">
          <div className="flex items-center gap-3">
            <div className={`rounded-full p-2 ${result.created ? 'bg-st-completed/15 text-st-completed' : 'bg-st-in_progress/15'}`}>
              <Icon name={result.created ? 'check' : 'alert'} className="size-6" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">Import finished</h2>
              <p className="text-sm text-ink-2">
                {result.created} created · {result.skipped.length} skipped · {result.failed.length} failed
              </p>
            </div>
          </div>
          {result.failed.length > 0 && <ResultList title="Failed rows" tone="text-danger" items={result.failed.map((f) => ({ row: rowNo(f.index), title: f.title, note: f.error }))} />}
          {result.skipped.length > 0 && <ResultList title="Skipped rows" tone="text-ink-2" items={result.skipped.map((s) => ({ row: rowNo(s.index), title: s.title, note: s.reason }))} />}
          <div className="mt-6 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => navigate('/board')}>
              Open the board <Icon name="arrow" />
            </button>
            <button className="btn-outline" onClick={reset}>
              Import another file
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ValueMapping({
  title,
  values,
  options,
  auto,
  overrides,
  setOverride,
  fallback,
  setFallback,
  noColumn,
}: {
  title: string;
  values: { key: string; label: string; count: number }[];
  options: [string, string][];
  auto(v: string): string | null;
  overrides: Record<string, string>;
  setOverride(k: string, v: string): void;
  fallback: string;
  setFallback(v: string): void;
  noColumn: string;
}) {
  return (
    <section className="card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">{title}</h2>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Default for empty/unknown
          <select className="input w-auto py-1" value={fallback} onChange={(e) => setFallback(e.target.value)}>
            {options.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </div>
      {values.length === 0 ? (
        <p className="text-sm text-ink-3">{noColumn}</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {values.slice(0, 30).map((v) => {
            const detected = auto(v.label);
            const value = overrides[v.key] ?? detected ?? '';
            return (
              <label key={v.key} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate" title={v.label}>
                  “{v.label}” <span className="text-xs text-ink-3">×{v.count}</span>
                </span>
                <Icon name="arrow" className="size-3.5 shrink-0 text-ink-3" />
                <select className={`input w-36 py-1 ${!value ? 'border-st-in_progress' : ''}`} value={value} onChange={(e) => setOverride(v.key, e.target.value)}>
                  {!value && <option value="">Unknown → default</option>}
                  {options.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ResultList({ title, tone, items }: { title: string; tone: string; items: { row: number; title: string; note: string }[] }) {
  return (
    <details className="mt-4 rounded-lg border border-line" open={items.length <= 10}>
      <summary className={`cursor-pointer px-3 py-2 text-sm font-medium ${tone}`}>
        {title} ({items.length})
      </summary>
      <ul className="scroll-thin max-h-64 divide-y divide-line overflow-y-auto text-xs">
        {items.map((i, n) => (
          <li key={n} className="flex gap-3 px-3 py-1.5">
            <span className="w-14 shrink-0 text-ink-3">Row {i.row}</span>
            <span className="min-w-0 flex-1 truncate">{i.title}</span>
            <span className="shrink-0 text-ink-2">{i.note}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function colName(i: number) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
function preview(v: Cell) {
  const s = v instanceof Date ? v.toLocaleDateString() : String(v);
  return s.length > 60 ? s.slice(0, 60) + '…' : s;
}
