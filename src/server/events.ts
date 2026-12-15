import type { Response } from 'express';

/**
 * Minimal Server-Sent Events hub. Clients receive a small "changed" notification and refetch.
 * In-memory: correct for a single server instance (Render free tier runs exactly one).
 */
export class EventHub {
  private clients = new Set<{ res: Response; user: string }>();
  private heartbeat: NodeJS.Timeout;

  constructor() {
    // Keeps proxies from closing idle connections.
    this.heartbeat = setInterval(() => this.write(': ping\n\n'), 25_000);
    this.heartbeat.unref();
  }

  add(res: Response, user: string) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    const client = { res, user };
    this.clients.add(client);
    this.broadcast('presence', { online: this.online() });
    res.on('close', () => {
      this.clients.delete(client);
      this.broadcast('presence', { online: this.online() });
    });
  }

  online(): string[] {
    return [...new Set([...this.clients].map((c) => c.user))].sort((a, b) => a.localeCompare(b));
  }

  broadcast(event: string, data: unknown) {
    this.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  private write(chunk: string) {
    for (const c of this.clients) {
      try {
        c.res.write(chunk);
      } catch {
        this.clients.delete(c);
      }
    }
  }

  close() {
    clearInterval(this.heartbeat);
    for (const c of this.clients) c.res.end();
    this.clients.clear();
  }
}
