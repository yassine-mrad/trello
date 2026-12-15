import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { openDatabase, type Database } from '../src/server/db/client';
import { createApp } from '../src/server/app';
import { STATUSES, type Stats, type Task } from '../src/shared/domain';

interface Ctx {
  base: string;
  server: Server;
  database: Database;
  close(): Promise<void>;
}

/** Set TEST_DATABASE_URL to run the suite against a real (throwaway!) PostgreSQL database. */
const TEST_URL = process.env.TEST_DATABASE_URL;

async function start(dataDir?: string, reset = true): Promise<Ctx> {
  const database = await openDatabase(TEST_URL ? { url: TEST_URL } : { dataDir });
  if (TEST_URL && reset) await database.db.execute(sql`truncate activities, tasks, users restart identity cascade`);
  const { app, hub } = createApp(database);
  const server = await new Promise<Server>((r) => {
    const s = app.listen(0, () => r(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  return {
    base,
    server,
    database,
    close: async () => {
      hub.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await database.close();
    },
  };
}

function client(base: string, key?: string) {
  const call = async (method: string, url: string, body?: unknown) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return {
    get: (u: string) => call('GET', u),
    post: (u: string, b?: unknown) => call('POST', u, b ?? {}),
    patch: (u: string, b: unknown) => call('PATCH', u, b),
    del: (u: string) => call('DELETE', u),
  };
}

async function signIn(base: string, username: string) {
  const r = await client(base).post('/session', { username });
  expect(r.status).toBe(201);
  return { key: r.body.key as string, api: client(base, r.body.key) };
}

describe('API', () => {
  let ctx: Ctx;
  let alice: Awaited<ReturnType<typeof signIn>>;
  let bob: Awaited<ReturnType<typeof signIn>>;

  beforeAll(async () => {
    ctx = await start();
    alice = await signIn(ctx.base, 'Alice');
    bob = await signIn(ctx.base, 'bob');
  });
  afterAll(() => ctx.close());

  describe('sessions', () => {
    it('reports health', async () => {
      expect((await client(ctx.base).get('/health')).body).toEqual({ ok: true, db: TEST_URL ? 'postgres' : 'pglite' });
    });

    it('rejects anonymous access to tasks', async () => {
      expect((await client(ctx.base).get('/tasks')).status).toBe(401);
      expect((await client(ctx.base, 'bogus').get('/tasks')).status).toBe(401);
    });

    it('prevents claiming a taken username without its key (case-insensitive)', async () => {
      const r = await client(ctx.base).post('/session', { username: 'alice' });
      expect(r.status).toBe(409);
      expect(r.body.code).toBe('USERNAME_TAKEN');
      const wrong = await client(ctx.base).post('/session', { username: 'ALICE', key: 'nope' });
      expect(wrong.status).toBe(409);
    });

    it('lets the owner sign in on another device with the key', async () => {
      const r = await client(ctx.base).post('/session', { username: 'alice', key: alice.key });
      expect(r.status).toBe(200);
      expect(r.body.username).toBe('Alice');
      expect((await alice.api.get('/session')).body.username).toBe('Alice');
    });

    it('validates usernames', async () => {
      expect((await client(ctx.base).post('/session', { username: '  ' })).status).toBe(400);
      expect((await client(ctx.base).post('/session', { username: '<script>' })).status).toBe(400);
    });

    it('renames a user and cascades to their tasks; refuses taken names', async () => {
      const carol = await signIn(ctx.base, 'carol');
      const t = (await carol.api.post('/tasks', { title: 'Carol task', assignee: 'carol' })).body as Task;
      expect((await carol.api.patch('/session', { username: 'bob' })).status).toBe(409);
      expect((await carol.api.patch('/session', { username: 'Caroline' })).status).toBe(200);
      const after = (await carol.api.get(`/tasks/${t.id}`)).body;
      expect(after.task).toMatchObject({ assignee: 'Caroline', createdBy: 'Caroline' });
      expect(after.activity[0].actor).toBe('Caroline');
    });

    it('rotating the key invalidates the old one', async () => {
      const dave = await signIn(ctx.base, 'dave');
      const r = await dave.api.post('/session/rotate');
      expect(r.status).toBe(200);
      expect((await dave.api.get('/tasks')).status).toBe(401);
      expect((await client(ctx.base, r.body.key).get('/tasks')).status).toBe(200);
    });

    it('admin release is disabled without ADMIN_KEY', async () => {
      const r = await client(ctx.base).post('/admin/release-user', { username: 'dave', adminKey: 'x' });
      expect(r.status).toBe(403);
    });
  });

  describe('tasks', () => {
    let task: Task;

    it('creates a task with defaults and audit fields', async () => {
      const r = await alice.api.post('/tasks', { title: '  Build login  ', assignee: 'BOB', dueDate: '2026-12-20', category: 'Auth' });
      expect(r.status).toBe(201);
      task = r.body;
      expect(task).toMatchObject({
        title: 'Build login',
        status: 'new',
        priority: 'medium',
        assignee: 'bob', // canonicalized to the registered username
        createdBy: 'Alice',
        updatedBy: 'Alice',
        dueDate: '2026-12-20',
        category: 'Auth',
        version: 1,
        completedAt: null,
      });
      expect(new Date(task.createdAt).toISOString()).toBe(task.createdAt);
    });

    it('validates input', async () => {
      expect((await alice.api.post('/tasks', { title: '' })).status).toBe(400);
      expect((await alice.api.post('/tasks', { title: 'x', status: 'nope' })).status).toBe(400);
      expect((await alice.api.post('/tasks', { title: 'x', dueDate: '2026-13-45' })).status).toBe(400);
      expect((await alice.api.post('/tasks', { title: 'x', link: 'javascript:alert(1)' })).status).toBe(400);
    });

    it('partial update changes only sent fields and records activity', async () => {
      const r = await bob.api.patch(`/tasks/${task.id}`, { status: 'in_progress', version: task.version });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ status: 'in_progress', priority: 'medium', assignee: 'bob', dueDate: '2026-12-20', category: 'Auth', updatedBy: 'bob', version: 2 });
      const d = (await bob.api.get(`/tasks/${task.id}`)).body;
      expect(d.activity.map((a: { message: string }) => a.message)).toEqual(['created this task', 'moved from New to In Progress']);
      task = r.body;
    });

    it('detects concurrent edits with the version number', async () => {
      const stale = task.version;
      expect((await alice.api.patch(`/tasks/${task.id}`, { priority: 'high', version: stale })).status).toBe(200);
      const conflict = await bob.api.patch(`/tasks/${task.id}`, { priority: 'low', version: stale });
      expect(conflict.status).toBe(409);
      expect(conflict.body.code).toBe('CONFLICT');
      expect(conflict.body.details.priority).toBe('high');
    });

    it('sets and clears completedAt when moving in and out of Completed', async () => {
      const done = (await bob.api.patch(`/tasks/${task.id}`, { status: 'completed' })).body as Task;
      expect(done.completedAt).not.toBeNull();
      const reopened = (await bob.api.patch(`/tasks/${task.id}`, { status: 'feedback' })).body as Task;
      expect(reopened.completedAt).toBeNull();
    });

    it('adds comments', async () => {
      expect((await bob.api.post(`/tasks/${task.id}/comments`, { text: '   ' })).status).toBe(400);
      const c = await bob.api.post(`/tasks/${task.id}/comments`, { text: 'Looks good' });
      expect(c.status).toBe(201);
      const d = (await alice.api.get(`/tasks/${task.id}`)).body;
      expect(d.activity.at(-1)).toMatchObject({ kind: 'comment', actor: 'bob', message: 'Looks good' });
    });

    it('both users see the same shared tasks', async () => {
      const a = (await alice.api.get('/tasks')).body as Task[];
      const b = (await bob.api.get('/tasks')).body as Task[];
      expect(a.map((t) => t.id).sort()).toEqual(b.map((t) => t.id).sort());
      expect(a.find((t) => t.id === task.id)?.status).toBe('feedback');
    });

    it('handles simultaneous writes from several users', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => (i % 2 ? alice : bob).api.post('/tasks', { title: `Parallel ${i}` })),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      const all = (await alice.api.get('/tasks')).body as Task[];
      expect(all.filter((t) => t.title.startsWith('Parallel '))).toHaveLength(20);
      // Concurrent moves of one task: all succeed (no version sent), version increments once per change.
      const target = results[0].body as Task;
      const statuses = ['in_progress', 'dev_completed', 'standby', 'completed'] as const;
      await Promise.all(statuses.map((s, i) => (i % 2 ? alice : bob).api.patch(`/tasks/${target.id}`, { status: s })));
      const final = (await alice.api.get(`/tasks/${target.id}`)).body;
      expect(final.task.version).toBe(5);
      expect(final.activity).toHaveLength(5);
    });

    it('deletes tasks and their history', async () => {
      const t = (await alice.api.post('/tasks', { title: 'Temp' })).body as Task;
      expect((await bob.api.del(`/tasks/${t.id}`)).status).toBe(204);
      expect((await bob.api.get(`/tasks/${t.id}`)).status).toBe(404);
      expect((await bob.api.del(`/tasks/${t.id}`)).status).toBe(404);
    });
  });

  describe('import', () => {
    it('imports rows, skips duplicates and reports failures', async () => {
      const rows = [
        { title: 'Imported one', status: 'completed', priority: 'critical', assignee: 'alice', dueDate: '2026-12-01', category: 'Payments' },
        { title: 'IMPORTED one!', status: 'new' }, // duplicate of the row above (normalized)
        { title: 'Build login' }, // duplicate of an existing task
        { title: '', status: 'new' }, // invalid
        { title: 'Bad date', dueDate: '31/12/2026' }, // invalid (must be pre-normalized)
        { title: 'Imported two', createdBy: 'Jane External', priority: 'low', dueDate: '2026-12-10' },
      ];
      const r = await alice.api.post('/import', { rows, skipDuplicates: true, source: 'tasks.xlsx' });
      expect(r.status).toBe(200);
      expect(r.body.created).toBe(2);
      expect(r.body.skipped.map((s: { index: number }) => s.index)).toEqual([1, 2]);
      expect(r.body.failed.map((f: { index: number }) => f.index)).toEqual([3, 4]);
      const all = (await bob.api.get('/tasks')).body as Task[];
      const one = all.find((t) => t.title === 'Imported one')!;
      expect(one).toMatchObject({ assignee: 'Alice', createdBy: 'Alice', status: 'completed' });
      expect(one.completedAt).not.toBeNull();
      expect(all.find((t) => t.title === 'Imported two')?.createdBy).toBe('Jane External');
      const d = (await bob.api.get(`/tasks/${one.id}`)).body;
      expect(d.activity[0].message).toBe('imported this task from tasks.xlsx');
    });

    it('can import duplicates when asked', async () => {
      const r = await alice.api.post('/import', { rows: [{ title: 'Imported one' }], skipDuplicates: false });
      expect(r.body.created).toBe(1);
    });

    it('rejects empty or oversized batches', async () => {
      expect((await alice.api.post('/import', { rows: [] })).status).toBe(400);
      expect((await alice.api.post('/import', { rows: Array(501).fill({ title: 'x' }) })).status).toBe(400);
    });
  });

  describe('dashboard', () => {
    it('computes statistics from the database', async () => {
      const today = '2026-12-15';
      const all = (await alice.api.get('/tasks')).body as Task[];
      const s = (await alice.api.get(`/stats?today=${today}`)).body as Stats;
      expect(s.total).toBe(all.length);
      const count = (f: (t: Task) => boolean) => all.filter(f).length;
      for (const st of STATUSES) expect(s.byStatus[st]).toBe(count((t) => t.status === st));
      for (const p of ['low', 'medium', 'high', 'critical'] as const) expect(s.byPriority[p]).toBe(count((t) => t.priority === p));
      expect(s.overdue).toBe(count((t) => !!t.dueDate && t.dueDate < today && t.status !== 'completed'));
      expect(s.overdue).toBeGreaterThan(0); // "Imported two" is due 2026-12-10
      const sumAssignee = s.byAssignee.reduce((a, b) => a + b.total, 0);
      expect(sumAssignee).toBe(all.length);
      expect(s.categories).toEqual(expect.arrayContaining(['Auth', 'Payments']));
      expect(s.trend).toHaveLength(30);
    });

    it('filters by assignee, category and date range', async () => {
      const all = (await alice.api.get('/tasks')).body as Task[];
      const byBob = (await alice.api.get('/stats?assignee=BOB')).body as Stats;
      expect(byBob.total).toBe(all.filter((t) => t.assignee?.toLowerCase() === 'bob').length);
      const un = (await alice.api.get('/stats?assignee=__unassigned__')).body as Stats;
      expect(un.total).toBe(all.filter((t) => !t.assignee).length);
      const cat = (await alice.api.get('/stats?category=Payments')).body as Stats;
      expect(cat.total).toBe(1);
      const future = (await alice.api.get('/stats?from=2099-01-01&to=2099-01-31')).body as Stats;
      expect(future.total).toBe(0);
      expect(future.trend).toHaveLength(31);
      const created = (await alice.api.get('/stats')).body as Stats;
      const todayUtc = new Date().toISOString().slice(0, 10);
      expect(created.trend.find((d) => d.date === todayUtc)?.created).toBe(all.length);
    });

    it('lists the team including assignees from imports', async () => {
      const r = (await alice.api.get('/team')).body;
      const names = r.members.map((m: { name: string }) => m.name);
      expect(names).toEqual(expect.arrayContaining(['Alice', 'bob', 'Caroline']));
      expect(r.members.find((m: { name: string }) => m.name === 'bob').registered).toBe(true);
    });
  });

  describe('live updates', () => {
    it('pushes change events to other connected users', async () => {
      const ac = new AbortController();
      const res = await fetch(`${ctx.base}/events?key=${encodeURIComponent(bob.key)}`, { signal: ac.signal });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      const received = (async () => {
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return buf;
          buf += new TextDecoder().decode(value);
          if (buf.includes('event: changed')) return buf;
        }
      })();
      await new Promise((r) => setTimeout(r, 50));
      await alice.api.post('/tasks', { title: 'Live!' });
      const text = await Promise.race([received, new Promise<string>((r) => setTimeout(() => r('timeout'), 3000))]);
      ac.abort();
      expect(text).toContain('event: changed');
      expect(text).toContain('"by":"Alice"');
    });
  });
});

describe('persistence', () => {
  it('keeps data after a server restart', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-'));
    try {
      let ctx = await start(dir);
      const { key, api } = await signIn(ctx.base, 'erin');
      await api.post('/tasks', { title: 'Survives restart', priority: 'critical' });
      await ctx.close();

      ctx = await start(dir, false);
      const again = client(ctx.base, key);
      const tasks = (await again.get('/tasks')).body as Task[];
      expect(tasks.map((t) => t.title)).toEqual(['Survives restart']);
      expect((await again.get('/session')).body.username).toBe('erin');
      await ctx.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('migrations', () => {
  it('maps the old built-in statuses onto the spreadsheet workflow', async () => {
    const database = await openDatabase({}); // in-memory, all migrations applied
    try {
      const insert = (title: string, status: string) =>
        database.db.execute(sql`insert into tasks (title, status, created_by, updated_by) values (${title}, ${status}, 'x', 'x')`);
      for (const s of ['todo', 'in_progress', 'in_review', 'done', 'blocked']) await insert(s, s);
      // Re-run the data step of 0001 the way the migrator does (statements split on the breakpoint).
      const file = fs.readFileSync(path.join(__dirname, '../drizzle/0001_workflow_statuses.sql'), 'utf8');
      for (const stmt of file.split('--> statement-breakpoint')) await database.db.execute(sql.raw(stmt));
      const res = await database.db.execute(sql`select title, status from tasks order by title`);
      const rows = ((res as { rows?: unknown[] }).rows ?? res) as { title: string; status: string }[];
      expect(Object.fromEntries(rows.map((r) => [r.title, r.status]))).toEqual({
        todo: 'new',
        in_progress: 'in_progress',
        in_review: 'dev_completed',
        done: 'completed',
        blocked: 'standby',
      });
      expect(rows.every((r) => (STATUSES as readonly string[]).includes(r.status))).toBe(true);
    } finally {
      await database.close();
    }
  });
});
