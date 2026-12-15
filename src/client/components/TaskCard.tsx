import { DONE_STATUS, type Task } from '../../shared/domain';
import { dueInfo } from '../lib/format';
import { Avatar, Icon, PriorityBadge } from './ui';

export function DueLabel({ task }: { task: Task }) {
  const d = dueInfo(task.dueDate, task.status === DONE_STATUS);
  if (!d) return null;
  const cls = d.tone === 'overdue' ? 'bg-danger/12 text-danger font-semibold' : d.tone === 'soon' ? 'bg-st-in_progress/15 text-ink' : 'text-ink-3';
  return (
    <span className={`chip ${cls}`} title={`Due ${task.dueDate}`}>
      {d.tone === 'overdue' ? <Icon name="alert" className="size-3" /> : <Icon name="calendar" className="size-3" />}
      {d.label}
    </span>
  );
}

export function TaskCardBody({ task }: { task: Task }) {
  return (
    <>
      {task.category && <div className="mb-1 truncate text-[11px] font-medium text-ink-3">{task.category}</div>}
      <div className={`text-sm leading-snug break-words ${task.status === DONE_STATUS ? 'text-ink-2' : ''}`}>{task.title}</div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PriorityBadge priority={task.priority} />
        <DueLabel task={task} />
        <span className="ml-auto flex items-center gap-1">
          {task.assignee ? (
            <>
              <span className="max-w-24 truncate text-[11px] text-ink-3">{task.assignee}</span>
              <Avatar name={task.assignee} size="sm" />
            </>
          ) : (
            <span className="text-[11px] text-ink-3 italic">Unassigned</span>
          )}
        </span>
      </div>
    </>
  );
}
