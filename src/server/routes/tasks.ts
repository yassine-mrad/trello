import { Router } from 'express';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.js';
import { activities, tasks, users } from '../db/schema.js';
import { HttpError } from '../http.js';
import {
  type Activity,
  type ImportResult,
  normalizeTitle,
  PRIORITY_LABELS,
  DONE_STATUS,
  STATUS_LABELS,
  type Task,
} from '../../shared/domain.js';
import { importRequestSchema, importRowSchema, taskInputSchema, taskPatchSchema } from '../../shared/schemas.js';

type TaskRow = typeof tasks.$inferSelect;

/** Postgres drivers return timestamps like "2026-12-15 10:00:00.12+00"; send strict ISO-8601 instead. */
const iso = (v: string | null) => (v ? new Date(v.includes('T') ? v : v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).toISOString() : null);

export function serializeTask(t: TaskRow): Task {
  return {
    ...t,
    status: t.status as Task['status'],
    priority: t.priority as Task['priority'],
    createdAt: iso(t.createdAt)!,
    updatedAt: iso(t.updatedAt)!,
    completedAt: iso(t.completedAt),
  };
}

const idParam = z.coerce.number().int().positive();

/** Map an assignee to the registered username with the same name (case-insensitive), if any. */
async function canonicalNames(db: DB): Promise<Map<string, string>> {
  const rows = await db.select({ username: users.username }).from(users);
  return new Map(rows.map((r) => [r.username.toLowerCase(), r.username]));
}
const canon = (names: Map<string, string>, v: string | null | undefined) =>
  v ? (names.get(v.toLowerCase()) ?? v) : (v ?? null);

const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  description: 'description',
  assignee: 'assignee',
  category: 'module',
  link: 'link',
  startDate: 'start date',
  dueDate: 'due date',
};

function describeChanges(before: TaskRow, after: Partial<TaskRow>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(after)) {
    const prev = (before as Record<string, unknown>)[k];
    if (v === undefined || v === prev) continue;
    if (k === 'status') out.push(`moved from ${STATUS_LABELS[prev as Task['status']]} to ${STATUS_LABELS[v as Task['status']]}`);
    else if (k === 'priority')
      out.push(`changed priority from ${PRIORITY_LABELS[prev as Task['priority']]} to ${PRIORITY_LABELS[v as Task['priority']]}`);
    else if (k === 'assignee') out.push(v ? `assigned to ${v}` : 'removed the assignee');
    else if (k === 'description') out.push('edited the description');
    else if (k in FIELD_LABELS) out.push(v ? `set ${FIELD_LABELS[k]} to "${String(v).slice(0, 80)}"` : `cleared ${FIELD_LABELS[k]}`);
  }
  return out;
}

export function taskRoutes(db: DB, onChange: (kind: string, by: string, id?: number) => void) {
  const r = Router();

  r.get('/tasks', async (_req, res) => {
    const rows = await db.select().from(tasks).orderBy(desc(tasks.updatedAt));
    res.json(rows.map(serializeTask));
  });

  r.get('/tasks/:id', async (req, res) => {
    const id = idParam.parse(req.params.id);
    const [t] = await db.select().from(tasks).where(eq(tasks.id, id));
    if (!t) throw new HttpError(404, 'Task not found (it may have been deleted).');
    const acts = await db.select().from(activities).where(eq(activities.taskId, id)).orderBy(asc(activities.createdAt), asc(activities.id));
    res.json({
      task: serializeTask(t),
      activity: acts.map((a): Activity => ({ ...a, kind: a.kind as Activity['kind'], createdAt: iso(a.createdAt)! })),
    });
  });

  r.post('/tasks', async (req, res) => {
    const input = taskInputSchema.parse(req.body);
    const me = req.user!.username;
    const names = await canonicalNames(db);
    const row = await db.transaction(async (tx) => {
      const [t] = await tx
        .insert(tasks)
        .values({
          ...input,
          assignee: canon(names, input.assignee),
          createdBy: me,
          updatedBy: me,
          completedAt: input.status === DONE_STATUS ? sql`now()` : null,
        })
        .returning();
      await tx.insert(activities).values({ taskId: t.id, actor: me, kind: 'created', message: 'created this task' });
      return t;
    });
    onChange('created', me, row.id);
    res.status(201).json(serializeTask(row));
  });

  r.patch('/tasks/:id', async (req, res) => {
    const id = idParam.parse(req.params.id);
    const { version, ...parsed } = taskPatchSchema.parse(req.body);
    // Only fields actually sent are changed (schema defaults/transforms must not fill in the rest).
    const sent = new Set(Object.keys(req.body ?? {}));
    const patch = Object.fromEntries(Object.entries(parsed).filter(([k]) => sent.has(k))) as Partial<typeof parsed>;
    const me = req.user!.username;
    const names = await canonicalNames(db);
    if (patch.assignee !== undefined) patch.assignee = canon(names, patch.assignee);

    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(tasks).where(eq(tasks.id, id)).for('update');
      if (!before) throw new HttpError(404, 'Task not found (it may have been deleted).');
      if (version !== undefined && version !== before.version) {
        throw new HttpError(409, `This task was changed by ${before.updatedBy} in the meantime. Review the latest version and try again.`, 'CONFLICT', serializeTask(before));
      }
      const changes = describeChanges(before, patch as Partial<TaskRow>);
      if (!changes.length) return before;
      const completedAt =
        patch.status === undefined || patch.status === before.status
          ? undefined
          : patch.status === DONE_STATUS
            ? sql`now()`
            : null;
      const [after] = await tx
        .update(tasks)
        .set({ ...patch, completedAt, updatedBy: me, updatedAt: sql`now()`, version: sql`${tasks.version} + 1` })
        .where(eq(tasks.id, id))
        .returning();
      await tx.insert(activities).values({ taskId: id, actor: me, kind: 'updated', message: changes.join(', ') });
      return after;
    });
    onChange('updated', me, id);
    res.json(serializeTask(result));
  });

  r.delete('/tasks/:id', async (req, res) => {
    const id = idParam.parse(req.params.id);
    const deleted = await db.delete(tasks).where(eq(tasks.id, id)).returning({ id: tasks.id });
    if (!deleted.length) throw new HttpError(404, 'Task not found (it may have been deleted already).');
    onChange('deleted', req.user!.username, id);
    res.status(204).end();
  });

  r.post('/tasks/:id/comments', async (req, res) => {
    const id = idParam.parse(req.params.id);
    const { text } = z.object({ text: z.string().trim().min(1, 'Comment is empty').max(5000) }).parse(req.body);
    const me = req.user!.username;
    const [t] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id));
    if (!t) throw new HttpError(404, 'Task not found (it may have been deleted).');
    const [a] = await db.insert(activities).values({ taskId: id, actor: me, kind: 'comment', message: text }).returning();
    onChange('comment', me, id);
    res.status(201).json({ ...a, createdAt: iso(a.createdAt) });
  });

  /** Bulk import of already-mapped rows (the browser parses the spreadsheet and sends batches). */
  r.post('/import', async (req, res) => {
    const body = importRequestSchema.parse(req.body);
    const me = req.user!.username;
    const names = await canonicalNames(db);
    const existing = new Set((await db.select({ title: tasks.title }).from(tasks)).map((t) => normalizeTitle(t.title)));
    const result: ImportResult = { created: 0, skipped: [], failed: [] };
    const values: (typeof tasks.$inferInsert)[] = [];

    body.rows.forEach((raw, index) => {
      const title = String((raw as { title?: unknown })?.title ?? '').slice(0, 200);
      const parsed = importRowSchema.safeParse(raw);
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        result.failed.push({ index, title, error: `${i.path.join('.') || 'row'}: ${i.message}` });
        return;
      }
      const row = parsed.data;
      const key = normalizeTitle(row.title);
      if (body.skipDuplicates && existing.has(key)) {
        result.skipped.push({ index, title: row.title, reason: 'A task with the same title already exists' });
        return;
      }
      existing.add(key);
      values.push({
        ...row,
        assignee: canon(names, row.assignee),
        createdBy: canon(names, row.createdBy) ?? me,
        updatedBy: me,
        completedAt: row.status === DONE_STATUS ? new Date().toISOString() : null,
      });
    });

    if (values.length) {
      await db.transaction(async (tx) => {
        const inserted = await tx.insert(tasks).values(values).returning({ id: tasks.id });
        const msg = `imported this task${body.source ? ` from ${body.source}` : ''}`;
        await tx.insert(activities).values(inserted.map((t) => ({ taskId: t.id, actor: me, kind: 'imported', message: msg })));
        result.created = inserted.length;
      });
      onChange('imported', me);
    }
    res.json(result);
  });

  return r;
}
