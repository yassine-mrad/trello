import { Router } from 'express';
import { and, count, desc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.js';
import { tasks, users } from '../db/schema.js';
import { DONE_STATUS, PRIORITIES, STATUSES, todayISO, type Stats, type TeamMember } from '../../shared/domain.js';

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const statsQuery = z.object({
  from: isoDay.optional(),
  to: isoDay.optional(),
  assignee: z.string().max(80).optional(),
  category: z.string().max(200).optional(),
  today: isoDay.optional(),
});

const UNASSIGNED = '__unassigned__';

export function statsRoutes(db: DB, online: () => string[]) {
  const r = Router();

  /** Dashboard statistics, computed with SQL aggregates on the live database. */
  r.get('/stats', async (req, res) => {
    const q = statsQuery.parse(req.query);
    const today = q.today ?? todayISO();
    const where: SQL[] = [];
    if (q.from) where.push(sql`${tasks.createdAt} >= ${q.from}::date`);
    if (q.to) where.push(sql`${tasks.createdAt} < (${q.to}::date + 1)`);
    if (q.assignee === UNASSIGNED) where.push(sql`${tasks.assignee} is null`);
    else if (q.assignee) where.push(sql`lower(${tasks.assignee}) = lower(${q.assignee})`);
    if (q.category) where.push(eq(tasks.category, q.category));
    const w = where.length ? and(...where) : undefined;
    const overdueExpr = sql<number>`count(*) filter (where ${tasks.dueDate} < ${today}::date and ${tasks.status} <> ${DONE_STATUS})`.mapWith(Number);

    const [byStatusRows, byPriorityRows, [totals], byAssigneeRows, categories, assignees] = await Promise.all([
      db.select({ k: tasks.status, n: count() }).from(tasks).where(w).groupBy(tasks.status),
      db.select({ k: tasks.priority, n: count() }).from(tasks).where(w).groupBy(tasks.priority),
      db.select({ total: count(), overdue: overdueExpr }).from(tasks).where(w),
      db
        .select({
          name: sql<string>`coalesce(${tasks.assignee}, 'Unassigned')`,
          total: count(),
          done: sql<number>`count(*) filter (where ${tasks.status} = ${DONE_STATUS})`.mapWith(Number),
          overdue: overdueExpr,
        })
        .from(tasks)
        .where(w)
        .groupBy(sql`coalesce(${tasks.assignee}, 'Unassigned')`)
        .orderBy(desc(count())),
      db.selectDistinct({ c: tasks.category }).from(tasks).where(isNotNull(tasks.category)).orderBy(tasks.category),
      db.selectDistinct({ a: tasks.assignee }).from(tasks).where(isNotNull(tasks.assignee)).orderBy(tasks.assignee),
    ]);

    // Trend: tasks created and completed per day, over the selected range (default: last 30 days).
    const to = q.to ?? today;
    const minFrom = shiftDays(to, -365);
    const from = q.from ? (q.from < minFrom ? minFrom : q.from) : shiftDays(to, -29);
    const filters: SQL[] = [];
    if (q.assignee === UNASSIGNED) filters.push(sql`${tasks.assignee} is null`);
    else if (q.assignee) filters.push(sql`lower(${tasks.assignee}) = lower(${q.assignee})`);
    if (q.category) filters.push(eq(tasks.category, q.category));
    const f = filters.length ? sql` and ${and(...filters)}` : sql``;
    const trendRows = await db.execute(sql`
      with days as (select generate_series(${from}::date, ${to}::date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select count(*) from ${tasks} where ${tasks.createdAt}::date = d.day ${f})::int as created,
        (select count(*) from ${tasks} where ${tasks.completedAt}::date = d.day ${f})::int as completed
      from days d order by d.day`);
    type TrendRow = { day: string; created: number; completed: number };
    const raw = trendRows as unknown as { rows?: TrendRow[] } | TrendRow[];
    const trend = (Array.isArray(raw) ? raw : (raw.rows ?? [])).map((r) => ({
      date: r.day,
      created: Number(r.created),
      completed: Number(r.completed),
    }));

    const stats: Stats = {
      total: totals?.total ?? 0,
      overdue: totals?.overdue ?? 0,
      byStatus: Object.fromEntries(STATUSES.map((s) => [s, byStatusRows.find((r) => r.k === s)?.n ?? 0])) as Stats['byStatus'],
      byPriority: Object.fromEntries(PRIORITIES.map((p) => [p, byPriorityRows.find((r) => r.k === p)?.n ?? 0])) as Stats['byPriority'],
      byAssignee: byAssigneeRows.map((r) => ({ ...r, open: r.total - r.done })),
      trend,
      categories: categories.map((c) => c.c!),
      assignees: assignees.map((a) => a.a!),
    };
    res.json(stats);
  });

  /** Team: registered users plus anyone tasks are assigned to (e.g. names from an import). */
  r.get('/team', async (req, res) => {
    const today = isoDay.optional().parse(req.query.today) ?? todayISO();
    const [registered, counts] = await Promise.all([
      db.select({ username: users.username, lastSeenAt: users.lastSeenAt }).from(users),
      db
        .select({
          name: sql<string>`min(${tasks.assignee})`,
          key: sql<string>`lower(${tasks.assignee})`,
          assigned: count(),
          done: sql<number>`count(*) filter (where ${tasks.status} = ${DONE_STATUS})`.mapWith(Number),
          overdue: sql<number>`count(*) filter (where ${tasks.dueDate} < ${today}::date and ${tasks.status} <> ${DONE_STATUS})`.mapWith(Number),
        })
        .from(tasks)
        .where(isNotNull(tasks.assignee))
        .groupBy(sql`lower(${tasks.assignee})`),
    ]);
    const members = new Map<string, TeamMember>();
    for (const u of registered) {
      members.set(u.username.toLowerCase(), {
        name: u.username,
        registered: true,
        lastSeenAt: u.lastSeenAt.toISOString(),
        assigned: 0,
        open: 0,
        done: 0,
        overdue: 0,
      });
    }
    for (const c of counts) {
      const m = members.get(c.key) ?? { name: c.name, registered: false, lastSeenAt: null, assigned: 0, open: 0, done: 0, overdue: 0 };
      Object.assign(m, { assigned: c.assigned, done: c.done, open: c.assigned - c.done, overdue: c.overdue });
      members.set(c.key, m);
    }
    res.json({
      members: [...members.values()].sort((a, b) => b.assigned - a.assigned || a.name.localeCompare(b.name)),
      online: online(),
    });
  });

  return r;
}

function shiftDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
