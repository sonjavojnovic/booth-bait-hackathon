// Owner: S3 server + board. WS /ws/board: live scoreboard updates.
//
// On connect the client gets a snapshot. After every notifyBoard() (finished run, quiz result,
// admin change) all clients get a fresh snapshot, debounced by 250 ms so a burst of finishes
// sends one message. A ping every 15 s drops sockets that stopped answering.

import type { FastifyPluginAsync } from 'fastify';
import { ROUTES, type BoardServerMessage } from '@allnighter/shared';
import { getDb, notifyBoard, onBoardChange, type Db } from './db';
import { buildBoardSnapshot } from './routes/board';
import { rateLimitHook } from './routes/run';

/** Re-exported so the admin route can find it next to the WS code: call it when joinUrl changes. */
export { notifyBoard };

/**
 * The parts of a `ws` WebSocket we use. Declared here because `ws` ships no types
 * and adding @types/ws would be a new dependency.
 */
interface BoardSocket {
  readonly readyState: number;
  send(data: string): void;
  ping(): void;
  terminate(): void;
  on(event: 'pong' | 'close' | 'error', listener: () => void): void;
}

const OPEN = 1; // WebSocket.OPEN

export const BROADCAST_DEBOUNCE_MS = 250;
export const HEARTBEAT_MS = 15_000;

export interface WsRoutesOptions {
  db?: Db;
  debounceMs?: number;
  heartbeatMs?: number;
}

/** Calls `fn` once, `delayMs` after the first of a burst of calls. */
export function debounce(
  fn: () => void,
  delayMs: number,
): { call: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    call() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        fn();
      }, delayMs);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}

const wsRoutes: FastifyPluginAsync<WsRoutesOptions> = async (app, options) => {
  const db = (): Db => options.db ?? getDb();
  const clients = new Set<BoardSocket>();
  const alive = new WeakMap<BoardSocket, boolean>();

  const snapshotMessage = (): string => {
    const message: BoardServerMessage = { type: 'snapshot', snapshot: buildBoardSnapshot(db()) };
    return JSON.stringify(message);
  };

  const broadcast = debounce(() => {
    if (clients.size === 0) return;
    const data = snapshotMessage();
    for (const socket of clients) {
      if (socket.readyState === OPEN) socket.send(data);
    }
  }, options.debounceMs ?? BROADCAST_DEBOUNCE_MS);

  const unsubscribe = onBoardChange(broadcast.call);

  const heartbeat = setInterval(() => {
    for (const socket of clients) {
      if (!alive.get(socket)) {
        socket.terminate();
        clients.delete(socket);
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, options.heartbeatMs ?? HEARTBEAT_MS);
  heartbeat.unref();

  app.addHook('onClose', async () => {
    unsubscribe();
    broadcast.cancel();
    clearInterval(heartbeat);
    for (const socket of clients) socket.terminate();
    clients.clear();
  });

  app.addHook('onRequest', rateLimitHook);

  app.get(ROUTES.boardWs, { websocket: true }, (socket: BoardSocket) => {
    clients.add(socket);
    alive.set(socket, true);
    socket.on('pong', () => alive.set(socket, true));
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
    socket.send(snapshotMessage());
  });
};

export default wsRoutes;
