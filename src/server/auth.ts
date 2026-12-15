import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import type { DB } from './db/client.js';
import { users } from './db/schema.js';

/**
 * Username + personal access key "session".
 *
 * This is NOT real authentication: there are no passwords and anyone can claim an unused
 * username. What it does provide: once a username is claimed, the server issues a random
 * 256-bit key kept in the browser. Writes require that key, so another person cannot act
 * under that username without it (basic anti-impersonation for a trusted internal team).
 */

export interface SessionUser {
  id: number;
  username: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: SessionUser;
  }
}

export const newKey = () => crypto.randomBytes(32).toString('base64url');
export const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

export function readKey(req: Request): string | undefined {
  const h = req.get('authorization');
  if (h?.startsWith('Bearer ')) return h.slice(7).trim();
  const q = req.query.key;
  return typeof q === 'string' ? q : undefined;
}

export async function findUserByKey(db: DB, key: string | undefined): Promise<SessionUser | null> {
  if (!key || key.length > 200) return null;
  const [u] = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.keyHash, hashKey(key)))
    .limit(1);
  return u ?? null;
}

const lastTouch = new Map<number, number>();

export function requireUser(db: DB) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await findUserByKey(db, readKey(req));
      if (!user) return res.status(401).json({ error: 'Not signed in. Enter your username to continue.' });
      req.user = user;
      // Track activity at most once per minute per user.
      const now = Date.now();
      if ((lastTouch.get(user.id) ?? 0) < now - 60_000) {
        lastTouch.set(user.id, now);
        db.update(users).set({ lastSeenAt: sql`now()` }).where(eq(users.id, user.id)).catch(() => {});
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Constant-time comparison for the optional admin key. */
export function isAdminKey(given: string | undefined): boolean {
  const expected = process.env.ADMIN_KEY;
  if (!expected || !given) return false;
  const a = Buffer.from(hashKey(given));
  const b = Buffer.from(hashKey(expected));
  return crypto.timingSafeEqual(a, b);
}
