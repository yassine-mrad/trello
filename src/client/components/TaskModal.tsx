import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { type Activity, DEFAULT_STATUS, PRIORITIES, PRIORITY_LABELS, STATUSES, STATUS_LABELS, type Task, type TaskInput } from '../../shared/domain';
import { ApiError, get, post } from '../lib/api';
import { useStore } from '../lib/store';
import { fmtDateTime, timeAgo } from '../lib/format';
import { Avatar, ConfirmDialog, Icon, Modal, Spinner } from './ui';
import { toast } from './Toasts';

type Open = { id: number } | { new: Partial<TaskInput> } | null;
const Ctx = createContext<{ openTask(id: number): void; newTask(defaults?: Partial<TaskInput>): void } | null>(null);
export const useTaskModal = () => useContext(Ctx)!;

export function TaskModalProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open>(null);
  const close = useCallback(() => setOpen(null), []);
  const api = { openTask: (id: number) => setOpen({ id }), newTask: (d: Partial<TaskInput> = {}) => setOpen({ new: d }) };
  return (
    <Ctx.Provider value={api}>
      {children}
      <Modal open={!!open} onClose={close} wide label="Task">
        {open && <TaskEditor key={'id' in open ? open.id : 'new'} open={open} onClose={close} onCreated={(t) => setOpen({ id: t.id })} />}
      </Modal>
    </Ctx.Provider>
  );
}

type Form = {
  title: string;
  description: string;
  status: Task['status'];
  priority: Task['priority'];
  assignee: string;
  category: string;
  link: string;
  startDate: string;
  dueDate: string;
};

const toForm = (t: Partial<TaskInput> | Task): Form => ({
  title: t.title ?? '',
  description: t.description ?? '',
  status: (t.status as Task['status']) ?? DEFAULT_STATUS,
  priority: (t.priority as Task['priority']) ?? 'medium',
  assignee: t.assignee ?? '',
  category: t.category ?? '',
  link: t.link ?? '',
  startDate: t.startDate ?? '',
  dueDate: t.dueDate ?? '',
});

const fromForm = (f: Form): TaskInput => ({
  title: f.title.trim(),
  description: f.description.trim() ? f.description : null,
  status: f.status,
  priority: f.priority,
  assignee: f.assignee.trim() || null,
  category: f.category.trim() || null,
  link: f.link.trim() || null,
  startDate: f.startDate || null,
  dueDate: f.dueDate || null,
});

function TaskEditor({ open, onClose, onCreated }: { open: NonNullable<Open>; onClose(): void; onCreated(t: Task): void }) {
  const store = useStore();
  const isNew = 'new' in open;
  const id = 'id' in open ? open.id : null;
  const current = id !== null ? store.tasks.find((t) => t.id === id) : undefined;
  const [form, setForm] = useState<Form>(() => toForm(isNew ? open.new : (current ?? {})));
  const [base, setBase] = useState<Task | undefined>(current);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Task | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [comment, setComment] = useState('');
  const [deleted, setDeleted] = useState(false);
  const [remoteChanged, setRemoteChanged] = useState<string | null>(null);
  const baseRef = useRef(base);
  const formRef = useRef(form);
  baseRef.current = base;
  formRef.current = form;

  const dirty = base ? JSON.stringify(fromForm(form)) !== JSON.stringify(fromForm(toForm(base))) : true;

  // Load details + history; reload when anyone changes something (live updates).
  useEffect(() => {
    if (id === null) return;
    let cancelled = false;
    get<{ task: Task; activity: Activity[] }>(`/tasks/${id}`)
      .then((d) => {
        if (cancelled) return;
        setActivity(d.activity);
        const prev = baseRef.current;
        if (prev && prev.version === d.task.version) return;
        // With unsaved edits, keep the version they started from: saving then reports a conflict
        // instead of silently overwriting the other person's change.
        if (prev && JSON.stringify(fromForm(formRef.current)) !== JSON.stringify(fromForm(toForm(prev)))) {
          setRemoteChanged(d.task.updatedBy);
          return;
        }
        setBase(d.task);
        setForm(toForm(d.task));
        setRemoteChanged(null);
      })
      .catch((e) => {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 404) setDeleted(true);
        else setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id, store.revision]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  async function save(e?: FormEvent, versionOverride?: number) {
    e?.preventDefault();
    setError(null);
    if (!form.title.trim()) return setError('Title is required.');
    if (form.startDate && form.dueDate && form.dueDate < form.startDate) return setError('Due date cannot be before the start date.');
    setSaving(true);
    try {
      if (isNew) {
        const t = await store.createTask(fromForm(form));
        toast.success('Task created');
        onCreated(t);
      } else if (base) {
        const t = await store.updateTask(base.id, { ...fromForm(form), version: versionOverride ?? base.version });
        setBase(t);
        setForm(toForm(t));
        setRemoteChanged(null);
        toast.success('Changes saved');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT') setConflict(err.details as Task);
      else setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!base) return;
    setSaving(true);
    try {
      await store.deleteTask(base.id);
      toast.success('Task deleted');
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
      setConfirmDelete(false);
    }
  }

  async function addComment(e: FormEvent) {
    e.preventDefault();
    if (!base || !comment.trim()) return;
    try {
      const a = await post<Activity>(`/tasks/${base.id}/comments`, { text: comment });
      setActivity((list) => [...(list ?? []), a]);
      setComment('');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  if (deleted)
    return (
      <div className="p-6 text-center">
        <p className="font-medium">This task no longer exists.</p>
        <p className="mt-1 text-sm text-ink-2">Someone may have deleted it.</p>
        <button className="btn-outline mt-4" onClick={onClose}>
          Close
        </button>
      </div>
    );

  return (
    <>
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <span className="text-xs font-medium text-ink-3">{isNew ? 'New task' : `Task #${id}`}</span>
          <div className="flex items-center gap-1">
            {!isNew && (
              <button type="button" className="btn-ghost px-2 text-danger" onClick={() => setConfirmDelete(true)} title="Delete task">
                <Icon name="trash" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            )}
            <button type="button" className="btn-ghost px-2" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
        </div>

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <textarea
            data-autofocus
            className="w-full resize-none bg-transparent text-lg font-semibold outline-none placeholder:text-ink-3"
            rows={Math.min(4, Math.max(1, Math.ceil(form.title.length / 60)))}
            placeholder="Task title"
            value={form.title}
            maxLength={500}
            onChange={(e) => set('title', e.target.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), save())}
            aria-label="Title"
          />

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Status">
              <select className="input" value={form.status} onChange={(e) => set('status', e.target.value as Task['status'])}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className="input" value={form.priority} onChange={(e) => set('priority', e.target.value as Task['priority'])}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assignee">
              <input className="input" list="tf-people" value={form.assignee} placeholder="Unassigned" maxLength={80} onChange={(e) => set('assignee', e.target.value)} />
            </Field>
            <Field label="Module / category">
              <input className="input" list="tf-categories" value={form.category} placeholder="None" maxLength={200} onChange={(e) => set('category', e.target.value)} />
            </Field>
            <Field label="Start date">
              <input type="date" className="input" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
            </Field>
            <Field label="Due date">
              <input type="date" className="input" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
            </Field>
            <div className="col-span-2">
              <Field label="Link">
                <input className="input" type="url" value={form.link} placeholder="https://…" maxLength={2000} onChange={(e) => set('link', e.target.value)} />
              </Field>
            </div>
          </div>
          <datalist id="tf-people">
            {store.people.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <datalist id="tf-categories">
            {store.categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>

          <div className="mt-3">
            <Field label="Description">
              <textarea className="input min-h-28 resize-y" value={form.description} placeholder="Add more details…" onChange={(e) => set('description', e.target.value)} />
            </Field>
          </div>

          {base && (
            <p className="mt-3 text-xs text-ink-3">
              Created by <b className="font-medium text-ink-2">{base.createdBy}</b> on {fmtDateTime(base.createdAt)} · Last updated by{' '}
              <b className="font-medium text-ink-2">{base.updatedBy}</b> {timeAgo(base.updatedAt)}
              {base.link && (
                <>
                  {' · '}
                  <a href={base.link} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                    Open link
                  </a>
                </>
              )}
            </p>
          )}

          {remoteChanged && !conflict && (
            <p className="mt-3 rounded-lg border border-st-in_progress/40 bg-st-in_progress/10 px-3 py-2 text-sm">
              <b>{remoteChanged}</b> just changed this task. Saving will ask you which version to keep.
            </p>
          )}
          {conflict && (
            <div className="mt-3 rounded-lg border border-st-in_progress/40 bg-st-in_progress/10 p-3 text-sm">
              <b>{conflict.updatedBy}</b> changed this task while you were editing.
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="btn-outline py-1"
                  onClick={() => {
                    setBase(conflict);
                    setForm(toForm(conflict));
                    setConflict(null);
                    setRemoteChanged(null);
                  }}
                >
                  Load their version
                </button>
                <button
                  type="button"
                  className="btn-primary py-1"
                  onClick={() => {
                    setConflict(null);
                    void save(undefined, conflict.version);
                  }}
                >
                  Keep mine &amp; overwrite
                </button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}

          {!isNew && (
            <section className="mt-6">
              <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
                <Icon name="chat" /> Comments &amp; activity
              </h3>
              <div className="flex gap-2">
                <Avatar name={store.username} />
                <div className="flex-1">
                  <textarea
                    className="input min-h-16 resize-y"
                    placeholder="Write a comment…"
                    value={comment}
                    maxLength={5000}
                    onChange={(e) => setComment(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) addComment(e as unknown as FormEvent);
                    }}
                  />
                  <button type="button" className="btn-outline mt-2 py-1" disabled={!comment.trim()} onClick={(e) => addComment(e as unknown as FormEvent)}>
                    Comment
                  </button>
                </div>
              </div>
              <ol className="mt-4 space-y-3">
                {activity === null && (
                  <li className="text-ink-3">
                    <Spinner />
                  </li>
                )}
                {[...(activity ?? [])].reverse().map((a) => (
                  <li key={a.id} className="flex gap-2 text-sm">
                    <Avatar name={a.actor} size="sm" />
                    {a.kind === 'comment' ? (
                      <div className="flex-1">
                        <div className="text-xs text-ink-3">
                          <b className="font-medium text-ink">{a.actor}</b> · {timeAgo(a.createdAt)}
                        </div>
                        <div className="mt-1 rounded-lg bg-canvas px-3 py-2 break-words whitespace-pre-wrap">{a.message}</div>
                      </div>
                    ) : (
                      <div className="flex-1 pt-0.5 text-ink-2">
                        <b className="font-medium text-ink">{a.actor}</b> {a.message} <span className="text-xs text-ink-3">· {timeAgo(a.createdAt)}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <span className="mr-auto hidden text-xs text-ink-3 sm:block">Signed in as {store.username}</span>
          <button type="button" className="btn-outline" onClick={onClose}>
            {isNew || dirty ? 'Cancel' : 'Close'}
          </button>
          <button type="submit" className="btn-primary" disabled={saving || (!isNew && !dirty)}>
            {saving ? 'Saving…' : isNew ? 'Create task' : 'Save changes'}
          </button>
        </div>
      </form>
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this task?"
        message={
          <>
            “{base?.title}” and its comments will be permanently deleted for everyone. This cannot be undone.
          </>
        }
        busy={saving}
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
