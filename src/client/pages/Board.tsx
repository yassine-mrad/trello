import { memo, useMemo, useState, type FormEvent } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { STATUSES, STATUS_LABELS, type Status, type Task, isOverdue } from '../../shared/domain';
import { useStore } from '../lib/store';
import { FilterBar, applyFilters, useFilters } from '../components/TaskFilters';
import { TaskCardBody } from '../components/TaskCard';
import { useTaskModal } from '../components/TaskModal';
import { Icon, PageHeader, StatusDot } from '../components/ui';
import { toast } from '../components/Toasts';

const PAGE = 60;

export default function Board() {
  const { tasks, moveTask, loaded } = useStore();
  const { newTask } = useTaskModal();
  const [filters, set, reset] = useFilters({ sort: 'priority' });
  const [activeId, setActiveId] = useState<number | null>(null);
  const visible = useMemo(() => applyFilters(tasks, filters), [tasks, filters]);
  const columns = useMemo(() => {
    const m = Object.fromEntries(STATUSES.map((s) => [s, [] as Task[]])) as Record<Status, Task[]>;
    for (const t of visible) m[t.status].push(t);
    return m;
  }, [visible]);
  const active = activeId !== null ? tasks.find((t) => t.id === activeId) : undefined;

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Long-press on touch so the board can still be scrolled with a finger.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  const onStart = (e: DragStartEvent) => {
    setActiveId(Number(e.active.id));
    navigator.vibrate?.(10);
  };
  const onEnd = (e: DragEndEvent) => {
    setActiveId(null);
    const to = e.over?.id as Status | undefined;
    const task = tasks.find((t) => t.id === Number(e.active.id));
    if (!to || !task || task.status === to) return;
    void moveTask(task.id, to);
    toast.info(`Moved to ${STATUS_LABELS[to]}`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Board"
        subtitle={`${visible.length} task${visible.length === 1 ? '' : 's'}${visible.length !== tasks.length ? ` of ${tasks.length}` : ''} · drag cards to change status`}
        actions={
          <button className="btn-primary" onClick={() => newTask()}>
            <Icon name="plus" /> New task
          </button>
        }
      />
      <FilterBar filters={filters} set={set} reset={reset} hideStatus />
      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setActiveId(null)}>
        <div className="scroll-thin -mx-4 flex min-h-0 flex-1 snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-3 md:mx-0 md:snap-none md:px-0">
          {STATUSES.map((s) => (
            <Column key={s} status={s} tasks={columns[s]} loaded={loaded} dragging={activeId !== null} />
          ))}
        </div>
        <DragOverlay dropAnimation={{ duration: 160, easing: 'ease-out' }}>
          {active && (
            <div className="w-[min(80vw,288px)] rotate-2 cursor-grabbing rounded-lg border border-accent/40 bg-surface p-3 shadow-xl">
              <TaskCardBody task={active} />
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

function Column({ status, tasks, loaded, dragging }: { status: Status; tasks: Task[]; loaded: boolean; dragging: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const [limit, setLimit] = useState(PAGE);
  return (
    <section
      ref={setNodeRef}
      aria-label={STATUS_LABELS[status]}
      className={`flex w-[85vw] max-w-[320px] shrink-0 snap-center flex-col rounded-xl border bg-black/[0.025] transition-colors md:w-72 dark:bg-white/[0.03] ${
        isOver ? 'border-accent bg-accent/5' : dragging ? 'border-dashed border-line' : 'border-transparent'
      }`}
    >
      <header className="flex items-center gap-2 px-3 pt-3 pb-2">
        <StatusDot status={status} className="size-2.5" />
        <h2 className="text-sm font-semibold">{STATUS_LABELS[status]}</h2>
        <span className="rounded-full bg-black/5 px-1.5 text-xs text-ink-2 dark:bg-white/10">{tasks.length}</span>
      </header>
      <QuickAdd status={status} />
      <div className="scroll-thin flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {!loaded && [0, 1].map((i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-black/5 dark:bg-white/5" />)}
        {tasks.slice(0, limit).map((t) => (
          <Card key={t.id} task={t} />
        ))}
        {tasks.length > limit && (
          <button className="btn-ghost text-xs" onClick={() => setLimit((l) => l + PAGE)}>
            Show {Math.min(PAGE, tasks.length - limit)} more
          </button>
        )}
        {loaded && tasks.length === 0 && <div className="rounded-lg border border-dashed border-line py-6 text-center text-xs text-ink-3">Drop tasks here</div>}
      </div>
    </section>
  );
}

const Card = memo(function Card({ task }: { task: Task }) {
  const { openTask } = useTaskModal();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id });
  const overdue = isOverdue(task);
  return (
    <article
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => openTask(task.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === 'Enter') openTask(task.id);
      }}
      aria-roledescription="Draggable task"
      className={`cursor-grab touch-manipulation rounded-lg border bg-surface p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:border-accent/50 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-accent active:cursor-grabbing ${
        isDragging ? 'opacity-30' : ''
      } ${overdue ? 'border-st-blocked/40' : 'border-line'}`}
    >
      <TaskCardBody task={task} />
    </article>
  );
});

function QuickAdd({ status }: { status: Status }) {
  const { createTask } = useStore();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setOpen(false);
    setBusy(true);
    try {
      await createTask({ title, status });
      setTitle('');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <button className="mx-2 mb-2 flex items-center gap-1 rounded-lg px-2 py-1.5 text-left text-sm text-ink-3 hover:bg-black/5 hover:text-ink dark:hover:bg-white/5" onClick={() => setOpen(true)}>
        <Icon name="plus" /> Add a task
      </button>
    );
  return (
    <form onSubmit={submit} className="mx-2 mb-2">
      <input
        autoFocus
        className="input"
        placeholder="Task title, then Enter"
        value={title}
        maxLength={500}
        disabled={busy}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (setOpen(false), setTitle(''))}
        onBlur={() => !title.trim() && setOpen(false)}
      />
    </form>
  );
}
