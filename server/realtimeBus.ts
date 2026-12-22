import crypto from 'node:crypto';
import type express from 'express';

export type RealtimeEventName =
  | 'post:created'
  | 'post:updated'
  | 'post:deleted'
  | 'social:liked'
  | 'social:commented'
  | 'listing:moderated'
  | 'notification:new'
  | 'chat:message'
  | 'chat:typing'
  | 'chat:read'
  | 'chat:translated'
  | 'branding:updated';

export interface RealtimeBroadcastEvent {
  type: RealtimeEventName;
  payload: Record<string, unknown>;
  /** When set, only connections authenticated for one of these user IDs receive the event */
  targetUserIds?: number[];
  timestamp?: string;
}

interface SseClient {
  id: string;
  userId: number | null;
  res: express.Response;
  heartbeat: ReturnType<typeof setInterval>;
}

const clients = new Map<string, SseClient>();
const MAX_SSE_CLIENTS = 1500;

export function emitRealtimeEvent(event: RealtimeBroadcastEvent): void {
  const envelope = JSON.stringify({
    type: event.type,
    payload: event.payload,
    timestamp: event.timestamp ?? new Date().toISOString(),
  });
  const frame = `event: ${event.type}\ndata: ${envelope}\n\n`;
  const targetSet =
    Array.isArray(event.targetUserIds) && event.targetUserIds.length > 0
      ? new Set(event.targetUserIds)
      : null;

  for (const [id, client] of clients.entries()) {
    if (targetSet && (client.userId === null || !targetSet.has(client.userId))) {
      continue;
    }
    try {
      client.res.write(frame);
    } catch {
      clearInterval(client.heartbeat);
      clients.delete(id);
    }
  }
}

export function getRealtimeStats() {
  return {
    connectedClients: clients.size,
  };
}

export function registerRealtimeRoutes(
  app: express.Express,
  deps: {
    resolveUser: (req: express.Request) => Promise<{ id: number } | null>;
  }
) {
  app.get('/api/realtime/stream', async (req, res) => {
    try {
      if (clients.size >= MAX_SSE_CLIENTS) {
        res.status(503).json({ error: 'Realtime stream capacity reached. Retrying shortly.' });
        return;
      }

      const viewer = await deps.resolveUser(req).catch(() => null);
      const clientId = crypto.randomUUID();

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const connectedPayload = JSON.stringify({
        clientId,
        authenticatedUserId: viewer?.id ?? null,
        connectedAt: new Date().toISOString(),
      });
      res.write(`event: connected\ndata: ${connectedPayload}\n\n`);

      const heartbeat = setInterval(() => {
        try {
          res.write(`: ping ${Date.now()}\n\n`);
        } catch {
          clearInterval(heartbeat);
          clients.delete(clientId);
        }
      }, 22_000);

      clients.set(clientId, {
        id: clientId,
        userId: viewer?.id ?? null,
        res,
        heartbeat,
      });

      const cleanup = () => {
        const entry = clients.get(clientId);
        if (entry) {
          clearInterval(entry.heartbeat);
          clients.delete(clientId);
        }
      };

      req.on('close', cleanup);
      res.on('close', cleanup);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Could not establish realtime stream.' });
      }
    }
  });
}
