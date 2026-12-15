import { Router } from 'express';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { DB } from '../db/client.js';
import { activities, tasks, users } from '../db/schema.js';
import { findUserByKey, hashKey, isAdminKey, newKey, readKey, requireUser } from '../auth.js';
import { usernameSchema } from '../../shared/schemas.js';
import { HttpError } from '../http.js';

const byName = (name: string) => sql`lower(${users.username}) = lower(${name})`;

export function sessionRoutes(db: DB, onChange: () => void) {
  const r = Router();

  /** Who am I (validates the stored key). */
  r.get('/session', async (req, res) => {
    const user = await findUserByKey(db, readKey(req));
    if (!user) throw new HttpError(401, 'Not signed in');
    res.json({ username: user.username });
  });

  /**
   * Sign in with a username.
   * - Unused username: it is claimed and a new personal key is returned.
   * - Already claimed: the personal key for that username must be provided.
   */
  r.post('/session', async (req, res) => {
    const body = z.object({ username: usernameSchema, key: z.string().max(200).optional() }).parse(req.body);
    const [existing] = await db.select().from(users).where(byName(body.username)).limit(1);
    if (existing) {
      if (!body.key || hashKey(body.key) !== existing.keyHash) {
        throw new HttpError(
          409,
          `The username "${existing.username}" is already in use. Enter its personal key to sign in on this device, or pick another name.`,
          'USERNAME_TAKEN',
        );
      }
      return res.json({ username: existing.username, key: body.key });
    }
    const key = newKey();
    try {
      const [u] = await db.insert(users).values({ username: body.username, keyHash: hashKey(key) }).returning();
      onChange();
      res.status(201).json({ username: u.username, key });
    } catch {
      // Lost a race against someone claiming the same name.
      throw new HttpError(409, `The username "${body.username}" was just taken. Pick another name.`, 'USERNAME_TAKEN');
    }
  });

  /** Rename the current user. Tasks referencing the old name are updated as well. */
  r.patch('/session', requireUser(db), async (req, res) => {
    const { username } = z.object({ username: usernameSchema }).parse(req.body);
    const me = req.user!;
    const [clash] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(byName(username), ne(users.id, me.id)))
      .limit(1);
    if (clash) throw new HttpError(409, `The username "${username}" is already in use.`, 'USERNAME_TAKEN');
    const old = me.username;
    await db.transaction(async (tx) => {
      await tx.update(users).set({ username }).where(eq(users.id, me.id));
      await tx.update(tasks).set({ assignee: username }).where(sql`lower(${tasks.assignee}) = lower(${old})`);
      await tx.update(tasks).set({ createdBy: username }).where(sql`lower(${tasks.createdBy}) = lower(${old})`);
      await tx.update(tasks).set({ updatedBy: username }).where(sql`lower(${tasks.updatedBy}) = lower(${old})`);
      await tx.update(activities).set({ actor: username }).where(sql`lower(${activities.actor}) = lower(${old})`);
    });
    onChange();
    res.json({ username });
  });

  /** Issue a new personal key (invalidates the old one on every device). */
  r.post('/session/rotate', requireUser(db), async (req, res) => {
    const key = newKey();
    await db.update(users).set({ keyHash: hashKey(key) }).where(eq(users.id, req.user!.id));
    res.json({ username: req.user!.username, key });
  });

  /** Admin: release a username so it can be claimed again (e.g. the owner lost their key). */
  r.post('/admin/release-user', async (req, res) => {
    const body = z.object({ username: usernameSchema, adminKey: z.string().min(1) }).parse(req.body);
    if (!process.env.ADMIN_KEY) throw new HttpError(403, 'Admin actions are disabled (ADMIN_KEY is not configured).');
    if (!isAdminKey(body.adminKey)) throw new HttpError(403, 'Invalid admin key.');
    const deleted = await db.delete(users).where(byName(body.username)).returning({ id: users.id });
    if (!deleted.length) throw new HttpError(404, 'No such user.');
    onChange();
    res.json({ ok: true });
  });

  return r;
}
