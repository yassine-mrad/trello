import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import type { Database } from './db/client.js';
import { requireUser } from './auth.js';
import { EventHub } from './events.js';
import { errorHandler } from './http.js';
import { sessionRoutes } from './routes/session.js';
import { taskRoutes } from './routes/tasks.js';
import { statsRoutes } from './routes/stats.js';

export function createApp(database: Database, opts: { staticDir?: string } = {}) {
  const { db } = database;
  const hub = new EventHub();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '4mb' }));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', async (_req, res) => {
    try {
      await database.ping();
      res.json({ ok: true, db: database.kind });
    } catch {
      res.status(503).json({ ok: false, error: 'Database unavailable' });
    }
  });

  const notify = () => hub.broadcast('changed', { at: Date.now() });
  api.use(sessionRoutes(db, notify));

  // Everything below requires a signed-in username.
  api.use(requireUser(db));
  api.get('/events', (req, res) => hub.add(res, req.user!.username));
  api.use(taskRoutes(db, (kind, by, id) => hub.broadcast('changed', { kind, by, id, at: Date.now() })));
  api.use(statsRoutes(db, () => hub.online()));
  api.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  api.use(errorHandler);

  app.use('/api', api);

  if (opts.staticDir && fs.existsSync(opts.staticDir)) {
    app.use(
      express.static(opts.staticDir, {
        index: false,
        setHeaders: (res, file) => {
          if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    const indexHtml = path.join(opts.staticDir, 'index.html');
    app.get(/.*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  return { app, hub };
}
