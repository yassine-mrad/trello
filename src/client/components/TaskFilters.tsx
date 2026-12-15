import { useMemo, useState } from 'react';
import { PRIORITIES, PRIORITY_LABELS, PRIORITY_RANK, STATUSES, STATUS_LABELS, type Task, isOverdue, todayISO } from '../../shared/domain';
import { useStore } from '../lib/store';
import { Icon } from './ui';

export interface Filters {
  q: string;
  status: string;
  priority: string;
  assignee: string;
  due: string;
  category: string;
  sort: SortKey;
}
export type SortKey = 'updated' | 'created' | 'due' | 'priority' | 'title' | 'status';
export const SORTS: Record<SortKey, string> = {
  updated: 'Recently updated',
  created: 'Newest first',
  due: 'Due date',
  priority: 'Priority',
  title: 'Title A–Z',
  status: 'Status',
};

export const NONE = '__none__';
export const emptyFilters: Filters = { q: '', status: '', priority: '', assignee: '', due: '', category: '', sort: 'updated' };

export function useFilters(initial: Partial<Filters> = {}) {
  const [filters, setFilters] = useState<Filters>({ ...emptyFilters, ...initial });
  return [filters, (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch })), () => setFilters(emptyFilters)] as const;
}

function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return todayISO(d);
}

export function applyFilters(tasks: Task[], f: Filters): Task[] {
  const q = f.q.trim().toLowerCase();
  const today = todayISO();
  const weekEnd = addDays(today, 7);
  const out = tasks.filter((t) => {
    if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? '').toLowerCase().includes(q) && String(t.id) !== q.replace('#', '')) return false;
    if (f.status && t.status !== f.status) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.assignee === NONE ? !!t.assignee : f.assignee && t.assignee?.toLowerCase() !== f.assignee.toLowerCase()) return false;
    if (f.category === NONE ? !!t.category : f.category && t.category !== f.category) return false;
    switch (f.due) {
      case 'overdue':
        return isOverdue(t, today);
      case 'today':
        return t.dueDate === today;
      case 'week':
        return !!t.dueDate && t.dueDate >= today && t.dueDate <= weekEnd;
      case 'none':
        return !t.dueDate;
    }
    return true;
  });
  const cmp: Record<SortKey, (a: Task, b: Task) => number> = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    created: (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id,
    due: (a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'),
    priority: (a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'),
    title: (a, b) => a.title.localeCompare(b.title),
    status: (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status),
  };
  return out.sort(cmp[f.sort]);
}

export function activeCount(f: Filters) {
  return [f.q, f.status, f.priority, f.assignee, f.due, f.category].filter(Boolean).length;
}

export function FilterBar({ filters, set, reset, hideStatus }: { filters: Filters; set(p: Partial<Filters>): void; reset(): void; hideStatus?: boolean }) {
  const { people, categories, username } = useStore();
  const [open, setOpen] = useState(false);
  const n = activeCount(filters);
  const peopleOptions = useMemo(() => [username, ...people.filter((p) => p !== username)], [people, username]);
  const sel = 'input w-auto min-w-0 py-1.5 pr-7';

  const controls = (
    <>
      {!hideStatus && (
        <select className={sel} value={filters.status} onChange={(e) => set({ status: e.target.value })} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      )}
      <select className={sel} value={filters.priority} onChange={(e) => set({ priority: e.target.value })} aria-label="Priority">
        <option value="">All priorities</option>
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABELS[p]}
          </option>
        ))}
      </select>
      <select className={sel} value={filters.assignee} onChange={(e) => set({ assignee: e.target.value })} aria-label="Assignee">
        <option value="">Everyone</option>
        <option value={NONE}>Unassigned</option>
        {peopleOptions.map((p) => (
          <option key={p} value={p}>
            {p === username ? `${p} (me)` : p}
          </option>
        ))}
      </select>
      <select className={sel} value={filters.due} onChange={(e) => set({ due: e.target.value })} aria-label="Due date">
        <option value="">Any due date</option>
        <option value="overdue">Overdue</option>
        <option value="today">Due today</option>
        <option value="week">Due in 7 days</option>
        <option value="none">No due date</option>
      </select>
      {categories.length > 0 && (
        <select className={`${sel} max-w-52`} value={filters.category} onChange={(e) => set({ category: e.target.value })} aria-label="Module">
          <option value="">All modules</option>
          <option value={NONE}>No module</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      )}
      <select className={sel} value={filters.sort} onChange={(e) => set({ sort: e.target.value as SortKey })} aria-label="Sort by">
        {Object.entries(SORTS).map(([k, v]) => (
          <option key={k} value={k}>
            Sort: {v}
          </option>
        ))}
      </select>
      {n > 0 && (
        <button className="btn-ghost py-1.5" onClick={reset}>
          Clear filters
        </button>
      )}
    </>
  );

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 md:w-60 md:flex-none">
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-3" />
          <input className="input py-1.5 pl-8" placeholder="Search tasks…" value={filters.q} onChange={(e) => set({ q: e.target.value })} aria-label="Search tasks" />
        </div>
        <button className="btn-outline py-1.5 md:hidden" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          Filters{n > (filters.q ? 1 : 0) ? ` (${n - (filters.q ? 1 : 0)})` : ''}
        </button>
        <div className="hidden md:contents">{controls}</div>
      </div>
      {open && <div className="mt-2 grid grid-cols-2 gap-2 md:hidden [&>*]:w-full">{controls}</div>}
    </div>
  );
}
