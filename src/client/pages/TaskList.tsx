import { useEffect, useMemo, useState } from 'react';
import { STATUSES, STATUS_LABELS, type Status, type Task } from '../../shared/domain';
import { useStore } from '../lib/store';
import { useLocation } from '../lib/router';
import { timeAgo } from '../lib/format';
import { FilterBar, applyFilters, useFilters, type SortKey } from '../components/TaskFilters';
import { DueLabel } from '../components/TaskCard';
import { useTaskModal } from '../components/TaskModal';
import { Avatar, EmptyState, Icon, PageHeader, PriorityBadge, StatusDot } from '../components/ui';
import { toast } from '../components/Toasts';

const PAGE = 100;

export default function TaskList() {
  const { tasks, loaded, updateTask } = useStore();
  const { query } = useLocation();
  const { openTask, newTask } = useTaskModal();
  const [filters, set, reset] = useFilters({
    assignee: query.get('assignee') ?? '',
    status: query.get('status') ?? '',
    due: query.get('due') ?? '',
  });
  const [limit, setLimit] = useState(PAGE);
  const visible = useMemo(() => applyFilters(tasks, filters), [tasks, filters]);
  useEffect(() => setLimit(PAGE), [filters]);

  const changeStatus = async (t: Task, status: Status) => {
    try {
      await updateTask(t.id, { status });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const Th = ({ k, children, className = '' }: { k: SortKey; children: string; className?: string }) => (
    <th className={`px-3 py-2 font-medium ${className}`}>
      <button className={`inline-flex items-center gap-1 hover:text-ink ${filters.sort === k ? 'text-ink' : ''}`} onClick={() => set({ sort: k })}>
        {children}
        {filters.sort === k && <span aria-hidden>↓</span>}
      </button>
    </th>
  );

  return (
    <div>
      <PageHeader
        title="All tasks"
        subtitle={`${visible.length} of ${tasks.length} tasks`}
        actions={
          <button className="btn-primary" onClick={() => newTask()}>
            <Icon name="plus" /> New task
          </button>
        }
      />
      <FilterBar filters={filters} set={set} reset={reset} />

      {loaded && visible.length === 0 ? (
        <div className="card">
          <EmptyState icon="list" title={tasks.length ? 'No tasks match these filters' : 'No tasks yet'}>
            {tasks.length ? 'Try clearing some filters.' : 'Create a task or import a spreadsheet to get started.'}
          </EmptyState>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="card hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-ink-2">
                <tr>
                  <Th k="title">Task</Th>
                  <Th k="status">Status</Th>
                  <Th k="priority">Priority</Th>
                  <th className="px-3 py-2 font-medium">Assignee</th>
                  <Th k="due">Due</Th>
                  <Th k="updated">Updated</Th>
                </tr>
              </thead>
              <tbody>
                {visible.slice(0, limit).map((t) => (
                  <tr key={t.id} className="cursor-pointer border-b border-line/70 last:border-0 hover:bg-black/[0.02] dark:hover:bg-white/[0.03]" onClick={() => openTask(t.id)}>
                    <td className="max-w-md px-3 py-2.5">
                      <div className="line-clamp-2 font-medium">{t.title}</div>
                      {t.category && <div className="truncate text-xs text-ink-3">{t.category}</div>}
                    </td>
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <label className="relative inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs hover:border-accent/50">
                        <StatusDot status={t.status} />
                        <select
                          className="cursor-pointer appearance-none bg-transparent pr-1 outline-none"
                          value={t.status}
                          onChange={(e) => changeStatus(t, e.target.value as Status)}
                          aria-label={`Status of ${t.title}`}
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </td>
                    <td className="px-3 py-2.5">
                      <PriorityBadge priority={t.priority} />
                    </td>
                    <td className="px-3 py-2.5">
                      {t.assignee ? (
                        <span className="flex items-center gap-1.5">
                          <Avatar name={t.assignee} size="sm" />
                          <span className="max-w-32 truncate">{t.assignee}</span>
                        </span>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <DueLabel task={t} />
                    </td>
                    <td className="px-3 py-2.5 text-xs whitespace-nowrap text-ink-3" title={`by ${t.updatedBy}`}>
                      {timeAgo(t.updatedAt)} · {t.updatedBy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile list */}
          <ul className="space-y-2 md:hidden">
            {visible.slice(0, limit).map((t) => (
              <li key={t.id}>
                <button className="card w-full p-3 text-left" onClick={() => openTask(t.id)}>
                  <div className="mb-1 flex items-center gap-1.5 text-xs text-ink-2">
                    <StatusDot status={t.status} /> {STATUS_LABELS[t.status]}
                    {t.category && <span className="truncate text-ink-3">· {t.category}</span>}
                  </div>
                  <div className="text-sm font-medium">{t.title}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <PriorityBadge priority={t.priority} />
                    <DueLabel task={t} />
                    {t.assignee && <span className="ml-auto text-xs text-ink-3">{t.assignee}</span>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {visible.length > limit && (
            <div className="mt-3 text-center">
              <button className="btn-outline" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({visible.length - limit} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
